"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { hydrateStore, localEntries, setDeleteHook, setWriteHook } from "@/lib/store";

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
      const { data, error } = await supabase.from("user_data").select("key, value");
      if (cancelled) return;
      if (error) {
        setFailed(true);
        return;
      }
      const owner = localStorage.getItem(OWNER_KEY);
      const server = (data ?? []).map((r) => ({ key: r.key as string, raw: JSON.stringify(r.value) }));

      if (!server.length && owner === null && localEntries().length) {
        // Primeiro login neste browser com dados de demonstração: passam a ser deste utilizador.
        const rows = localEntries().map((e) => ({ key: e.key, value: JSON.parse(e.raw) }));
        await supabase.from("user_data").upsert(rows, { onConflict: "user_id,key" });
      } else {
        hydrateStore(server, true);
      }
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
  return <>{children}</>;
}
