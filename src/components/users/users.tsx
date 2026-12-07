"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Minus, Pencil, Plus, Shield, Store as StoreIcon, Trash2, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { navigation } from "@/lib/nav";
import { canManageUsers, grantableItems, OWNER_ONLY, useAccess } from "@/lib/access";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { useUsername } from "@/lib/supabase/use-username";
import { createMember, listMembers, removeMember, updateMember, type Member } from "@/lib/team";
import { useStores } from "@/components/cases/store-overview";

const groups = navigation
  .map((g) => ({ label: g.label, items: g.items.filter((i) => !OWNER_ONLY.includes(i.href)) }))
  .filter((g) => g.items.length > 0);
const ALL = grantableItems.map((i) => i.href);

function summary(allowed: string[]) {
  const set = new Set(allowed);
  if (ALL.every((h) => set.has(h))) return "Acesso a tudo";
  if (!set.size) return "Sem acesso";
  const full = groups.filter((g) => g.items.every((i) => set.has(i.href))).map((g) => g.label);
  const partial = groups.filter((g) => !full.includes(g.label) && g.items.some((i) => set.has(i.href)));
  return [...full, ...partial.map((g) => `${g.label} (${g.items.filter((i) => set.has(i.href)).length}/${g.items.length})`)].join(" · ");
}

export function Users() {
  const access = useAccess();
  const me = useUsername();
  const [members, setMembers] = useState<Member[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Member | "new" | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const { stores } = useStores();

  const reload = useCallback(() => {
    listMembers().then(setMembers, (e: Error) => setLoadError(e.message));
  }, []);
  useEffect(reload, [reload]);

  if (!canManageUsers(access)) {
    return <p className="text-muted-foreground">Não tens acesso à gestão de utilizadores.</p>;
  }
  // O administrador gere a equipa mas não vê de que conta é nem quem o criou.
  const isAdmin = access.role === "member";
  const storeName = (id: string) => stores.find((s) => s.id === id)?.name ?? "loja removida";
  const storesText = (m: Member) => (m.stores == null ? "Todas as lojas" : m.stores.length ? m.stores.map(storeName).join(", ") : "Sem lojas");
  const others = members?.filter((m) => !(isAdmin && m.username === me)) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Utilizadores</h1>
          <p className="text-muted-foreground">Quem tem acesso à plataforma e a que grupos e secções.</p>
        </div>
        <button onClick={() => setEditing("new")} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
          <Plus className="size-4" /> Novo utilizador
        </button>
      </div>

      {!isSupabaseConfigured && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <p className="text-muted-foreground">
            <span className="font-medium text-amber-300">Modo de demonstração.</span> Podes criar utilizadores e escolher o acesso para
            experimentar, mas só conseguem entrar na plataforma depois de o Supabase estar ligado.
          </p>
        </div>
      )}

      {editing && (
        <MemberForm
          initial={editing === "new" ? null : editing}
          canSetAdmin={!isAdmin}
          firstMember={!members?.length}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}

      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        <div className="flex items-center gap-3 p-4">
          <span className="flex size-9 items-center justify-center rounded-full bg-primary/15 text-primary"><Shield className="size-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{me ?? "Tu"} <span className="ml-1 rounded bg-primary/15 px-1.5 py-0.5 text-xs font-normal text-primary">{isAdmin ? "Administrador" : "Dono"}</span></p>
            <p className="text-sm text-muted-foreground">{isAdmin ? "Acesso a todas as secções e gestão dos utilizadores" : "Acesso a tudo, incluindo gerir utilizadores"}</p>
          </div>
        </div>

        {loadError && (
          <p className="p-4 text-sm text-red-300">
            Não foi possível carregar os utilizadores. Confirma que a migração <code>0004_team_members.sql</code> foi aplicada no Supabase. ({loadError})
          </p>
        )}
        {members === null && !loadError && <div className="h-16 animate-pulse" />}
        {others?.length === 0 && (
          <p className="p-6 text-center text-sm text-muted-foreground">
            Ainda não há outros utilizadores. <button onClick={() => setEditing("new")} className="text-primary hover:underline">Criar o primeiro</button>
          </p>
        )}
        {others?.map((m) =>
          removing === m.id ? (
            <RemoveConfirm
              key={m.id}
              member={m}
              onCancel={() => setRemoving(null)}
              onDone={() => {
                setRemoving(null);
                reload();
              }}
            />
          ) : (
            <div key={m.id} className="flex items-center gap-3 p-4">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><UserRound className="size-4" /></span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">
                  {m.username}
                  {m.admin && <span className="ml-1.5 rounded bg-primary/15 px-1.5 py-0.5 text-xs font-normal text-primary">Administrador</span>}
                </p>
                <p className="truncate text-sm text-muted-foreground">{m.admin ? "Todas as secções e gestão dos utilizadores" : summary(m.allowed)}</p>
                <p className="flex items-center gap-1 truncate text-xs text-muted-foreground"><StoreIcon className="size-3" /> {storesText(m)}</p>
              </div>
              {!(isAdmin && m.admin) && <>
              <button onClick={() => setEditing(m)} className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-sm hover:bg-muted">
                <Pencil className="size-3.5" /> <span className="hidden sm:inline">Acesso</span>
              </button>
              <button aria-label={`Remover ${m.username}`} onClick={() => setRemoving(m.id)} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-red-400">
                <Trash2 className="size-4" />
              </button>
              </>}
            </div>
          ),
        )}
      </div>
    </div>
  );
}

