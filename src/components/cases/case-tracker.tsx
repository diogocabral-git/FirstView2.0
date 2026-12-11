"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, Lock, RotateCcw, ExternalLink, MessageSquarePlus, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useActiveStoreName, useMounted, useStore, useStoreTick, writeStore } from "@/lib/store";
import { StoreOverview } from "@/components/cases/store-overview";
import { CaseDocuments } from "@/components/cases/case-documents";
import { ChargebacksBoard } from "@/components/cases/chargebacks-board";
import { ShopifySyncButton } from "@/components/cases/shopify-disputes-sync";
import { addDays, dayShort, todayInLisbon } from "@/lib/dates";
import { getDays, getFeeSettings } from "@/lib/data";
import { sumDays } from "@/lib/profit-sheet";
import { APPROVAL_STATES, autoApproved, CHECK_SEP, checkedOf, approvalOf, isLocked, reopenPending, outcomeOf, refundPctOf, caseConfigs, logKey, migrateRecords, type CaseConfig, type CaseLog, type CaseLogEntry, type CaseRecord, type Tone } from "@/lib/cases";
import { OFFER_ANSWERS, chargebackInsights, nextStep, missingEvidence, offerValue, offersOf, offersToString, parseChargeback, type Offer } from "@/lib/chargebacks";
import { useAuthorName } from "@/lib/supabase/use-username";
import { askConfirm, askText, showNotice } from "@/components/ui/dialog";
import { PeriodSelect, customLabel, initialPeriod, periodDates, type Period } from "@/components/ui/range-picker";
import { fmtMoney, fmtPct, parseNumber } from "@/components/profit-sheet/format";

const toneClass: Record<Tone, string> = {
  neutral: "bg-sky-500/15 text-sky-300",
  warning: "bg-amber-500/15 text-amber-400",
  good: "bg-emerald-500/15 text-emerald-400",
  bad: "bg-red-500/15 text-red-400",
};
const empty = (): CaseRecord[] => [];
const emptyLog = (): CaseLog => ({});
const isNum = (t: string) => t === "money" || t === "percent";
export const fmtPercent = (n: number) => `${n.toLocaleString("pt-PT", { maximumFractionDigits: 2 })}%`;
const SYMBOL: Record<string, string> = { GBP: "£", EUR: "€", USD: "$" };
export function fmtCur(n: number, cur: string) {
  try {
    return new Intl.NumberFormat("pt-PT", { style: "currency", currency: cur || "EUR" }).format(n);
  } catch {
    return fmtMoney(n);
  }
}
export const curOf = (config: CaseConfig, r: Record<string, unknown> | null | undefined) =>
  (config.currencyField && r && typeof r[config.currencyField] === "string" && (r[config.currencyField] as string)) || "EUR";
/** Regra das aprovações: reembolso igual ou acima do limite (novo ou alterado) vai para aprovação;
 *  se a % baixar para menos do limite, deixa de precisar de aprovação. */
function applyThreshold(config: CaseConfig, rec: CaseRecord, prev: CaseRecord | null): string | null {
  const ap = config.approval;
  if (!ap) return null;
  const pct = typeof rec.refundPct === "number" ? rec.refundPct : null;
  if (prev && prev.refundPct === rec.refundPct) return null;
  if (pct === null) {
    rec[ap.field] = null;
    return null;
  }
  if (autoApproved(ap, pct)) {
    rec[ap.field] = "approved";
    return `Aprovado automaticamente: reembolso de ${fmtPercent(pct)} (${ap.inclusive ? "até" : "abaixo de"} ${ap.threshold}%)`;
  }
  rec[ap.field] = "pending";
  return `Enviado para aprovação: reembolso de ${fmtPercent(pct)} (${ap.inclusive ? "acima de" : "igual ou acima de"} ${ap.threshold}%)`;
}

/** Converte uma vez os casos guardados com estados antigos. */
function useMigrate(config: CaseConfig, records: CaseRecord[]) {
  useEffect(() => {
    const next = migrateRecords(config, records);
    if (next) writeStore(config.storageKey, next);
  }, [config, records]);
}

