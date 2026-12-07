"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { canSee, firstAllowed, sectionOf, setAccess, useAccess } from "@/lib/access";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { hydrateStore, localEntries, setAllowedStores, setDeleteHook, setWriteHook } from "@/lib/store";

// Com contas ligadas: carrega os dados do utilizador da base de dados para o browser
// e envia para lá cada alteração. Sem Supabase configurado, a app fica em modo demo (só browser).

const OWNER_KEY = "fv.owner"; // a que utilizador pertencem os dados guardados neste browser

export function UserDataSync({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(!isSupabaseConfigured);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const supabase = createClient();
    const pending = new Map<string, string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    async function flush() {
      timer = null;
      const rows = [...pending].map(([key, raw]) => ({ key, value: JSON.parse(raw), updated_at: new Date().toISOString() }));
      pending.clear();
      if (rows.length) await supabase.from("user_data").upsert(rows, { onConflict: "user_id,key" });
    }

    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      const user = auth.user;
      if (!user) return;
      // Dono ou utilizador da equipa de outra conta?
      const { data: membership } = await supabase.from("team_members").select("allowed, active, admin, stores").eq("member_id", user.id).maybeSingle();
      if (cancelled) return;
      if (membership && !membership.active) {
        setAccess({ role: "revoked" });
        setReady(true);
        return;
      }
      setAccess(membership ? { role: "member", allowed: (membership.allowed as string[]) ?? [], admin: !!membership.admin, stores: (membership.stores as string[] | null) ?? null } : { role: "owner" });
      const { data, error } = await supabase.from("user_data").select("key, value");
      if (cancelled) return;
      if (error) {
        setFailed(true);
        return;
      }
      const owner = localStorage.getItem(OWNER_KEY);
      const server = (data ?? []).map((r) => ({ key: r.key as string, raw: JSON.stringify(r.value) }));

      if (!membership && !server.length && owner === null && localEntries().length) {
        // Primeiro login neste browser com dados de demonstração: passam a ser deste utilizador.
        const rows = localEntries().map((e) => ({ key: e.key, value: JSON.parse(e.raw) }));
        await supabase.from("user_data").upsert(rows, { onConflict: "user_id,key" });
      } else {
        hydrateStore(server, true);
      }
      // Só as lojas a que tem acesso (a base de dados já não envia os dados das outras).
      setAllowedStores(membership ? ((membership.stores as string[] | null) ?? null) : null);
      localStorage.setItem(OWNER_KEY, user.id);

      setWriteHook((key, raw) => {
        pending.set(key, raw);
        if (!timer) timer = setTimeout(flush, 400);
      });
      setDeleteHook((keys) => {
        for (const k of keys) pending.delete(k);
        void supabase.from("user_data").delete().in("key", keys);
      });
      setReady(true);
    })();

    const onUnload = () => {
      if (pending.size) void flush();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      cancelled = true;
      setWriteHook(null);
      setDeleteHook(null);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, []);

  if (failed) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-300">
        Não foi possível carregar os teus dados. Confirma que a migração <code>0003_user_data.sql</code> foi aplicada no Supabase e recarrega a página.
      </div>
    );
  }
  if (!ready) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return <AccessGate>{children}</AccessGate>;
}

/** Mostra a página só se a pessoa tiver acesso a esta secção. */
function AccessGate({ children }: { children: React.ReactNode }) {
  const access = useAccess();
  const pathname = usePathname();
  const router = useRouter();
  const section = sectionOf(pathname);
  const allowed = !section || canSee(access, section);
  const home = firstAllowed(access);
  const goHome = !allowed && pathname === "/dashboard" && home;

  useEffect(() => {
    if (goHome) router.replace(home);
  }, [goHome, home, router]);

  if (access.role === "loading" || goHome) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  if (allowed) return <>{children}</>;
  return (
    <div className="mx-auto mt-16 max-w-md rounded-xl border border-border bg-card p-8 text-center">
      <Lock className="mx-auto size-8 text-muted-foreground" />
      <p className="mt-3 font-medium">{access.role === "revoked" ? "A tua conta já não tem acesso" : "Não tens acesso a esta secção"}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {access.role === "revoked" ? "Fala com quem te deu acesso se precisares de voltar a entrar." : "Pede acesso a quem gere os utilizadores."}
      </p>
      {home && (
        <Link href={home} className="mt-4 inline-block rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Ir para o início</Link>
      )}
    </div>
  );
}
