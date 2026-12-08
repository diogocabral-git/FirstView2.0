"use client";

// Pop-up para os utilizadores criados em Utilizadores: no 1.º e no 2.º login pergunta se querem
// mudar a palavra-passe que lhes foi dada. O login (app/login/actions.ts) liga o aviso (pw_prompt)
// e conta quantas vezes ainda vai aparecer (pw_prompts_left). Depois de mudar, não volta a aparecer.

import { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/client";
import { emailToUsername } from "@/lib/supabase/username";
import { Modal, PasswordModal } from "./account-menu";

export function PasswordPrompt() {
  const [username, setUsername] = useState<string | null>(null);
  const [step, setStep] = useState<"ask" | "form" | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    createClient()
      .auth.getUser()
      .then(({ data }) => {
        const u = data.user;
        if (!u?.user_metadata?.pw_prompt) return;
        setUsername(emailToUsername(u.email));
        setStep("ask");
      });
  }, []);

  /** Este login já mostrou o aviso. changed: a palavra-passe foi mudada, não volta a perguntar. */
  async function dismiss(changed = false) {
    await createClient().auth.updateUser({ data: changed ? { pw_prompt: false, pw_prompts_left: 0 } : { pw_prompt: false } });
  }

  if (!step || !username) return null;

  if (step === "form")
    return (
      <PasswordModal
        username={username}
        onChanged={() => dismiss(true)}
        onClose={() => {
          setStep(null);
          void dismiss();
        }}
      />
    );

  const later = () => {
    setStep(null);
    void dismiss();
  };

  return (
    <Modal title="Mudar a palavra-passe?" onClose={later}>
      <div className="space-y-4">
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <KeyRound className="mt-0.5 size-4 shrink-0" />
          A tua conta foi criada com uma palavra-passe dada por outra pessoa. Queres mudá-la agora para uma só tua?
        </p>
        <div className="flex justify-end gap-2">
          <button onClick={later} className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted">Agora não</button>
          <button autoFocus onClick={() => setStep("form")} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
            Mudar agora
          </button>
        </div>
      </div>
    </Modal>
  );
}
