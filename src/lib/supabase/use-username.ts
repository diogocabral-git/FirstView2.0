"use client";

import { useEffect, useState } from "react";
import { createClient } from "./client";
import { isSupabaseConfigured } from "./env";
import { emailToUsername } from "./username";
import { useAccess } from "../access";

export const OWNER_LABEL = "Gestão";

/** Nome de utilizador da sessão atual (null sem sessão ou em modo demo). */
export function useUsername() {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    createClient()
      .auth.getUser()
      .then(({ data }) => setName(data.user ? emailToUsername(data.user.email) : null));
  }, []);
  return name;
}

/**
 * Nome que fica nos registos (notas, decisões, horas).
 * O dono aparece como "Gestão", para a equipa não ficar a saber que conta é a dona dos dados.
 */
export function useAuthorName() {
  const name = useUsername();
  const access = useAccess();
  return access.role === "owner" ? OWNER_LABEL : name;
}
