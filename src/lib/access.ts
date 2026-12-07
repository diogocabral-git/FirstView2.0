"use client";

// Que secções a pessoa com sessão pode ver.
// Dono (ou modo demo) e administrador: tudo, incluindo Aprovações e gerir os utilizadores.
// Utilizador da equipa: só as secções que lhe deram.

import { useSyncExternalStore } from "react";
import { allNavItems } from "./nav";
import { isSupabaseConfigured } from "./supabase/env";

export const USERS_HREF = "/users";
export const APPROVALS_HREF = "/approvals";
/** Secções só do dono: nunca se dão a utilizadores da equipa. */
export const OWNER_ONLY = [USERS_HREF, APPROVALS_HREF];

export type Access =
  | { role: "loading" }
  | { role: "owner" | "demo" }
  | { role: "member"; allowed: string[]; admin?: boolean; stores?: string[] | null }
  | { role: "revoked" };

let current: Access = isSupabaseConfigured ? { role: "loading" } : { role: "demo" };
const listeners = new Set<() => void>();

export function setAccess(next: Access) {
  current = next;
  listeners.forEach((l) => l());
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

export function useAccess(): Access {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

/** Secções que se podem dar a um utilizador (todas menos as que são só do dono). */
export const grantableItems = allNavItems.filter((i) => !OWNER_ONLY.includes(i.href));

/** A secção a que um caminho pertence (ex.: /competitors/empresa → /competitors). */
export function sectionOf(pathname: string) {
  return allNavItems.find((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))?.href ?? null;
}

export function canSee(access: Access, href: string) {
  if (access.role === "owner" || access.role === "demo") return true;
  if (access.role === "member" && access.admin) return true;
  if (access.role === "member") return !OWNER_ONLY.includes(href) && access.allowed.includes(href);
  return false;
}

/** Pode gerir os utilizadores (dono, modo demo ou administrador). */
export const canManageUsers = (access: Access) => access.role === "owner" || access.role === "demo" || (access.role === "member" && !!access.admin);

/** Primeira secção a que o utilizador tem acesso (para onde ir depois do login). */
export function firstAllowed(access: Access) {
  return allNavItems.find((i) => canSee(access, i.href))?.href ?? null;
}
