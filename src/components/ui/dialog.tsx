"use client";

// Janela de confirmação da plataforma (em vez do confirm/alert do browser), no estilo do "Apagar a loja".
// Uso: if (await askConfirm({ title, body })) { ... }   ·   await showNotice({ title, body })

import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { cn } from "@/lib/utils";

type Tone = "danger" | "confirm" | "wait";
type Request = { title: string; body?: string; confirmLabel?: string; cancelLabel?: string | null; tone: Tone; input?: { placeholder?: string }; resolve: (ok: boolean, text?: string) => void };

let current: Request | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

function open(req: Omit<Request, "resolve">) {
  current?.resolve(false);
  return new Promise<boolean>((resolve) => {
    current = { ...req, resolve: (ok) => resolve(ok) };
    emit();
  });
}

/** Pede um texto obrigatório (ex.: motivo). Devolve null se cancelar. */
export function askText(o: { title: string; body?: string; placeholder?: string; confirmLabel?: string }) {
  current?.resolve(false);
  return new Promise<string | null>((resolve) => {
    current = {
      tone: "wait", title: o.title, body: o.body, confirmLabel: o.confirmLabel ?? "Enviar", cancelLabel: "Cancelar",
      input: { placeholder: o.placeholder },
      resolve: (ok, text) => resolve(ok && text?.trim() ? text.trim() : null),
    };
    emit();
  });
}

/** Pergunta sim/não. tone "danger" para apagar, "confirm" para o resto. */
export function askConfirm(o: { title: string; body?: string; confirmLabel?: string; tone?: "danger" | "confirm" }) {
  return open({ tone: o.tone ?? "confirm", title: o.title, body: o.body, confirmLabel: o.confirmLabel ?? "Sim, continuar", cancelLabel: "Cancelar" });
}

/** Aviso só com um botão para fechar. */
export function showNotice(o: { title: string; body?: string }) {
  return open({ tone: "wait", title: o.title, body: o.body, confirmLabel: "Entendi", cancelLabel: null });
}

function close(ok: boolean, text?: string) {
  const r = current;
  current = null;
  emit();
  r?.resolve(ok, text);
}

const TONES: Record<Tone, { box: string; title: string; button: string; Icon: typeof AlertTriangle }> = {
  danger: { box: "border-red-500/40", title: "text-red-300", button: "border-red-500/50 bg-red-500/15 text-red-200 hover:bg-red-500/25", Icon: AlertTriangle },
  confirm: { box: "border-emerald-500/40", title: "text-emerald-300", button: "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25", Icon: CheckCircle2 },
  wait: { box: "border-amber-500/40", title: "text-amber-300", button: "border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25", Icon: Clock },
};

/** Pôr uma vez na página (ou layout) para as janelas aparecerem. */
export function DialogHost() {
  const req = useSyncExternalStore(subscribe, () => current, () => null);
  if (!req) return null;
  return <Dialog key={req.title + (req.body ?? "")} req={req} />;
}

function Dialog({ req }: { req: Request }) {
  const [text, setText] = useState("");
  const t = TONES[req.tone];
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" onClick={() => close(false)}>
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && close(false)}
        className={cn("w-full max-w-sm space-y-3 rounded-xl border bg-card p-4 shadow-2xl", t.box)}
      >
        <p className={cn("flex items-start gap-2 font-medium", t.title)}>
          <t.Icon className="mt-0.5 size-4 shrink-0" />
          {req.title}
        </p>
        {req.body && <p className="text-sm text-muted-foreground">{req.body}</p>}
        {req.input && (
          <textarea
            autoFocus
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={req.input.placeholder}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
          />
        )}
        <div className="flex gap-2">
          <button
            autoFocus={!req.input}
            disabled={!!req.input && !text.trim()}
            onClick={() => close(true, text)}
            className={cn("rounded-lg border px-3 py-1.5 text-sm font-medium disabled:opacity-50", t.button)}
          >
            {req.confirmLabel}
          </button>
          {req.cancelLabel && (
            <button onClick={() => close(false)} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
              {req.cancelLabel}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
