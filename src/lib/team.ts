"use client";

// Utilizadores da equipa: criar, mudar o acesso e remover.
// Com Supabase: contas reais (team_members). Em modo demo: só uma lista no browser, para experimentar.

import { createClient as createSupabase } from "@supabase/supabase-js";
import { createClient } from "./supabase/client";
import { isSupabaseConfigured, supabaseAnonKey, supabaseUrl } from "./supabase/env";
import { isValidUsername, normalizeUsername, usernameToEmail } from "./supabase/username";
import { readStore, writeStore } from "./store";

/** stores = null: todas as lojas, incluindo as que forem criadas depois. */
export type Member = { id: string; username: string; allowed: string[]; admin?: boolean; stores?: string[] | null };
export type MemberAccess = { allowed: string[]; admin?: boolean; stores: string[] | null };

const DEMO_KEY = "fv.v2.team";
const demoList = () => readStore<Member[]>(DEMO_KEY, () => []);

export async function listMembers(): Promise<Member[]> {
  if (!isSupabaseConfigured) return demoList();
  const supabase = createClient();
  const { data, error } = await supabase
    .from("team_members")
    .select("member_id, username, allowed, admin, stores")
    .eq("active", true)
    .order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({ id: r.member_id as string, username: r.username as string, allowed: (r.allowed as string[]) ?? [], admin: !!r.admin, stores: (r.stores as string[] | null) ?? null }));
}

export async function createMember(rawUsername: string, password: string, access: MemberAccess): Promise<string | null> {
  const { allowed, stores } = access;
  const admin = !!access.admin;
  // Guarda-se como foi escrito (com maiúsculas); para entrar, maiúsculas e minúsculas contam igual.
  const username = rawUsername.trim();
  const login = normalizeUsername(rawUsername);
  if (!isValidUsername(login)) return "O nome de utilizador deve ter 3 a 30 caracteres: letras, números, ponto, hífen ou _.";
  if (password.length < 8) return "A password tem de ter pelo menos 8 caracteres.";

  if (!isSupabaseConfigured) {
    if (demoList().some((m) => normalizeUsername(m.username) === login)) return "Já existe um utilizador com esse nome.";
    writeStore(DEMO_KEY, [...demoList(), { id: `demo-${Date.now().toString(36)}`, username, allowed, admin, stores }]);
    return null;
  }

  const supabase = createClient();
  const { data: me } = await supabase.auth.getUser();
  if (!me.user) return "A sessão terminou. Entra outra vez.";

  // Cliente à parte, para criar a conta nova sem trocar a sessão de quem está a criar.
  const temp = createSupabase(supabaseUrl!, supabaseAnonKey!, {
    auth: { persistSession: false, autoRefreshToken: false, storageKey: "bcbase-new-member" },
  });
  const { data, error } = await temp.auth.signUp({ email: usernameToEmail(login), password, // pw_prompts_left: nos 2 primeiros logins a app pergunta se quer mudar a palavra-passe.
    options: { data: { username, display_name: username, pw_prompts_left: 2 } } });
  if (error) return error.message.toLowerCase().includes("registered") ? "Já existe um utilizador com esse nome." : `Não foi possível criar a conta: ${error.message}`;
  if (!data.user || !data.session) return "A conta foi criada mas precisa de confirmação por email. Desliga \"Confirm email\" no Supabase.";
  await temp.from("profiles").insert({ user_id: data.user.id, username });
  await temp.auth.signOut();

  const { error: teamError } = await supabase
    .from("team_members")
    // O dono não é enviado: a base de dados usa a conta de quem está a criar (dono ou administrador).
    .insert({ member_id: data.user.id, username, allowed, admin, stores });
  if (teamError) return `A conta foi criada mas não foi possível dar-lhe acesso: ${teamError.message}`;
  return null;
}

export async function updateMember(id: string, access: MemberAccess): Promise<string | null> {
  const change = access.admin === undefined ? { allowed: access.allowed, stores: access.stores } : access;
  if (!isSupabaseConfigured) {
    writeStore(DEMO_KEY, demoList().map((m) => (m.id === id ? { ...m, ...change } : m)));
    return null;
  }
  const { error } = await createClient().from("team_members").update(change).eq("member_id", id);
  return error ? error.message : null;
}

/** Tira o acesso: o utilizador deixa de conseguir ver os dados da conta. */
export async function removeMember(id: string): Promise<string | null> {
  if (!isSupabaseConfigured) {
    writeStore(DEMO_KEY, demoList().filter((m) => m.id !== id));
    return null;
  }
  const { error } = await createClient().from("team_members").update({ active: false, allowed: [] }).eq("member_id", id);
  return error ? error.message : null;
}
