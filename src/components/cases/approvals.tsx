"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ClipboardCheck, ExternalLink, X } from "lucide-react";
import { readStoreFor, setActiveStore, STORES_KEY, useMounted, useStore, useStoreTick, writeStoreFor, type Store } from "@/lib/store";
import { approvalOf, caseConfigs, refundPctOf, reopenPending, logKey, type CaseConfig, type CaseLog, type CaseRecord } from "@/lib/cases";
import { dayShort } from "@/lib/dates";
import { useAuthorName } from "@/lib/supabase/use-username";
import { CaseFields, caseHref, curOf, fmtCur, fmtPercent } from "./case-tracker";

// Caixa de entrada do dono: casos de todas as lojas que estão à espera de aprovação.

const KINDS = (Object.values(caseConfigs) as CaseConfig[]).filter((c) => c.approval || c.lockClosed);
const defaultStores = (): Store[] => [{ id: "main", name: "A minha loja" }];
const noCases = (): CaseRecord[] => [];
const noLog = (): CaseLog => ({});

type Pending = { store: Store; config: CaseConfig; record: CaseRecord; type: "refund" | "reopen" };

function usePending(): Pending[] {
  const tick = useStoreTick();
  const [stores] = useStore<Store[]>(STORES_KEY, defaultStores);
  return useMemo(() => {
    void tick;
    const out: Pending[] = [];
    for (const store of stores.length ? stores : defaultStores()) {
      for (const config of KINDS) {
        for (const record of readStoreFor<CaseRecord[]>(config.storageKey, store.id, noCases)) {
          if (approvalOf(config, record) === "pending") out.push({ store, config, record, type: "refund" });
          if (reopenPending(record)) out.push({ store, config, record, type: "reopen" });
        }
      }
    }
    return out.sort((a, b) => a.record.date.localeCompare(b.record.date));
  }, [tick, stores]);
}

/** Número de pedidos pendentes, ao lado de "Aprovações" no menu. */
export function PendingBadge() {
  return useMounted() ? <Count /> : null;
}

function Count() {
  const count = usePending().length;
  if (!count) return null;
  return <span className="ml-auto rounded-full bg-amber-500/20 px-1.5 text-xs font-medium tabular-nums text-amber-400">{count}</span>;
}

export function Approvals() {
  const mounted = useMounted();
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return <Inner />;
}

function Inner() {
  const pending = usePending();
  const [stores] = useStore<Store[]>(STORES_KEY, defaultStores);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Aprovações</h1>
        <p className="text-muted-foreground">Pedidos de reembolso e de reabertura à espera da tua decisão, de todas as lojas. Só tu vês esta página.</p>
      </div>
      {pending.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card p-12 text-center text-muted-foreground">
          <ClipboardCheck className="size-8" />
          <p>Não há pedidos à espera de aprovação.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {pending.map((p) => <PendingCard key={`${p.type}-${p.store.id}-${p.config.kind}-${p.record.id}`} item={p} showStore={stores.length > 1} />)}
        </div>
      )}
    </div>
  );
}

