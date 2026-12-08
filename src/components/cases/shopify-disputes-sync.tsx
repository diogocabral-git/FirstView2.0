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
const lastKey = (store: string) => `fv.local.cbSync.${store}`;

type State = { kind: "idle" | "busy" | "ok" | "error"; text?: string; at?: number };

export function ShopifySyncButton({ config, setRecords, addLog }: {
  config: CaseConfig;
  setRecords: (next: CaseRecord[] | ((prev: CaseRecord[]) => CaseRecord[])) => void;
  addLog: (id: string, kind: CaseLogEntry["kind"], text: string) => void;
}) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const labelOf = useCallback((k: string) => config.statuses.find((s) => s.key === k)?.label ?? k, [config]);

  const run = useCallback(async (auto: boolean) => {
    if (isAllStores()) return;
    const store = activeStoreId();
    setState({ kind: "busy" });
    try {
      const res = await fetch(`/api/shopify/disputes?store=${encodeURIComponent(store)}`, { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as { disputes?: SyncedDispute[]; error?: string };
      if (!res.ok || !body.disputes) {
        // Loja sem ligação à Shopify: ao abrir a página não se mostra erro nenhum.
        if (auto && res.status === 404) return setState({ kind: "idle" });
        return setState({ kind: "error", text: body.error ?? "Não consegui ler os chargebacks do Shopify." });
      }
      let r: ReturnType<typeof mergeShopifyDisputes> | null = null;
      setRecords((prev) => {
        r = mergeShopifyDisputes(prev, body.disputes!, labelOf);
        return r.added || r.updated ? r.records : prev;
      });
      if (!r) r = { records: [], added: 0, updated: 0, log: [] };
      const { added, updated, log } = r as ReturnType<typeof mergeShopifyDisputes>;
      for (const l of log) addLog(l.id, "status", l.text);
      localStorage.setItem(lastKey(store), String(Date.now()));
      setState({ kind: "ok", at: Date.now(), text: added || updated ? `${added ? `${added} novo${added === 1 ? "" : "s"}` : ""}${added && updated ? " · " : ""}${updated ? `${updated} atualizado${updated === 1 ? "" : "s"}` : ""}` : "sem alterações" });
    } catch {
      setState({ kind: "error", text: "Sem ligação ao servidor." });
    }
  }, [addLog, labelOf, setRecords]);

  useEffect(() => {
    const store = activeStoreId();
    const last = Number(localStorage.getItem(lastKey(store)) ?? 0);
    if (Date.now() - last <= AUTO_EVERY_MS) return;
    const t = setTimeout(() => void run(true), 0);
    return () => clearTimeout(t);
    // Só ao abrir a página.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isAllStores()) return null;
  return (
    <div className="flex items-center gap-2">
      {state.kind === "error" && <span className="max-w-xs text-xs text-red-400" title={state.text}>{state.text}</span>}
      {state.kind === "ok" && <span className="hidden text-xs text-muted-foreground md:inline">Shopify: {state.text}</span>}
      <button onClick={() => run(false)} disabled={state.kind === "busy"} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60" title="Ler os chargebacks do Shopify Payments">
        <RefreshCw className={cn("size-4", state.kind === "busy" && "animate-spin")} /> Atualizar do Shopify
      </button>
    </div>
  );
}
