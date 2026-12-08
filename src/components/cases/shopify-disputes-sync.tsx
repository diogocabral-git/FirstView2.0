"use client";

// Botão "Atualizar do Shopify" dos Chargebacks: lê os chargebacks da loja no Shopify Payments e
// junta-os aos casos (cria os novos, atualiza estado, valor e prazo dos que já existem).
// Também corre sozinho ao abrir a página, no máximo de 15 em 15 minutos por loja.

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { activeStoreId, isAllStores } from "@/lib/store";
import { mergeShopifyDisputes, type SyncedDispute } from "@/lib/chargebacks";
import type { CaseConfig, CaseLogEntry, CaseRecord } from "@/lib/cases";

const AUTO_EVERY_MS = 15 * 60_000;
const SOURCES = {
  shopify: { name: "Shopify", url: "/api/shopify/disputes", last: (s: string) => `fv.local.cbSync.${s}`, title: "Ler os chargebacks do Shopify Payments" },
  whop: { name: "Whop", url: "/api/whop/disputes", last: (s: string) => `fv.local.cbSyncWhop.${s}`, title: "Ler os chargebacks do Whop" },
} as const;

type State = { kind: "idle" | "busy" | "ok" | "error" | "off"; text?: string; at?: number };

export function ShopifySyncButton({ source = "shopify", config, setRecords, addLog }: {
  source?: keyof typeof SOURCES;
  config: CaseConfig;
  setRecords: (next: CaseRecord[] | ((prev: CaseRecord[]) => CaseRecord[])) => void;
  addLog: (id: string, kind: CaseLogEntry["kind"], text: string) => void;
}) {
  const src = SOURCES[source];
  const [state, setState] = useState<State>({ kind: "idle" });
  const labelOf = useCallback((k: string) => config.statuses.find((s) => s.key === k)?.label ?? k, [config]);

  const run = useCallback(async (auto: boolean) => {
    if (isAllStores()) return;
    const store = activeStoreId();
    setState({ kind: "busy" });
    try {
      const res = await fetch(`${src.url}?store=${encodeURIComponent(store)}`, { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as { disputes?: SyncedDispute[]; error?: string; notConfigured?: boolean };
      if (!res.ok || !body.disputes) {
        // Loja sem ligação à Shopify: ao abrir a página não se mostra erro nenhum.
        if (auto && res.status === 404) return setState({ kind: "idle" });
        // Whop sem chave: o botão nem aparece.
        if (body.notConfigured) return setState({ kind: auto ? "off" : "error", text: body.error });
        return setState({ kind: "error", text: body.error ?? `Não consegui ler os chargebacks do ${src.name}.` });
      }
      let r: ReturnType<typeof mergeShopifyDisputes> | null = null;
      setRecords((prev) => {
        r = mergeShopifyDisputes(prev, body.disputes!, labelOf);
        return r.added || r.updated ? r.records : prev;
      });
      if (!r) r = { records: [], added: 0, updated: 0, log: [] };
      const { added, updated, log } = r as ReturnType<typeof mergeShopifyDisputes>;
      for (const l of log) addLog(l.id, "status", l.text);
      localStorage.setItem(src.last(store), String(Date.now()));
      setState({ kind: "ok", at: Date.now(), text: added || updated ? `${added ? `${added} novo${added === 1 ? "" : "s"}` : ""}${added && updated ? " · " : ""}${updated ? `${updated} atualizado${updated === 1 ? "" : "s"}` : ""}` : `sem alterações (${body.disputes.length} lido${body.disputes.length === 1 ? "" : "s"})` });
    } catch {
      setState({ kind: "error", text: "Sem ligação ao servidor." });
    }
  }, [addLog, labelOf, setRecords, src]);

  useEffect(() => {
    const store = activeStoreId();
    const last = Number(localStorage.getItem(src.last(store)) ?? 0);
    if (Date.now() - last <= AUTO_EVERY_MS) return;
    const t = setTimeout(() => void run(true), 0);
    return () => clearTimeout(t);
    // Só ao abrir a página.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isAllStores() || state.kind === "off") return null;
  return (
    <div className="flex items-center gap-2">
      {state.kind === "error" && <span className="max-w-xs text-xs text-red-400" title={state.text}>{state.text}</span>}
      {state.kind === "ok" && <span className="hidden text-xs text-muted-foreground md:inline">{src.name}: {state.text}</span>}
      <button onClick={() => run(false)} disabled={state.kind === "busy"} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60" title={src.title}>
        <RefreshCw className={cn("size-4", state.kind === "busy" && "animate-spin")} /> Atualizar do {src.name}
      </button>
    </div>
  );
}
