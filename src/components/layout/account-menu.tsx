"use client";

import { useEffect, useState } from "react";
import { LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { emailToUsername } from "@/lib/supabase/username";
import { signOut } from "@/app/login/actions";

/** Fundo do menu lateral: nome do utilizador e botão para sair. */
export function AccountMenu() {
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    createClient()
      .auth.getUser()
      .then(({ data }) => setName(emailToUsername(data.user?.email)));
  }, []);

  const label = name ?? "A minha conta";
  return (
    <div className="flex items-center gap-3 border-t border-border px-4 py-3">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium uppercase">{name ? name.slice(0, 2) : "BC"}</div>
      <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
      {isSupabaseConfigured && (
        <form action={async () => {
          localStorage.removeItem("fv.owner");
          for (const k of Object.keys(localStorage)) if (k.startsWith("fv.v2.")) localStorage.removeItem(k);
          await signOut();
        }}>
          <button aria-label="Sair" title="Sair" className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
            <LogOut className="size-4" />
          </button>
        </form>
      )}
    </div>
  );
}