function PendingCard({ item, showStore }: { item: Pending; showStore: boolean }) {
  const { store, config, record, type } = item;
  const router = useRouter();
  const username = useAuthorName();
  const [note, setNote] = useState("");
  const cur = curOf(config, record);
  const field = config.approval?.field ?? "approvalStatus";
  const refundedRaw = config.refundedField ? Number(record[config.refundedField]) : NaN;
  const pct = refundPctOf(config, record);
  // Valor a devolver: o que foi indicado ou, sem ele, a % pedida sobre o valor da encomenda.
  const toRefund = Number.isFinite(refundedRaw) && refundedRaw > 0 ? refundedRaw : (record.amount * pct) / 100;

  function decide(approve: boolean) {
    const records = readStoreFor<CaseRecord[]>(config.storageKey, store.id, noCases);
    const reopenTo = config.statuses.find((s) => s.open)?.key ?? record.status;
    const clear = { reopenStatus: null, reopenReason: null, reopenBy: null, reopenAt: null };
    writeStoreFor(
      config.storageKey,
      store.id,
      records.map((r) =>
        r.id !== record.id ? r : type === "reopen" ? { ...r, ...clear, ...(approve ? { status: reopenTo } : {}) } : { ...r, [field]: approve ? "approved" : "rejected" },
      ),
    );
    const log = readStoreFor<CaseLog>(logKey(config), store.id, noLog);
    const at = new Date().toISOString();
    const entries = [
      ...(log[record.id] ?? []),
      { at, by: username, kind: "status" as const, text: type === "reopen" ? (approve ? "Reabertura aprovada: o caso voltou a ficar aberto" : "Reabertura recusada") : approve ? "Reembolso aprovado" : "Reembolso recusado" },
      ...(note.trim() ? [{ at, by: username, kind: "note" as const, text: note.trim() }] : []),
    ];
    writeStoreFor(logKey(config), store.id, { ...log, [record.id]: entries });
  }

  function open() {
    setActiveStore(store.id);
    router.push(`${caseHref(config)}#${encodeURIComponent(record.id)}`);
  }

  return (
    <article className="rounded-xl border border-amber-500/30 bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 p-5">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            {config.title} · {dayShort(record.date)}{showStore ? ` · ${store.name}` : ""}
          </p>
          <h3 className="mt-0.5 text-lg font-semibold">
            {String(record.order ?? "")}
            {record.customer ? <span className="font-normal text-muted-foreground"> · {String(record.customer)}</span> : null}
          </h3>
          {record.threat === "Sim" ? <p className="mt-1 text-sm text-red-400">Ameaça de chargeback / banco</p> : null}
        </div>
        <button onClick={open} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted">
          <ExternalLink className="size-4" /> Ver caso
        </button>
      </div>
      <CaseFields config={config} record={record} wide className="space-y-4 border-t border-border px-5 py-4" />
      <div className="border-t border-border bg-amber-500/5 px-5 py-4">
        {type === "reopen" ? (
          <p className="text-sm">
            <span className="font-medium text-amber-300">Pedido de reabertura</span>
            {record.reopenBy ? <span className="text-muted-foreground"> · por {String(record.reopenBy)}</span> : null}
            <span className="mt-1 block whitespace-pre-wrap"><span className="text-muted-foreground">Motivo: </span>{String(record.reopenReason ?? "")}</span>
          </p>
        ) : (
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-amber-300">Pedido de aprovação do reembolso</p>
          <dl className="grid gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">Valor da encomenda</dt>
              <dd className="mt-0.5 font-medium tabular-nums">{fmtCur(record.amount, cur)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Desconto pedido</dt>
              <dd className="mt-0.5 font-medium tabular-nums">{fmtPercent(Math.round(pct * 100) / 100)}{record.resolution ? <span className="font-normal text-muted-foreground"> · {String(record.resolution)}</span> : null}</dd>
            </div>
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 sm:-my-2">
              <dt className="text-amber-300">Valor a reembolsar</dt>
              <dd className="mt-0.5 text-xl font-semibold tabular-nums">{fmtCur(toRefund, cur)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Fica para a loja</dt>
              <dd className="mt-0.5 font-medium tabular-nums">{fmtCur(Math.max(0, record.amount - toRefund), cur)}</dd>
            </div>
          </dl>
        </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={type === "reopen" ? "Nota para a equipa (opcional)" : "Nota para a equipa (opcional, ex.: oferece 40%)"} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-1.5 text-sm outline-none focus:border-primary sm:max-w-md" />
          <button onClick={() => decide(true)} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500"><Check className="size-4" /> Aprovar</button>
          <button onClick={() => decide(false)} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted"><X className="size-4" /> Recusar</button>
        </div>
      </div>
    </article>
  );
}
