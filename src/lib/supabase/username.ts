// O Supabase identifica as contas por email. Para entrar só com nome de utilizador,
// cada nome é convertido num email interno (nunca recebe mensagens).
export const USERNAME_DOMAIN = "users.firstview.app";

export const normalizeUsername = (u: string) => u.trim().toLowerCase();
export const isValidUsername = (u: string) => /^[a-z0-9._-]{3,30}$/.test(u);
export const usernameToEmail = (u: string) => `${normalizeUsername(u)}@${USERNAME_DOMAIN}`;
export const emailToUsername = (email: string | undefined | null) =>
  email?.endsWith(`@${USERNAME_DOMAIN}`) ? email.slice(0, -USERNAME_DOMAIN.length - 1) : (email ?? "");