function ApprovalBadge({ config, record, size = "xs" }: { config: CaseConfig; record: CaseRecord; size?: "xs" | "sm" }) {
  const a = approvalOf(config, record);
  if (!a) return <span className="text-muted-foreground/50">—</span>;
  return (
    <span className={cn("inline-block whitespace-nowrap rounded-md px-2 py-1 font-medium", size === "xs" ? "text-xs" : "text-sm", toneClass[APPROVAL_STATES[a].tone])}>
      {APPROVAL_STATES[a].label}
    </span>
  );
}
const plain = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
/** Procura pelo nome do cliente ou pela data do caso (03/12, 03/12/2026, 3-12, 2026-12-03 ou "3 dez"). */
function matchesSearch(r: CaseRecord, query: string) {
  const q = plain(query);
  if (!q) return true;
  if (plain(String(r.customer ?? "")).includes(q)) return true;
  if (q.length >= 3 && plain(String(r.order ?? "")).replace(/^#/, "").includes(q.replace(/^#/, ""))) return true;
  const [y, m, d] = r.date.split("-");
  const day = String(Number(d));
  const dates = [r.date, `${d}/${m}/${y}`, `${d}/${m}`, `${day}/${Number(m)}`, `${day}/${Number(m)}/${y}`, `${d}-${m}-${y}`, `${d}-${m}`, `${day}-${Number(m)}`, plain(dayShort(r.date))];
  const qd = q.replace(/\./g, "/");
  return dates.some((x) => x === qd || x.startsWith(qd + "/") || (qd.length >= 5 && x.startsWith(qd)));
}
/** Texto do histórico ao concluir: o resultado e porquê. */
function outcomeNote(config: CaseConfig, r: CaseRecord) {
  const o = outcomeOf(config, r);
  if (!o || !config.outcome) return "";
  const pct = refundPctOf(config, r);
  return ` · Resultado: ${o} (reembolso de ${fmtPercent(Math.round(pct * 100) / 100)}, ${o === "Perdida" ? "igual ou acima" : "abaixo"} de ${config.outcome.lostAtPct}%)`;
}
/** Só se conclui um caso com o reembolso aprovado. */
const statusOf0 = (config: CaseConfig, key: string) => !!config.statuses.find((s) => s.key === key)?.open;
function blockedStatus(config: CaseConfig, approved: boolean, key: string) {
  if (!config.approval || approved) return false;
  return !config.statuses.find((s) => s.key === key)?.open;
}
/** Ao escolher um estado de fecho: sem aprovação avisa e não deixa; com aprovação pede confirmação. */
async function confirmStatus(config: CaseConfig, approved: boolean, next: string) {
  const st = config.statuses.find((s) => s.key === next);
  if (st?.open !== false) return true;
  if (blockedStatus(config, approved, next)) {
    await showNotice({ title: "Aguarde pela aprovação", body: `O reembolso deste ${config.item} ainda não foi aprovado. Só depois da aprovação é que pode ser marcado como "${st.label}".` });
    return false;
  }
  return askConfirm({ title: `Marcar como "${st.label}"?`, body: `Confirmas que este ${config.item} fica ${st.label.toLowerCase()}? Sai da lista "Em aberto".` });
}
function StatusOptions({ config, dark = true }: { config: CaseConfig; approved?: boolean; current?: string; dark?: boolean }) {
  return (
    <>
      {config.statuses.map((s) => {
        return (
          <option key={s.key} value={s.key} className={dark ? "bg-card text-foreground" : undefined}>
            {s.label}
          </option>
        );
      })}
    </>
  );
}
const uid = () => Math.random().toString(36).slice(2, 10);

export function CaseTracker({ kind }: { kind: CaseConfig["kind"] }) {
  const mounted = useMounted();
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  const config = caseConfigs[kind];
  if (config.storeOverview && hash !== "loja") return <StoreOverview config={config} />;
  return <Inner config={config} />;
}

function Inner({ config }: { config: CaseConfig }) {
  const [today] = useState(todayInLisbon);
  const tick = useStoreTick();
  const [records, setRecords] = useStore<CaseRecord[]>(config.storageKey, empty);
  useMigrate(config, records);
  const [period, setPeriod] = useState<Period>(() => initialPeriod(today));
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | string>(config.startFilter ?? (config.noAllFilter ? "open" : "all"));
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<CaseRecord | "new" | null>(null);
  const router = useRouter();
  // Nas disputas só o nº da encomenda abre o caso (a linha não é clicável).
  const orderLinkOnly = config.kind === "disputes";
  const openCase = (id: string) => router.push(`${caseHref(config)}#${encodeURIComponent(id)}`);
  const [log, setLog] = useStore<CaseLog>(logKey(config), emptyLog);
  const username = useAuthorName();
  const amountLabel = config.amountLabel ?? "Valor";
  const storeName = useActiveStoreName();

  const addLog = (id: string, kind: CaseLogEntry["kind"], text: string) =>
    setLog((prev) => ({ ...prev, [id]: [...(prev[id] ?? []), { at: new Date().toISOString(), by: username, text, kind }] }));
  const changeStatus = async (r: CaseRecord, next: string) => {
    if (next === r.status || !(await confirmStatus(config, approvalOf(config, r) === "approved", next))) return;
    setRecords((prev) => prev.map((p) => (p.id === r.id ? { ...p, status: next } : p)));
    addLog(r.id, "status", `Estado: ${statusOf(r.status).label} → ${statusOf(next).label}${outcomeNote(config, { ...r, status: next })}`);
  };

  const span = periodDates(period.range, today, period.custom);
  const inPeriod = (date: string) => date >= span.from && date <= span.to;
  const monthRecords = records.filter((r) => inPeriod(r.date));
  const statusOf = (key: string) => config.statuses.find((s) => s.key === key) ?? config.statuses[0];
  const openRecords = records.filter((r) => statusOf(r.status).open);
  const monthAmount = monthRecords.reduce((a, r) => a + r.amount, 0);
  const openAmount = openRecords.reduce((a, r) => a + r.amount, 0);
  const refunded = config.refundedField ? monthRecords.reduce((a, r) => a + (Number(r[config.refundedField!]) || 0), 0) : 0;
  const fees = config.feeField ? monthRecords.reduce((a, r) => a + (Number(r[config.feeField!]) || 0), 0) : 0;
  const decided = records.filter((r) => statusOf(r.status).won || statusOf(r.status).lost);
  const wins = decided.filter((r) => statusOf(r.status).won).length;

  const gross = useMemo(() => {
    void tick;
    return sumDays(getDays(span.from, span.to), getFeeSettings()).gross;
  }, [tick, span.from, span.to]);

  const dueSoon = config.deadlineField
    ? openRecords.filter((r) => {
        const due = r[config.deadlineField!];
        return typeof due === "string" && due && due <= addDays(today, 3);
      })
    : [];

  const reasonField = config.fields.find((f) => f.key === "reason");
  const reasons = reasonField?.options?.map((o) => {
    const items = monthRecords.filter((r) => r.reason === o);
    return { label: o, count: items.length, amount: items.reduce((a, r) => a + r.amount, 0) };
  }).filter((r) => r.count > 0).sort((a, b) => b.amount - a.amount) ?? [];

  // Casos em aberto aparecem sempre, seja qual for o período (com o período, um caso de outro mês "desaparecia").
  const openFilter = (key: string) => key === "open" || !!config.statuses.find((s) => s.key === key)?.open;
  const matchesFilter = (r: CaseRecord, key: string) =>
    key === "all" || (key === "open" ? statusOf(r.status).open && approvalOf(config, r) !== "pending" : key.startsWith("ap:") ? approvalOf(config, r) === key.slice(3) : key.startsWith("out:") ? outcomeOf(config, r) === key.slice(4) : r.status === key);
  const inScope = (r: CaseRecord, key: string) => (config.startFilter && openFilter(key)) || inPeriod(r.date);
  const countFor = (key: string) => records.filter((r) => inScope(r, key) && matchesFilter(r, key)).length;
  const dueOf = (r: CaseRecord) => (config.deadlineField && typeof r[config.deadlineField] === "string" && r[config.deadlineField] ? String(r[config.deadlineField]) : "9999");
  const visible = records
    .filter((r) => query.trim() !== "" || inScope(r, statusFilter))
    .filter((r) => query.trim() !== "" || matchesFilter(r, statusFilter))
    .filter((r) => matchesSearch(r, query))
    // Em aberto: o prazo mais próximo primeiro. Resto: mais recentes primeiro.
    .sort((a, b) => (config.startFilter && openFilter(statusFilter) && !query.trim() ? dueOf(a).localeCompare(dueOf(b)) || b.date.localeCompare(a.date) : b.date.localeCompare(a.date)));

  const tableFields = config.fields.filter((f) => f.inTable && !f.hidden);
  const unseen = config.approval ? unseenDecisions(records, log).length : 0;
  const pageCur = (() => {
    const counts = new Map<string, number>();
    for (const r of monthRecords.length ? monthRecords : records) counts.set(curOf(config, r), (counts.get(curOf(config, r)) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "EUR";
  })();
  const money = (n: number) => fmtCur(n, pageCur);
  const guideEl = config.guide ? (
    <details className="rounded-xl border border-border bg-card px-5 py-3 text-sm">
      <summary className="cursor-pointer font-medium">Como tratar um {config.item}: passo a passo</summary>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-muted-foreground">
        {config.guide.map((g) => <li key={g}>{g}</li>)}
      </ol>
    </details>
  ) : null;
  const showReasons = !config.hideStats && reasons.length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {config.storeOverview && (
            <Link href={CASE_BASE[config.kind]} onClick={(e) => { e.preventDefault(); goHash(""); }} className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-4" /> Lojas
            </Link>
          )}
          <h1 className="text-2xl font-semibold">{config.title}{config.storeOverview && <span className="text-muted-foreground"> · {storeName}</span>}</h1>
          <p className="text-muted-foreground">{config.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {config.kind === "chargebacks" && <ShopifySyncButton config={config} setRecords={setRecords} addLog={addLog} />}
          {config.kind === "chargebacks" && <ShopifySyncButton source="whop" config={config} setRecords={setRecords} addLog={addLog} />}
          <PeriodSelect value={period} today={today} onChange={setPeriod} allowFuture />
          <button onClick={() => setEditing("new")} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
            <Plus className="size-4" /> {config.newLabel}
          </button>
        </div>
      </div>

      {config.kind !== "chargebacks" && (<>
      {guideEl}

      {config.outcomeStats && (() => {
        const won = records.filter((r) => (config.outcome ? outcomeOf(config, r) === "Ganha" : statusOf(r.status).won));
        const lost = records.filter((r) => (config.outcome ? outcomeOf(config, r) === "Perdida" : statusOf(r.status).lost));
        const decided = won.length + lost.length;
        const allCur = (() => {
          const counts = new Map<string, number>();
          for (const r of records) counts.set(curOf(config, r), (counts.get(curOf(config, r)) ?? 0) + 1);
          return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "EUR";
        })();
        // Valor devolvido: o reembolsado ou, sem ele, a % oferecida sobre a encomenda.
        const refundOf = (r: CaseRecord) => {
          const v = config.refundedField ? Number(r[config.refundedField]) : NaN;
          return Number.isFinite(v) && v > 0 ? v : (r.amount * refundPctOf(config, r)) / 100;
        };
        const saved = won.reduce((a, r) => a + Math.max(0, r.amount - refundOf(r)), 0);
        const lostValue = lost.reduce((a, r) => a + refundOf(r), 0);
        return (
          <section className="grid gap-4 sm:grid-cols-3">
            <Stat
              label="Win vs Loss rate"
              value={decided ? `${fmtPct((won.length / decided) * 100)} / ${fmtPct((lost.length / decided) * 100)}` : "—"}
              sub={`${won.length} ganha${won.length === 1 ? "" : "s"} · ${lost.length} perdida${lost.length === 1 ? "" : "s"}`}
            />
            <Stat
              label="Nº de disputas"
              value={String(records.length)}
              sub={`${records.filter((r) => statusOf(r.status).open).length} em aberto · ${records.filter((r) => !statusOf(r.status).open).length} concluída${records.filter((r) => !statusOf(r.status).open).length === 1 ? "" : "s"}`}
            />
            <Stat
              label="Valor salvo acumulado"
              value={fmtCur(saved, allCur)}
              sub={lostValue ? `${fmtCur(lostValue, allCur)} reembolsados nas perdidas` : "nas disputas ganhas"}
            />
          </section>
        );
      })()}

      {!config.hideStats && (
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label={`${amountLabel} no período`} value={money(monthAmount)} sub={`${monthRecords.length} ${config.item}${monthRecords.length === 1 ? "" : "s"}${fees ? ` · ${money(fees)} em taxas` : ""}${refunded ? ` · ${money(refunded)} reembolsado` : ""}`} />
        {config.rateLabel ? (
          <Stat label={config.rateLabel} value={gross ? fmtPct((monthAmount / gross) * 100) : "—"} sub={gross ? `sobre ${fmtMoney(gross)} de receita bruta` : "precisa da receita da Profit Sheet"} />
        ) : (
          <Stat label="Abertas" value={String(openRecords.length)} sub={`${money(openAmount)} em jogo`} />
        )}
        {config.rateLabel ? (
          <Stat label="Em aberto" value={String(openRecords.length)} sub={`${money(openAmount)} em jogo`} />
        ) : (
          <Stat label="Prazos a terminar" value={String(dueSoon.length)} sub="nos próximos 3 dias" tone={dueSoon.length ? "warning" : undefined} />
        )}
        {config.winRate ? (
          <Stat label="Taxa de vitória" value={decided.length ? fmtPct((wins / decided.length) * 100) : "—"} sub={`${wins} ganhos de ${decided.length} decididos`} />
        ) : (
          <Stat label="Motivo principal" value={reasons[0]?.label ?? "—"} sub={reasons[0] ? `${reasons[0].count} · ${money(reasons[0].amount)}` : "sem registos no período"} />
        )}
      </section>
      )}

      {dueSoon.length > 0 && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <div>
            <p className="font-medium text-amber-300">Prazos a terminar</p>
            <p className="text-muted-foreground">
              {dueSoon.map((r) => `${r.order} (${dayShort(String(r[config.deadlineField!]))})`).join(" · ")}
            </p>
          </div>
        </div>
      )}
      </>)}

      {editing && (
        <CaseForm
          config={config}
          initial={editing === "new" ? null : editing}
          today={today}
          onCancel={() => setEditing(null)}
          onSave={(rec) => {
            const existing = records.find((p) => p.id === rec.id);
            const sent = applyThreshold(config, rec, existing ?? null);
            if (!existing) rec.createdBy = username;
            else rec.createdBy = existing.createdBy ?? null;
            setRecords((prev) => (prev.some((p) => p.id === rec.id) ? prev.map((p) => (p.id === rec.id ? rec : p)) : [...prev, rec]));
            if (!existing) addLog(rec.id, "created", "Caso registado");
            else if (existing.status !== rec.status) addLog(rec.id, "status", `Estado: ${statusOf(existing.status).label} → ${statusOf(rec.status).label}${outcomeNote(config, rec)}`);
            else addLog(rec.id, "edited", "Dados atualizados");
            if (sent) addLog(rec.id, "status", sent);
            setEditing(null);
            if (!existing) openCase(rec.id);
          }}
        />
      )}

      {config.kind !== "chargebacks" ? (
      <section className={cn("grid grid-cols-1 gap-4", showReasons && "xl:grid-cols-[1fr_320px]")}>
        <div className="min-w-0 rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-3">
            <div className="flex flex-wrap gap-1 text-sm">
              {[
                ...(config.noAllFilter ? [] : [{ key: "all", label: "Todos" }]),
                ...(config.statuses.length > 2 || config.noAllFilter ? [{ key: "open", label: "Em aberto" }] : []),
                ...(config.approval ? [{ key: "ap:pending", label: "À espera de aprovação" }, { key: "decisions", label: unseen ? `Aprovadas (${unseen})` : "Aprovadas" }] : []),
                ...(config.outcome
                  ? [{ key: "out:Ganha", label: "Resolvidas a favor" }, { key: "out:Perdida", label: "Perdidas" }]
                  : config.statuses.filter((s) => !((config.statuses.length > 2 || config.noAllFilter) && s.key === "open")).map((s) => ({ key: s.key, label: s.label }))),
              ].map((f) => (
                <button key={f.key} onClick={() => setStatusFilter(f.key)} className={cn("rounded-md px-2.5 py-1", statusFilter === f.key ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground")}>
                  {f.label}
                  {config.startFilter && f.key !== "decisions" && (() => {
                    const n = countFor(f.key);
                    return n ? <span className={cn("ml-1.5 rounded-full px-1.5 text-xs tabular-nums", f.key === "needs_response" ? "bg-amber-500/20 text-amber-300" : "bg-muted-foreground/15")}>{n}</span> : null;
                  })()}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm">
              <Search className="size-4 text-muted-foreground" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cliente, encomenda ou data (ex.: 03/12)" className="w-44 bg-transparent outline-none sm:w-56" />
            </label>
          </div>
          {statusFilter === "decisions" ? (
            <Decisions
              config={config}
              records={records.filter((r) => query.trim() !== "" || inPeriod(r.date))}
              log={log}
              query={query}
              onOpen={(id, seenAt) => {
                setRecords((prev) => prev.map((p) => (p.id === id ? { ...p, decisionSeenAt: seenAt } : p)));
                openCase(id);
              }}
            />
          ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-4 py-2.5 text-left font-medium">Data</th>
                  {tableFields.map((f) => <th key={f.key} className={cn("px-4 py-2.5 font-medium", isNum(f.type) ? "text-right" : "text-left")}>{f.label}</th>)}
                  <th className="px-4 py-2.5 text-right font-medium">{amountLabel}</th>
                  {config.approval && <th className="px-4 py-2.5 text-left font-medium">Aprovação do reembolso</th>}
                  <th className="px-4 py-2.5 text-left font-medium">Estado</th>
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={tableFields.length + (config.approval ? 4 : 3)} className="px-4 py-12 text-center text-muted-foreground">
                      Ainda não há {config.item}s {statusFilter === "all" ? "neste período" : "com este filtro"}.{" "}
                      <button onClick={() => setEditing("new")} className="text-primary hover:underline">Adicionar</button>
                    </td>
                  </tr>
                )}
                {visible.map((r) => {
                  const st = statusOf(r.status);
                  return (
                    <tr key={r.id} onClick={orderLinkOnly ? undefined : () => openCase(r.id)} className={cn("group border-b border-border last:border-0 hover:bg-muted/40", !orderLinkOnly && "cursor-pointer")}>
                      <td className="whitespace-nowrap px-4 py-2.5">{dayShort(r.date)}</td>
                      {tableFields.map((f) => {
                        const v = r[f.key];
                        const overdue = (f.key === config.deadlineField && st.open && typeof v === "string" && v && v < today) || (f.key === "threat" && v === "Sim");
                        return (
                          <td key={f.key} className={cn("px-4 py-2.5", isNum(f.type) && "text-right tabular-nums", overdue && "text-red-400")}>
                            {v === null || v === "" || v === undefined ? <span className="text-muted-foreground/50">—</span> : orderLinkOnly && f.key === "order" ? (
                              <Link href={`${caseHref(config)}#${encodeURIComponent(r.id)}`} className="font-medium text-primary underline-offset-2 hover:underline">{String(v)}</Link>
                            ) : f.key === config.deadlineField && st.open && typeof v === "string" ? <DueCell due={v} today={today} /> : f.type === "money" ? fmtCur(Number(v), curOf(config, r)) : f.type === "percent" ? fmtPercent(Number(v)) : f.type === "date" ? dayShort(String(v)) : String(v)}
                          </td>
                        );
                      })}
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums">{fmtCur(r.amount, curOf(config, r))}</td>
                      {config.approval && <td className="px-4 py-2.5"><ApprovalBadge config={config} record={r} /></td>}
                      <td className="px-4 py-2.5">
                        {isLocked(config, r) ? (
                          <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium", toneClass[st.tone])}>
                            <Lock className="size-3" /> {st.label}{reopenPending(r) ? " · reabertura pedida" : ""}
                          </span>
                        ) : (
                        <select
                          value={r.status}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => changeStatus(r, e.target.value)}
                          className={cn("rounded-md border-0 px-2 py-1 text-xs font-medium outline-none", toneClass[st.tone])}
                        >
                          <StatusOptions config={config} approved={approvalOf(config, r) === "approved"} current={r.status} />
                        </select>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}
        </div>

        {showReasons && (
          <div className="rounded-xl border border-border bg-card p-5">
            <h3 className="font-semibold">Por {reasonField?.label.toLowerCase()}</h3>
            <p className="text-xs text-muted-foreground">{customLabel(span)}</p>
            <ul className="mt-4 space-y-3 text-sm">
              {reasons.map((r) => (
                <li key={r.label}>
                  <div className="flex justify-between">
                    <span>{r.label}</span>
                    <span className="tabular-nums text-muted-foreground">{r.count} · {money(r.amount)}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${monthAmount ? (r.amount / monthAmount) * 100 : 0}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      ) : (
        <ChargebacksBoard config={config} records={records} today={today} span={span} periodLabel={customLabel(span)} gross={gross} money={money} onOpen={openCase} onStatus={changeStatus} onNew={() => setEditing("new")} guide={guideEl} />
      )}
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "warning" }) {
  return (
    <div className={cn("rounded-xl border border-border bg-card p-5", tone === "warning" && "border-amber-500/40")}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn("mt-1 truncate text-2xl font-semibold tabular-nums", tone === "warning" && "text-amber-400")}>{value}</p>
      <p className="mt-1 text-sm text-muted-foreground">{sub}</p>
    </div>
  );
}

const inputCls = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

function CaseForm({ config, initial, today, onSave, onCancel }: {
  config: CaseConfig;
  initial: CaseRecord | null;
  today: string;
  onSave: (r: CaseRecord) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const base: Record<string, string> = { date: initial?.date ?? today, amount: initial ? String(initial.amount).replace(".", ",") : "", status: initial?.status ?? config.statuses[0].key };
    for (const f of config.fields) {
      const v = initial?.[f.key];
      base[f.key] = v === null || v === undefined ? (initial ? "" : f.default ?? "") : isNum(f.type) ? String(v).replace(".", ",") : String(v);
    }
    // Casos antigos sem o campo do valor: usa o valor que já estava guardado.
    if (initial && config.amountFrom && !base[config.amountFrom] && initial.amount) base[config.amountFrom] = String(initial.amount).replace(".", ",");
    return base;
  });
  const withRefund = (p: Record<string, string>) => {
    const base = parseNumber(p.orderValue ?? "");
    const pct = parseNumber(p.refundPct ?? "");
    if (!config.refundedField || base === null || pct === null) return p;
    return { ...p, [config.refundedField]: ((base * pct) / 100).toFixed(2).replace(".", ",") };
  };
  const set = (k: string, v: string) =>
    setValues((p) => (k === "orderValue" || k === "refundPct" ? withRefund({ ...p, [k]: v }) : { ...p, [k]: v }));
  const [paste, setPaste] = useState("");
  const fillFromMessage = () => {
    const found = parseMessage(paste, config);
    setValues((p) => withRefund({ ...p, ...found }));
  };
  const groups = groupFields(config);
  const pctNow = parseNumber(values.refundPct ?? "");
  const goesToApproval = !!config.approval && pctNow !== null && !autoApproved(config.approval, pctNow);
  // Aprovado depois de guardar: abaixo do limite fica aprovado; acima, só se já estava aprovado e a % não mudou.
  const formApproved = !!config.approval && pctNow !== null && (autoApproved(config.approval, pctNow) || (initial?.refundPct === pctNow && initial !== null && approvalOf(config, initial) === "approved"));
  const sym = SYMBOL[curOf(config, values)] ?? "€";
  const amount = parseNumber(config.amountFrom ? values[config.amountFrom] ?? "" : values.amount);
  const missing = config.fields.filter((f) => f.required && !values[f.key]?.trim());
  const valid = amount !== null && amount > 0 && values.date && missing.length === 0;

  function save() {
    if (!valid) return;
    const rec: CaseRecord = { ...(initial ?? {}), id: initial?.id ?? uid(), date: values.date, amount: amount!, status: blockedStatus(config, formApproved, values.status) ? (initial && statusOf0(config, initial.status) ? initial.status : config.statuses[0].key) : values.status };
    for (const f of config.fields) {
      const raw = values[f.key]?.trim() ?? "";
      rec[f.key] = raw === "" ? null : isNum(f.type) ? parseNumber(raw) : raw;
    }
    onSave(rec);
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-4 rounded-xl border border-border bg-card p-5">
      <h3 className="font-semibold">{initial ? `Editar ${config.item}` : config.newLabel}</h3>
      {!initial && config.amountFrom && !config.simpleForm && (
        <div className="space-y-2 rounded-lg border border-dashed border-border p-3">
          <p className="text-sm text-muted-foreground">{config.paste?.hint ?? "Cola aqui a mensagem do caso (como enviarias no WhatsApp) e carrega em Preencher. Os campos que a plataforma reconhecer ficam preenchidos; confirma o resto."}</p>
          <textarea rows={config.paste ? 6 : 4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={config.paste?.placeholder ?? "#GRACEWINDSOR1309\nOriginal order value: £50.92\nPartial refund (55%): £28.01"} className={inputCls} />
          <button type="button" disabled={!paste.trim()} onClick={fillFromMessage} className="rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50">Preencher a partir da mensagem</button>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Data" required><input type="date" value={values.date} onChange={(e) => set("date", e.target.value)} className={inputCls} /></Field>
        {!config.amountFrom && (
          <Field label={`${config.amountLabel ?? "Valor"} (€)`} required><input inputMode="decimal" value={values.amount} onChange={(e) => set("amount", e.target.value)} placeholder="0,00" className={inputCls} /></Field>
        )}
        {!config.simpleForm && (
          <Field label="Estado">
            <select value={values.status} onChange={async (e) => { const v = e.target.value; if (await confirmStatus(config, formApproved, v)) set("status", v); }} className={inputCls}>
              <StatusOptions config={config} approved={formApproved} current={initial?.status ?? ""} dark={false} />
            </select>
          </Field>
        )}
      </div>
      {groups.map((g) => (
        <fieldset key={g.name} className="space-y-3 border-t border-border pt-4">
          {g.name && <legend className="pr-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{g.name}</legend>}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {g.fields.map((f) => (
          <Field key={f.key} label={f.type === "money" && config.currencyField ? `${f.label} (${sym})` : f.label} required={f.required} wide={f.type === "textarea" || f.type === "checklist" || f.type === "offers"}>
            {f.type === "offers" ? (
              <OffersInput value={values[f.key]} onChange={(v) => set(f.key, v)} today={today} orderValue={parseNumber(values.orderValue ?? "")} cur={curOf(config, values)} />
            ) : f.type === "checklist" ? (
              <div className="flex flex-wrap gap-2">
                {f.options?.map((o) => {
                  const on = checkedOf(values[f.key]).includes(o);
                  return (
                    <button
                      key={o}
                      type="button"
                      onClick={() => {
                        const cur = checkedOf(values[f.key]);
                        const next = f.options!.filter((x) => (x === o ? !on : cur.includes(x)));
                        set(f.key, next.join(CHECK_SEP));
                      }}
                      className={cn("rounded-full border px-3 py-1 text-xs", on ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300" : "border-border text-muted-foreground hover:bg-muted")}
                    >
                      {on ? "✓ " : ""}{o}
                    </button>
                  );
                })}
                {config.kind === "chargebacks" && values.reason && (() => {
                  const { missing } = missingEvidence(values);
                  return (
                    <p className={cn("w-full text-xs", missing.length ? "text-amber-300" : "text-emerald-400")}>
                      {missing.length ? `Para "${values.reason}" faltam: ${missing.join(", ")}.` : `Todas as provas para "${values.reason}" estão reunidas.`}
                    </p>
                  );
                })()}
              </div>
            ) : f.type === "select" ? (
              <select value={values[f.key]} onChange={(e) => set(f.key, e.target.value)} className={inputCls}>
                <option value="">Escolher…</option>
                {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : f.type === "textarea" ? (
              <textarea rows={2} value={values[f.key]} onChange={(e) => set(f.key, e.target.value)} placeholder={f.placeholder} className={inputCls} />
            ) : (
              <input
                type={f.type === "date" ? "date" : f.type === "url" ? "url" : f.type === "email" ? "email" : "text"}
                inputMode={isNum(f.type) ? "decimal" : undefined}
                value={values[f.key]}
                onChange={(e) => set(f.key, e.target.value)}
                placeholder={f.placeholder}
                className={inputCls}
              />
            )}
          </Field>
        ))}
          </div>
        </fieldset>
      ))}
      {goesToApproval && pctNow !== initial?.refundPct && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
          Reembolso de {fmtPercent(pctNow!)}: ao guardar, o caso vai para as Aprovações à espera de autorização.
        </p>
      )}
      <div className="flex items-center gap-2">
        <button disabled={!valid} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Guardar</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
        {!valid && <span className="text-xs text-muted-foreground">Preenche {config.amountFrom ? "data" : `data, ${(config.amountLabel ?? "valor").toLowerCase()}`}{missing.length ? ` e ${missing.map((m) => m.label.toLowerCase()).join(", ")}` : ""}.</span>}
      </div>
    </form>
  );
}

function Field({ label, required, wide, children }: { label: string; required?: boolean; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={cn("flex flex-col gap-1 text-sm", wide && "sm:col-span-2 lg:col-span-4")}>
      <span className="text-muted-foreground">{label}{required && " *"}</span>
      {children}
    </label>
  );
}

function groupFields(config: CaseConfig) {
  const groups: { name: string; fields: CaseConfig["fields"] }[] = [];
  for (const f of config.fields) {
    if (f.hidden) continue;
    const name = f.group ?? "";
    const g = groups.find((x) => x.name === name);
    if (g) g.fields.push(f);
    else groups.push({ name, fields: [f] });
  }
  return groups;
}

const stamp = (iso: string) =>
  new Date(iso).toLocaleString("pt-PT", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Lisbon" });

/** Todos os campos de um caso, agrupados (ficha do caso e Aprovações). */
export function CaseFields({ config, record, className, wide }: { config: CaseConfig; record: CaseRecord; className?: string; wide?: boolean }) {
  const cur = curOf(config, record);
  const show = (f: CaseConfig["fields"][number]) => {
    const v = record[f.key];
    if (v === null || v === undefined || v === "") return <span className="text-muted-foreground/50">—</span>;
    if (f.type === "money") return fmtCur(Number(v), cur);
    if (f.type === "percent") {
      const base = Number(record.orderValue);
      return <>{fmtPercent(Number(v))}{base > 0 && <span className="text-muted-foreground"> · {fmtCur((base * Number(v)) / 100, cur)} da encomenda</span>}</>;
    }
    if (f.type === "date") return dayShort(String(v));
    if (f.type === "offers") return <OffersView offers={offersOf(v)} orderValue={typeof record.orderValue === "number" ? record.orderValue : null} cur={cur} />;
    if (f.key === "trackingNumber")
      return <a href={`https://t.17track.net/en#nums=${encodeURIComponent(String(v))}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">{String(v)} <ExternalLink className="size-3" /></a>;
    if (f.type === "checklist") {
      const on = checkedOf(v);
      return (
        <span className="flex flex-wrap gap-1.5">
          {f.options?.map((o) => (
            <span key={o} className={cn("rounded-full px-2 py-0.5 text-xs", on.includes(o) ? "bg-emerald-500/15 text-emerald-300" : "bg-muted text-muted-foreground line-through decoration-muted-foreground/40")}>{o}</span>
          ))}
        </span>
      );
    }
    if (f.type === "url") return <a href={String(v)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">Abrir <ExternalLink className="size-3" /></a>;
    if (f.type === "email") return <a href={`mailto:${v}`} className="text-primary hover:underline">{String(v)}</a>;
    return <span className="whitespace-pre-wrap break-words">{String(v)}</span>;
  };
  const insights = config.kind === "chargebacks" ? chargebackInsights(record, todayInLisbon(), (n) => fmtCur(n, cur)) : [];
  return (
    <div className={className}>
      {insights.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Análise do caso</p>
          <ul className="space-y-1.5 text-sm">
            {insights.map((i) => (
              <li key={i.text} className={cn("rounded-lg px-3 py-2", toneClass[i.tone])}>{i.text}</li>
            ))}
          </ul>
        </div>
      )}
      {groupFields(config).map((g) => (
        <div key={g.name}>
          {g.name && <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{g.name}</p>}
          <dl className={cn("grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2", wide && "lg:grid-cols-4")}>
            {g.fields.map((f) => (
              <div key={f.key} className={cn("min-w-0", (f.type === "textarea" || f.type === "checklist" || f.type === "offers") && "sm:col-span-2", (f.type === "textarea" || f.type === "checklist" || f.type === "offers") && wide && "lg:col-span-4")}>
                <dt className="text-muted-foreground">{f.label}</dt>
                <dd className="mt-0.5">{show(f)}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

const isDecision = (e: CaseLogEntry) => e.kind === "status" && /^(Reembolso (aprovado|recusado)|Reabertura (aprovada|recusada))/.test(e.text);
/** Última decisão do dono em cada caso que ainda não foi aberta pela equipa. */
export function unseenDecisions(records: CaseRecord[], log: CaseLog) {
  return records
    .flatMap((r) => {
      const d = (log[r.id] ?? []).filter(isDecision).sort((a, b) => b.at.localeCompare(a.at))[0];
      if (!d || (typeof r.decisionSeenAt === "string" && r.decisionSeenAt >= d.at)) return [];
      return [{ r, d, notes: (log[r.id] ?? []).filter((e) => e.kind === "note" && e.at === d.at).map((e) => e.text) }];
    })
    .sort((a, b) => b.d.at.localeCompare(a.d.at));
}

/** Decisões do dono (aprovar/recusar reembolso ou reabertura) com as notas que deixou, mais recentes primeiro. */
function Decisions({ config, records, log, query, onOpen }: { config: CaseConfig; records: CaseRecord[]; log: CaseLog; query: string; onOpen: (id: string, seenAt: string) => void }) {
  const items = unseenDecisions(records, log).filter(({ r }) => matchesSearch(r, query));
  if (items.length === 0) return <p className="px-4 py-12 text-center text-sm text-muted-foreground">Não há respostas novas das aprovações.</p>;
  return (
    <ul className="divide-y divide-border">
      {items.map(({ r, d, notes }) => {
        const ok = /aprovad/.test(d.text);
        return (
          <li key={`${r.id}-${d.at}`}>
            <button onClick={() => onOpen(r.id, d.at)} className="flex w-full flex-wrap items-start gap-x-4 gap-y-1 px-4 py-3 text-left text-sm hover:bg-muted/40">
              <span className={cn("rounded-md px-2 py-1 text-xs font-medium", toneClass[ok ? "good" : "bad"])}>{d.text.split(":")[0]}</span>
              <span className="min-w-0 flex-1">
                <span className="font-medium">{String(r.order ?? "")}</span>
                {r.customer ? <span className="text-muted-foreground"> · {String(r.customer)}</span> : null}
                {typeof r.refundPct === "number" ? <span className="text-muted-foreground"> · {fmtPercent(r.refundPct)} · {fmtCur((r.amount * r.refundPct) / 100, curOf(config, r))}</span> : null}
                {notes.map((n, i) => (
                  <span key={i} className="mt-1 block rounded-md bg-muted/60 px-2 py-1 text-foreground">“{n}”</span>
                ))}
              </span>
              <span className="whitespace-nowrap text-xs text-muted-foreground">{stamp(d.at)}{d.by ? ` · ${d.by}` : ""}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function CaseDetail({ config, record, entries, statusOf, onStatus, onNote, onEdit, onDelete, onReopen, docs }: {
  config: CaseConfig;
  record: CaseRecord;
  entries: CaseLogEntry[];
  statusOf: (key: string) => CaseConfig["statuses"][number];
  onStatus: (next: string) => void;
  onNote: (text: string) => void;
  onEdit: () => void;
  onDelete: () => void;
  onReopen: () => void;
  docs?: React.ReactNode;
}) {
  const [note, setNote] = useState("");
  const noHistory = config.kind === "chargebacks";
  const st = statusOf(record.status);
  const cur = curOf(config, record);
  const sorted = [...entries].sort((a, b) => b.at.localeCompare(a.at));
  // Só as notas que o dono deixou ao decidir nas Aprovações (mais recentes primeiro).
  const approvalMessages = sorted
    .filter(isDecision)
    .flatMap((d) => entries.filter((e) => e.kind === "note" && e.at === d.at).map((e) => ({ d, note: e.text })));

  return (
    <section className="rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-5">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{config.item} · {dayShort(record.date)}</p>
          <h3 className="mt-0.5 text-lg font-semibold">{String(record.order ?? "")} {record.customer ? <span className="font-normal text-muted-foreground">· {String(record.customer)}</span> : null}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {config.amountLabel ?? "Valor"}: <span className="font-medium text-foreground">{fmtCur(record.amount, cur)}</span>
            {record.createdBy ? <> · registado por <span className="text-foreground">{String(record.createdBy)}</span></> : null}
          </p>
          {config.kind === "chargebacks" && (() => {
            const step = nextStep(record, todayInLisbon());
            return step ? (
              <p className={cn("mt-3 rounded-lg px-3 py-2 text-sm", toneClass[step.tone])}><span className="font-semibold">Próximo passo:</span> {step.text}</p>
            ) : null;
          })()}
        </div>
        <div className="flex items-center gap-2">
          {outcomeOf(config, record) && (
            <span className={cn("rounded-md px-2 py-1.5 text-sm font-medium", toneClass[outcomeOf(config, record) === "Ganha" ? "good" : "bad"])}>{outcomeOf(config, record)}</span>
          )}
          {config.approval && <ApprovalBadge config={config} record={record} size="sm" />}
          {isLocked(config, record) ? (
            <>
              <span className={cn("inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium", toneClass[st.tone])}><Lock className="size-3.5" /> {st.label}</span>
              {reopenPending(record) ? (
                <span className={cn("rounded-md px-2 py-1.5 text-sm font-medium", toneClass.warning)}>Reabertura à espera de aprovação</span>
              ) : (
                <button onClick={onReopen} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted"><RotateCcw className="size-4" /> Pedir reabertura</button>
              )}
            </>
          ) : (
            <>
              <select value={record.status} onChange={(e) => onStatus(e.target.value)} className={cn("rounded-md border-0 px-2 py-1.5 text-sm font-medium outline-none", toneClass[st.tone])}>
                <StatusOptions config={config} approved={approvalOf(config, record) === "approved"} current={record.status} />
              </select>
              <button onClick={onEdit} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted"><Pencil className="size-4" /> Editar</button>
              <button aria-label="Apagar" onClick={onDelete} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-red-400"><Trash2 className="size-4" /></button>
            </>
          )}
        </div>
      </div>
      {/* Nos chargebacks não há painel de histórico: a página fica só com documentos e dados do caso. */}
      <div className={cn("grid grid-cols-1 gap-6 p-5", !noHistory && "lg:grid-cols-[1fr_340px]")}>
        <div className="min-w-0 space-y-6">
          {docs}
          <CaseFields config={config} record={record} className="min-w-0 space-y-5" />
        </div>
        {!noHistory && <div className="min-w-0 lg:border-l lg:border-border lg:pl-6">
          {config.approval ? (
            <>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Instruções</p>
              <ol className="space-y-3 text-sm">
                {approvalMessages.length === 0 && <li className="text-muted-foreground">Sem instruções de momento.</li>}
                {approvalMessages.map(({ d, note }, i) => (
                  <li key={i} className="border-l-2 border-border pl-3">
                    <p className="text-foreground">{note}</p>
                    <p className="text-xs text-muted-foreground/70">{d.text.split(":")[0]} · {stamp(d.at)}{d.by ? ` · ${d.by}` : ""}</p>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Histórico</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!note.trim()) return;
              onNote(note.trim());
              setNote("");
            }}
            className="flex gap-2"
          >
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Adicionar nota (ex.: cliente respondeu)" className={inputCls} />
            <button disabled={!note.trim()} aria-label="Adicionar nota" className="shrink-0 rounded-lg bg-primary px-3 text-primary-foreground disabled:opacity-50"><MessageSquarePlus className="size-4" /></button>
          </form>
          <ol className="mt-4 space-y-3 text-sm">
            {sorted.length === 0 && <li className="text-muted-foreground">Sem entradas ainda.</li>}
            {sorted.map((e, i) => (
              <li key={i} className="border-l-2 border-border pl-3">
                <p className={cn(e.kind === "note" ? "text-foreground" : "text-muted-foreground")}>{e.text}</p>
                <p className="text-xs text-muted-foreground/70">{stamp(e.at)}{e.by ? ` · ${e.by}` : ""}</p>
              </li>
            ))}
          </ol>
            </>
          )}
        </div>}
      </div>
    </section>
  );
}

export const CASE_BASE: Record<CaseConfig["kind"], string> = { refunds: "/refunds", chargebacks: "/chargebacks", disputes: "/disputes" };
/** Página de um caso: /disputes/caso#<id> (os casos só existem no browser, por isso o id vai no #). */
/** Lista de casos da loja ativa (com cartões por loja, a lista fica em #loja). */
export const listHref = (config: CaseConfig) => `${CASE_BASE[config.kind]}${config.storeOverview ? "#loja" : ""}`;
export const caseHref = (config: CaseConfig) => `${CASE_BASE[config.kind]}/caso`;

/** Muda o # sem recarregar e avisa quem está a ouvir. */
export function goHash(hash: string) {
  window.history.pushState(null, "", hash ? `#${hash}` : window.location.pathname);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export const subscribeHash = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  // Os links do menu mudam o URL sem "hashchange": verifica também de vez em quando.
  const timer = window.setInterval(cb, 300);
  return () => {
    window.removeEventListener("hashchange", cb);
    window.clearInterval(timer);
  };
};

export function CasePage({ kind }: { kind: CaseConfig["kind"] }) {
  const mounted = useMounted();
  const id = useSyncExternalStore(subscribeHash, () => decodeURIComponent(window.location.hash.slice(1)), () => "");
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return <CaseInner key={id} config={caseConfigs[kind]} id={id} />;
}

function CaseInner({ config, id }: { config: CaseConfig; id: string }) {
  const router = useRouter();
  const [today] = useState(todayInLisbon);
  const [records, setRecords] = useStore<CaseRecord[]>(config.storageKey, empty);
  useMigrate(config, records);
  const [log, setLog] = useStore<CaseLog>(logKey(config), emptyLog);
  const [editing, setEditing] = useState(false);
  const username = useAuthorName();
  const record = records.find((r) => r.id === id);
  const statusOf = (key: string) => config.statuses.find((s) => s.key === key) ?? config.statuses[0];
  const addLog = (kind: CaseLogEntry["kind"], text: string) =>
    setLog((prev) => ({ ...prev, [id]: [...(prev[id] ?? []), { at: new Date().toISOString(), by: username, text, kind }] }));

  const back = (
    <Link href={listHref(config)} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-4" /> {config.title}
    </Link>
  );

  if (!record) {
    return (
      <div className="space-y-4">
        {back}
        <div className="rounded-xl border border-border bg-card p-10 text-center text-muted-foreground">Este {config.item} não existe ou foi apagado.</div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {back}
      {editing && !isLocked(config, record) ? (
        <CaseForm
          config={config}
          initial={record}
          today={today}
          onCancel={() => setEditing(false)}
          onSave={(rec) => {
            rec.createdBy = record.createdBy ?? null;
            const sent = applyThreshold(config, rec, record);
            setRecords((prev) => prev.map((p) => (p.id === rec.id ? rec : p)));
            if (record.status !== rec.status) addLog("status", `Estado: ${statusOf(record.status).label} → ${statusOf(rec.status).label}${outcomeNote(config, rec)}`);
            else addLog("edited", "Dados atualizados");
            if (sent) addLog("status", sent);
            setEditing(false);
          }}
        />
      ) : (
        <CaseDetail
          config={config}
          record={record}
          entries={log[id] ?? []}
          statusOf={statusOf}
          onStatus={async (next) => {
            if (next === record.status || !(await confirmStatus(config, approvalOf(config, record) === "approved", next))) return;
            setRecords((prev) => prev.map((p) => (p.id === id ? { ...p, status: next } : p)));
            addLog("status", `Estado: ${statusOf(record.status).label} → ${statusOf(next).label}${outcomeNote(config, { ...record, status: next })}`);
          }}
          onNote={(text) => addLog("note", text)}
          docs={config.kind === "chargebacks" ? (
            <CaseDocuments
              config={config}
              record={record}
              username={username}
              readOnly={isLocked(config, record)}
              onSave={(documents, text) => {
                setRecords((prev) => prev.map((p) => (p.id === id ? { ...p, documents } : p)));
                addLog("edited", text);
              }}
              onFill={(text) => {
                const found = parseMessage(text, config);
                setRecords((prev) => prev.map((p) => {
                  if (p.id !== id) return p;
                  const next: CaseRecord = { ...p };
                  for (const f of config.fields) {
                    const v = found[f.key];
                    if (!v || (next[f.key] !== null && next[f.key] !== undefined && next[f.key] !== "")) continue;
                    next[f.key] = isNum(f.type) ? parseNumber(v) : v;
                  }
                  return next;
                }));
              }}
            />
          ) : undefined}
          onEdit={() => setEditing(true)}
          onReopen={async () => {
            const reason = await askText({
              title: "Pedir reabertura",
              body: `Este ${config.item} está concluído. Explica porque precisa de ser reaberto: o pedido vai para as Aprovações.`,
              placeholder: "Motivo da reabertura (ex.: cliente voltou a reclamar)",
              confirmLabel: "Enviar pedido",
            });
            if (!reason) return;
            setRecords((prev) => prev.map((p) => (p.id === id ? { ...p, reopenStatus: "pending", reopenReason: reason, reopenBy: username, reopenAt: new Date().toISOString() } : p)));
            addLog("status", `Pedido de reabertura: ${reason}`);
          }}
          onDelete={async () => {
            if (!(await askConfirm({ tone: "danger", title: `Apagar este ${config.item}?`, body: "O caso e o histórico dele vão ser apagados e não dá para desfazer." }))) return;
            setRecords((prev) => prev.filter((p) => p.id !== id));
            setLog((prev) => {
              const next = { ...prev };
              delete next[id];
              return next;
            });
            router.push(listHref(config));
          }}
        />
      )}
    </div>
  );
}

/** Lê uma mensagem como as do WhatsApp (#ENCOMENDA, £valor, 55%…) e devolve os campos reconhecidos. */
export function parseMessage(text: string, config: CaseConfig): Record<string, string> {
  const out: Record<string, string> = {};
  const has = (key: string) => config.fields.some((f) => f.key === key);
  const option = (key: string, wanted: string[]) => {
    const f = config.fields.find((x) => x.key === key);
    return f?.options?.find((o) => wanted.includes(o));
  };
  const num = (raw: string) => {
    const n = parseNumber(raw);
    return n === null ? "" : String(n).replace(".", ",");
  };

  const order = text.match(/#\s*([A-Za-z0-9-]+)/);
  if (order) out.order = `#${order[1].toUpperCase()}`;

  if (has("currency")) {
    if (text.includes("£")) out.currency = "GBP";
    else if (text.includes("€")) out.currency = "EUR";
    else if (text.includes("$")) out.currency = "USD";
  }

  const amount = "[£€$]?\\s*(\\d+(?:[.,]\\d{1,2})?)";
  const total = text.match(new RegExp(`(?:order value|valor total(?: da compra)?|valor da encomenda|total)[^\\d\\n]*${amount}`, "i"));
  const firstMoney = text.match(/[£€$]\s*(\d+(?:[.,]\d{1,2})?)/);
  if (total) out.orderValue = num(total[1]);
  else if (firstMoney) out.orderValue = num(firstMoney[1]);

  const pcts = [...text.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s*%/g)];
  if (pcts.length) out.refundPct = num(pcts[pcts.length - 1][1]);

  const lower = text.toLowerCase();
  if (has("threat") && /amea|bank|banco|chargeback|disputa no paypal/.test(lower)) out.threat = "Sim";

  const reason =
    /entrega|delivery|atraso|late|tempo/.test(lower) ? ["Atraso na entrega"] :
    /qualidade|quality|defeit|danific|partid|broken|damaged/.test(lower) ? ["Defeito / danificado"] :
    /não recebi|nao recebi|not received|never arrived|não chegou/.test(lower) ? ["Item não recebido", "Não recebido"] :
    /tamanho|size/.test(lower) ? ["Tamanho errado"] :
    /descri/.test(lower) ? ["Não corresponde à descrição"] : [];
  const r = option("reason", reason);
  if (r) out.reason = r;

  const partial = pcts.length > 0 && Number(out.refundPct?.replace(",", ".")) < 100;
  const refundAsked = /refund|reembols/.test(lower);
  const res = option("resolution", partial ? ["Reembolso parcial"] : refundAsked ? ["Reembolso total"] : []);
  if (res) out.resolution = res;
  const typ = option("type", partial ? ["Parcial"] : refundAsked ? ["Total"] : []);
  if (typ) out.type = typ;
  if (refundAsked && !partial && out.orderValue) out.refundPct = "100";

  if (config.kind === "chargebacks") {
    // O leitor dos chargebacks trata de tudo; do genérico só ficam os campos que existem nos chargebacks
    // (o "total" genérico apanhava o "Total debit" e as % das ofertas viravam "refundPct").
    const keep = Object.fromEntries(Object.entries(out).filter(([k]) => k !== "orderValue" && k !== "notes" && has(k)));
    return { ...keep, ...parseChargeback(text, config) };
  }
  if (has("notes")) out.notes = text.trim();
  return out;
}

const answerTone: Record<string, Tone> = { Aceitou: "good", Recusou: "bad", Contraproposta: "warning", "Sem resposta": "neutral" };

/** Lista das ofertas feitas ao cliente (data, %, valor, resposta). */
function OffersInput({ value, onChange, today, orderValue, cur }: { value: string; onChange: (v: string) => void; today: string; orderValue: number | null; cur: string }) {
  const list = offersOf(value);
  const update = (i: number, patch: Partial<Offer>) => onChange(offersToString(list.map((o, j) => (j === i ? { ...o, ...patch } : o))));
  const num = (raw: string) => (raw.trim() === "" ? null : parseNumber(raw));
  return (
    <div className="space-y-2">
      {list.length === 0 && <p className="text-xs text-muted-foreground">Sem ofertas registadas. Colar o histórico de emails preenche-as sozinho.</p>}
      {list.map((o, i) => {
        const v = offerValue(o, orderValue);
        return (
          <div key={i} className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[150px_90px_110px_160px_1fr_auto]">
            <input type="date" value={o.date} onChange={(e) => update(i, { date: e.target.value })} className={inputCls} />
            <input inputMode="decimal" value={o.pct ?? ""} onChange={(e) => update(i, { pct: num(e.target.value) })} placeholder="%" className={inputCls} />
            <input inputMode="decimal" value={o.amount ?? ""} onChange={(e) => update(i, { amount: num(e.target.value) })} placeholder={v != null ? fmtCur(v, cur) : "Valor"} className={inputCls} />
            <select value={o.answer} onChange={(e) => update(i, { answer: e.target.value })} className={inputCls}>
              {OFFER_ANSWERS.map((a) => <option key={a}>{a}</option>)}
            </select>
            <input value={o.note ?? ""} onChange={(e) => update(i, { note: e.target.value })} placeholder="Nota (ex.: cliente propôs £17,47)" className={inputCls} />
            <button type="button" onClick={() => onChange(offersToString(list.filter((_, j) => j !== i)))} className="rounded-lg p-2 text-muted-foreground hover:bg-muted" aria-label="Apagar oferta"><Trash2 className="size-4" /></button>
          </div>
        );
      })}
      <button type="button" onClick={() => onChange(offersToString([...list, { date: today, pct: null, amount: null, answer: "Sem resposta" }]))} className="flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted">
        <Plus className="size-4" /> Adicionar oferta
      </button>
    </div>
  );
}

function OffersView({ offers, orderValue, cur }: { offers: Offer[]; orderValue: number | null; cur: string }) {
  if (!offers.length) return <span className="text-muted-foreground/50">—</span>;
  return (
    <table className="mt-1 w-full max-w-xl text-sm">
      <tbody>
        {offers.map((o, i) => {
          const v = offerValue(o, orderValue);
          return (
            <tr key={i} className="border-b border-border last:border-0">
              <td className="py-1.5 pr-3 whitespace-nowrap">{o.date ? dayShort(o.date) : "—"}</td>
              <td className="py-1.5 pr-3 tabular-nums">{o.pct != null ? `${o.pct}%` : ""}{v != null ? `${o.pct != null ? " · " : ""}${fmtCur(v, cur)}` : ""}</td>
              <td className="py-1.5 pr-3"><span className={cn("rounded-md px-2 py-0.5 text-xs", toneClass[answerTone[o.answer] ?? "neutral"])}>{o.answer}</span></td>
              <td className="py-1.5 text-muted-foreground">{o.note}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}


/** Prazo na lista: data e quantos dias faltam (a vermelho se passou, a amarelo nos últimos 3 dias). */
function DueCell({ due, today }: { due: string; today: string }) {
  const left = Math.round((new Date(`${due}T12:00:00Z`).getTime() - new Date(`${today}T12:00:00Z`).getTime()) / 86400000);
  const label = left < 0 ? `passou há ${-left} d` : left === 0 ? "hoje" : `faltam ${left} d`;
  return (
    <span className="whitespace-nowrap">
      {dayShort(due)} <span className={cn("ml-1 rounded px-1.5 py-0.5 text-xs", left < 0 ? "bg-red-500/15 text-red-400" : left <= 3 ? "bg-amber-500/15 text-amber-300" : "bg-muted text-muted-foreground")}>{label}</span>
    </span>
  );
}
