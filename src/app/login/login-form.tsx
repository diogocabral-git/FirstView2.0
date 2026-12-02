"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { signIn, signUp } from "./actions";
import { LoginError } from "./login-error";

const input = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

export function LoginForm({ enabled }: { enabled: boolean }) {
  const params = useSearchParams();
  const [mode, setMode] = useState<"login" | "signup">(params.get("mode") === "signup" ? "signup" : "login");
  const signup = mode === "signup";

  return (
    <div className="space-y-4">
      <div className="flex rounded-lg border border-border p-0.5 text-sm">
        {(["login", "signup"] as const).map((m) => (
          <button key={m} type="button" onClick={() => setMode(m)} className={cn("flex-1 rounded-md py-1.5", mode === m ? "bg-muted font-medium" : "text-muted-foreground")}>
            {m === "login" ? "Entrar" : "Criar conta"}
          </button>
        ))}
      </div>
      <form action={signup ? signUp : signIn} className="space-y-3">
        <input name="username" required autoComplete="username" autoCapitalize="none" placeholder="Nome de utilizador" className={input} />
        <input name="password" type="password" required autoComplete={signup ? "new-password" : "current-password"} placeholder="Password" className={input} />
        {signup && <input name="confirm" type="password" required autoComplete="new-password" placeholder="Repetir password" className={input} />}
        <LoginError />
        <button disabled={!enabled} className="w-full rounded-lg bg-primary py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
          {signup ? "Criar conta" : "Entrar"}
        </button>
        {signup && <p className="text-xs text-muted-foreground">Cada conta tem os seus próprios dados. Só tu vês o que preenches.</p>}
      </form>
    </div>
  );
}
