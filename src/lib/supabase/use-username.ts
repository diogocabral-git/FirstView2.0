"use client";

import { useEffect, useState } from "react";
import { createClient } from "./client";
import { isSupabaseConfigured } from "./env";
import { emailToUsername } from "./username";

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