function RemoveConfirm({ member, onCancel, onDone }: { member: Member; onCancel: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2 bg-red-500/10 p-4 text-sm">
      <p className="font-medium text-red-300">Remover o acesso de &quot;{member.username}&quot;?</p>
      <p className="text-muted-foreground">Deixa de conseguir entrar nos dados da conta. Os dados não são apagados.</p>
      {error && <p className="text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const err = await removeMember(member.id);
            setBusy(false);
            if (err) setError(err);
            else onDone();
          }}
          className="rounded-lg bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-500 disabled:opacity-50"
        >
          Remover acesso
        </button>
        <button onClick={onCancel} className="rounded-lg px-3 py-1.5 text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </div>
  );
}

const inputCls = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

function MemberForm({ initial, canSetAdmin, firstMember, onCancel, onSaved }: { initial: Member | null; canSetAdmin: boolean; firstMember: boolean; onCancel: () => void; onSaved: () => void }) {
  const [admin, setAdmin] = useState(initial ? !!initial.admin : canSetAdmin && firstMember);
  const access = useAccess();
  const { stores } = useStores();
  // Quem só vê algumas lojas só pode dar acesso a essas.
  const limited = access.role === "member" && access.stores != null;
  const [everyStore, setEveryStore] = useState(!limited && (initial ? initial.stores == null : true));
  const [storeSet, setStoreSet] = useState<Set<string>>(new Set(initial?.stores ?? (limited ? stores.map((s) => s.id) : [])));
  const [username, setUsername] = useState(initial?.username ?? "");
  const [password, setPassword] = useState("");
  const [allowed, setAllowed] = useState<Set<string>>(new Set(initial?.allowed ?? []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (hrefs: string[], on: boolean) =>
    setAllowed((prev) => {
      const next = new Set(prev);
      hrefs.forEach((h) => (on ? next.add(h) : next.delete(h)));
      return next;
    });
  const allOn = ALL.every((h) => allowed.has(h));

  async function save() {
    setBusy(true);
    setError(null);
    const list = ALL.filter((h) => allowed.has(h));
    const flag = canSetAdmin ? admin : undefined;
    const chosen = everyStore ? null : stores.map((s) => s.id).filter((id) => storeSet.has(id));
    const payload = { allowed: list, admin: flag, stores: chosen };
    const err = initial ? await updateMember(initial.id, payload) : await createMember(username, password, payload);
    setBusy(false);
    if (err) setError(err);
    else onSaved();
  }

  const valid = (initial ? true : username.trim() && password.length >= 8) && (everyStore || storeSet.size > 0);
  const toggleStore = (id: string) =>
    setStoreSet((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (valid) void save(); }} className="space-y-5 rounded-xl border border-border bg-card p-5">
      <h3 className="font-semibold">{initial ? `Acesso de ${initial.username}` : "Novo utilizador"}</h3>

      {!initial && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Nome de utilizador *</span>
            <input autoFocus autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} placeholder="ex.: maria" className={inputCls} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Password * <span className="text-xs">(mínimo 8 caracteres)</span></span>
            <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} />
          </label>
        </div>
      )}

      <div className="space-y-2">
        <p className="text-sm font-medium">Lojas</p>
        <div className="flex flex-wrap gap-2">
          {!limited && (
            <button type="button" onClick={() => setEveryStore(!everyStore)} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm", everyStore ? "border-primary/40 bg-primary/5" : "border-border")}>
              <Box state={everyStore ? "all" : "none"} /> Todas as lojas <span className="text-xs text-muted-foreground">(incluindo as novas)</span>
            </button>
          )}
          {stores.map((st) => {
            const on = everyStore || storeSet.has(st.id);
            return (
              <button key={st.id} type="button" disabled={everyStore} onClick={() => toggleStore(st.id)} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50", on ? "border-primary/40 bg-primary/5" : "border-border")}>
                <Box state={on ? "all" : "none"} /> {st.name}
              </button>
            );
          })}
        </div>
        {!everyStore && storeSet.size === 0 && <p className="text-xs text-amber-400">Escolhe pelo menos uma loja.</p>}
        <p className="text-xs text-muted-foreground">O utilizador só vê os dados (e o nome) das lojas escolhidas, em todas as secções.</p>
      </div>

      {canSetAdmin && (
        <button type="button" onClick={() => setAdmin(!admin)} className={cn("flex w-full items-start gap-3 rounded-lg border p-3 text-left", admin ? "border-primary/40 bg-primary/5" : "border-border")}>
          <Box state={admin ? "all" : "none"} />
          <span className="text-sm">
            <span className="font-medium">Administrador</span>
            <span className="block text-muted-foreground">
              Vê todas as secções, incluindo Aprovações, e pode criar utilizadores e dar-lhes acesso a qualquer secção. Não vê que conta o criou.
            </span>
          </span>
        </button>
      )}

      <div className={cn("space-y-3", admin && "pointer-events-none opacity-40")}>
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Acesso{admin && " (o administrador tem acesso a tudo)"}</p>
          <button type="button" onClick={() => toggle(ALL, !allOn)} className="text-sm text-primary hover:underline">
            {allOn ? "Tirar tudo" : "Dar acesso a tudo"}
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {groups.map((g) => {
            const hrefs = g.items.map((i) => i.href);
            const count = hrefs.filter((h) => allowed.has(h)).length;
            const state = count === 0 ? "none" : count === hrefs.length ? "all" : "some";
            return (
              <div key={g.label} className={cn("rounded-lg border p-3", state === "none" ? "border-border" : "border-primary/40 bg-primary/5")}>
                <button type="button" onClick={() => toggle(hrefs, state !== "all")} className="flex w-full items-center gap-2 text-left text-sm font-medium">
                  <Box state={state} />
                  {g.label}
                  <span className="ml-auto text-xs font-normal text-muted-foreground">{count}/{hrefs.length}</span>
                </button>
                <div className="mt-2 space-y-1 border-t border-border pt-2 pl-1">
                  {g.items.map((i) => {
                    const on = allowed.has(i.href);
                    return (
                      <button key={i.href} type="button" onClick={() => toggle([i.href], !on)} className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
                        <Box state={on ? "all" : "none"} />
                        <i.icon className="size-3.5" />
                        <span className={cn(on && "text-foreground")}>{i.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">Utilizadores e Aprovações não se dão por secção. Os utilizadores veem os dados de todas as lojas nas secções a que têm acesso.</p>
      </div>

      {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button disabled={!valid || busy} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
          {busy ? "A guardar…" : initial ? "Guardar acesso" : "Criar utilizador"}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </form>
  );
}

function Box({ state }: { state: "all" | "some" | "none" }) {
  return (
    <span className={cn("flex size-4 shrink-0 items-center justify-center rounded border", state === "none" ? "border-border" : "border-primary bg-primary text-primary-foreground")}>
      {state === "all" && <Check className="size-3" />}
      {state === "some" && <Minus className="size-3" />}
    </span>
  );
}
