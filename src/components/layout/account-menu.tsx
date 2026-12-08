"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronsUpDown, KeyRound, LogOut, UserCog, Users, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/client";
import { emailToUsername, usernameToEmail } from "@/lib/supabase/username";
import { signOut } from "@/app/login/actions";
import { showNotice } from "@/components/ui/dialog";

// Fundo do menu lateral: a conta de quem está a usar a plataforma.
// Abre um menu com: editar perfil, mudar palavra-passe, mudar de utilizador e terminar sessão.

const DEMO_PROFILE = "fv.profile";
type Profile = { username: string | null; displayName: string };

function useProfile() {
  const [profile, setProfile] = useState<Profile>({ username: null, displayName: "" });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!isSupabaseConfigured) {
      queueMicrotask(() => setProfile({ username: null, displayName: localStorage.getItem(DEMO_PROFILE) ?? "" }));
      return;
    }
    createClient()
      .auth.getUser()
      .then(({ data }) => {
        const u = data.user;
        setProfile({ username: u ? emailToUsername(u.email) : null, displayName: (u?.user_metadata?.display_name as string | undefined) ?? "" });
      });
  }, [version]);
  return { ...profile, reload: () => setVersion((v) => v + 1) };
}

/** Limpa os dados guardados no browser e termina a sessão. */
async function leave() {
  localStorage.removeItem("fv.owner");
  for (const k of Object.keys(localStorage)) if (k.startsWith("fv.v2.")) localStorage.removeItem(k);
  await signOut();
}

export function AccountMenu() {
  const { username, displayName, reload } = useProfile();
  const [open, setOpen] = useState(false);
  const [modal, setModal] = useState<"profile" | "password" | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const label = displayName || username || "A minha conta";
  const words = (displayName || username || "").split(/[\s._-]+/).filter(Boolean);
  const initials = words.length > 1 ? (words[0][0] + words[1][0]).toUpperCase() : words[0]?.slice(0, 2).toUpperCase() || "BC";
  const needsLogin = async () => showNotice({ title: "Ainda sem login", body: "Isto fica disponível quando o Supabase estiver ligado e entrares com o teu utilizador." });

  const items: { icon: typeof UserCog; label: string; run: () => void; danger?: boolean }[] = [
    { icon: UserCog, label: "Editar perfil", run: () => setModal("profile") },
    { icon: KeyRound, label: "Mudar palavra-passe", run: () => (isSupabaseConfigured ? setModal("password") : void needsLogin()) },
    { icon: Users, label: "Mudar de utilizador", run: () => (isSupabaseConfigured ? void leave() : void needsLogin()) },
    { icon: LogOut, label: "Terminar sessão", run: () => (isSupabaseConfigured ? void leave() : void needsLogin()), danger: true },
  ];

  return (
    <div ref={ref} className="relative border-t border-border p-2">
      {open && (
        <div className="absolute bottom-full left-2 right-2 z-50 mb-1 rounded-xl border border-border bg-card p-1.5 shadow-xl">
          <div className="border-b border-border px-2.5 pb-2 pt-1.5">
            <div className="truncate text-sm font-medium">{label}</div>
            <div className="truncate text-xs text-muted-foreground">{username ? `@${username}` : isSupabaseConfigured ? "sem sessão" : "modo demo, sem login"}</div>
          </div>
          {items.map((it) => (
            <button
              key={it.label}
              onClick={() => {
                setOpen(false);
                it.run();
              }}
              className={cn("mt-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-muted", it.danger && "text-red-400")}
            >
              <it.icon className="size-4" /> {it.label}
            </button>
          ))}
        </div>
      )}
      <button onClick={() => setOpen((o) => !o)} className={cn("flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-muted", open && "bg-muted")}>
        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">{initials}</div>
        <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
        <ChevronsUpDown className="size-4 text-muted-foreground" />
      </button>

      {modal === "profile" && <ProfileModal username={username} displayName={displayName} onClose={() => setModal(null)} onSaved={reload} />}
      {modal === "password" && username && <PasswordModal username={username} onClose={() => setModal(null)} />}
    </div>
  );
}

const inputCls = "mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary disabled:opacity-60";

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-semibold">{title}</h2>
          <button aria-label="Fechar" onClick={onClose} className="rounded-md p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function ProfileModal({ username, displayName, onClose, onSaved }: { username: string | null; displayName: string; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(displayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    if (!isSupabaseConfigured) {
      if (name.trim()) localStorage.setItem(DEMO_PROFILE, name.trim());
      else localStorage.removeItem(DEMO_PROFILE);
    } else {
      const { error } = await createClient().auth.updateUser({ data: { display_name: name.trim() } });
      if (error) {
        setError(`Não foi possível guardar: ${error.message}`);
        setBusy(false);
        return;
      }
    }
    onSaved();
    onClose();
  }

  return (
    <Modal title="Editar perfil" onClose={onClose}>
      <div className="space-y-3">
        <label className="block text-sm">
          Nome a mostrar
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} placeholder="Ex.: Ben" className={inputCls} />
        </label>
        <label className="block text-sm">
          Nome de utilizador
          <input value={username ?? ""} disabled placeholder="—" className={inputCls} />
          <span className="mt-1 block text-xs text-muted-foreground">É o nome com que entras. Para o mudar, cria um utilizador novo em Utilizadores.</span>
        </label>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
          <button onClick={save} disabled={busy} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Guardar</button>
        </div>
      </div>
    </Modal>
  );
}

export function PasswordModal({ username, onClose, onChanged }: { username: string; onClose: () => void; onChanged?: () => Promise<void> | void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    if (next.length < 8) return setError("A palavra-passe nova tem de ter pelo menos 8 caracteres.");
    if (next !== confirm) return setError("As duas palavras-passe novas não são iguais.");
    setBusy(true);
    const supabase = createClient();
    // Confirma a palavra-passe atual antes de mudar.
    const check = await supabase.auth.signInWithPassword({ email: usernameToEmail(username), password: current });
    if (check.error) {
      setBusy(false);
      return setError("A palavra-passe atual não está certa.");
    }
    const { error } = await supabase.auth.updateUser({ password: next });
    setBusy(false);
    if (error) return setError(`Não foi possível mudar: ${error.message}`);
    await onChanged?.();
    onClose();
    void showNotice({ title: "Palavra-passe mudada", body: "Da próxima vez que entrares, usa a palavra-passe nova." });
  }

  return (
    <Modal title="Mudar palavra-passe" onClose={onClose}>
      <div className="space-y-3">
        <label className="block text-sm">Palavra-passe atual<input type="password" autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" className={inputCls} /></label>
        <label className="block text-sm">Palavra-passe nova<input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" className={inputCls} /></label>
        <label className="block text-sm">Repetir a nova<input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} autoComplete="new-password" className={inputCls} /></label>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
          <button onClick={save} disabled={busy || !current || !next} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? "A mudar…" : "Mudar"}</button>
        </div>
      </div>
    </Modal>
  );
}
