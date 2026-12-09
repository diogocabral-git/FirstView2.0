"use client";

import { Fragment, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight, FileSpreadsheet, Share2, ShoppingBag, StickyNote } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  computeDay, cvrOf, daysInMonth, isoDate, defaultFeeSettings, feesFor, FEES_KEY, isIncomplete, isTracked, blankMonth, monthStorageKey, sumDays, averageDays,
  type Averages, type DayInput, type DayResult, type FeeSettings, type Totals,
} from "@/lib/profit-sheet";
import { ACTIVE_STORE_KEY, ALL_STORES, readStore, useActiveStoreName, useMounted, useStore, useStoreTick, writeStore } from "@/lib/store";
import { goHash, subscribeHash } from "@/components/cases/case-tracker";
import { ProfitStores } from "./profit-stores";
import { addDays, todayInLisbon } from "@/lib/dates";
import { FeesDialog } from "./fees-dialog";
import { ProfitImport } from "./profit-import";
import { ShopifyLink } from "./shopify-link";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { PeriodSelect, initialPeriod, periodDates, type Period } from "@/components/ui/range-picker";
import { getDays } from "@/lib/data";
import { decodeShare, encodeShare, type SharePayload } from "./share";
import { EditableCell, type Source } from "./editable-cell";
import { ProfitSummary } from "./summary";
import { fmtInt, fmtMoney, fmtPct, fmtX } from "./format";

// ---------- colunas ----------

type GroupKey = "revenue" | "costs" | "ads" | "fees" | "result" | "metrics";
type InputKey = "gross" | "discounts" | "reversals" | "orders" | "aov" | "sessions" | "atc" | "checkout" | "cvr" | "cogs" | "adsMeta" | "adsGoogle" | "txFee";
type Tone = "pos" | "mid" | "neg" | null;

type Column = {
  key: string;
  group: GroupKey;
  label: string;
  hint?: string;
  input?: { field: InputKey; source: Source; integer?: boolean; unit?: string };
  cell?: (d: DayInput, r: DayResult) => string;
  total?: (t: Totals) => string;
  avg?: (a: Averages) => string;
  tone?: (r: { profit: number; roas: number | null }, breakEven: number | null) => Tone;
};

const groups: { key: GroupKey; label: string; head: string; bar: string }[] = [
  { key: "revenue", label: "Receita", head: "bg-teal-950/70", bar: "bg-teal-400" },
  { key: "costs", label: "Custos", head: "bg-violet-950/60", bar: "bg-violet-400" },
  { key: "ads", label: "Anúncios", head: "bg-blue-950/70", bar: "bg-blue-400" },
  { key: "fees", label: "Taxas", head: "bg-slate-800/60", bar: "bg-slate-400" },
  { key: "result", label: "Resultado", head: "bg-sky-950/70", bar: "bg-sky-400" },
  { key: "metrics", label: "Métricas", head: "bg-zinc-800/60", bar: "bg-zinc-400" },
];

const profitTone = (r: { profit: number }): Tone => (r.profit >= 0 ? "pos" : "neg");
/** Lucro negativo é sempre vermelho. Senão, margem pela performance do ROAS: < 1,7 mau, 1,7–2,0 perto do break-even, > 2,0 bom. Sem anúncios, pelo sinal do lucro. */
const marginTone = (r: { profit: number; roas: number | null }): Tone =>
  r.profit < 0 || r.roas === null ? profitTone(r) : r.roas < 1.7 ? "neg" : r.roas <= 2 ? "mid" : "pos";

const columns: Column[] = [
  { key: "netRev", group: "revenue", label: "Receita líq.", hint: "Total vendido (receita bruta) − reembolsos; os descontos não se tiram", cell: (_, r) => fmtMoney(r.netRev), total: (t) => fmtMoney(t.netRev) },
  { key: "reversals", group: "revenue", label: "Reembolsos", input: { field: "reversals", source: "shopify" }, total: (t) => fmtMoney(t.reversals) },
  { key: "orders", group: "revenue", label: "Encomendas", input: { field: "orders", source: "shopify", integer: true }, total: (t) => fmtInt(t.orders) },
  { key: "aov", group: "revenue", label: "AOV", hint: "Valor médio por encomenda, lido da Shopify", input: { field: "aov", source: "shopify" }, total: (t) => fmtMoney(t.aov) },

  { key: "cogs", group: "costs", label: "COGS", input: { field: "cogs", source: "manual" }, total: (t) => fmtMoney(t.cogs) },
  { key: "cogPct", group: "costs", label: "COGS %", hint: "COGS / receita líquida", cell: (_, r) => fmtPct(r.cogPct), total: (t) => fmtPct(t.cogPct) },

  { key: "adsMeta", group: "ads", label: "Ads Meta", input: { field: "adsMeta", source: "meta" }, total: (t) => fmtMoney(t.adsMeta) },
  { key: "adsGoogle", group: "ads", label: "Ads Google", input: { field: "adsGoogle", source: "google" }, total: (t) => fmtMoney(t.adsGoogle) },
  { key: "cashback", group: "ads", label: "Cashback", hint: "Cashback do cartão sobre o gasto em anúncios", cell: (_, r) => fmtMoney(r.cashback), total: (t) => fmtMoney(t.cashback) },

  { key: "googleAgency", group: "fees", label: "Agência Google", hint: "% sobre o gasto Google", cell: (_, r) => fmtMoney(r.googleAgency), total: (t) => fmtMoney(t.googleAgency) },
  { key: "txFee", group: "fees", label: "Taxas transação", hint: "Receita bruta × % de taxas de transação (em Alterar taxas)", cell: (_, r) => fmtMoney(r.txFee), total: (t) => fmtMoney(t.txFee) },

  { key: "totalCost", group: "result", label: "Custo total", hint: "COGS + anúncios + agências + taxas − cashback", cell: (_, r) => fmtMoney(r.totalCost), total: (t) => fmtMoney(t.totalCost) },
  { key: "profit", group: "result", label: "Lucro", cell: (_, r) => fmtMoney(r.profit), total: (t) => fmtMoney(t.profit), tone: profitTone },
  { key: "margin", group: "result", label: "Margem", cell: (_, r) => fmtPct(r.margin), total: (t) => fmtPct(t.margin), tone: marginTone },
  { key: "roas", group: "result", label: "ROAS", hint: "Receita líquida ÷ gasto em anúncios", cell: (_, r) => fmtX(r.roas), total: (t) => fmtX(t.roas), tone: marginTone },

  { key: "sessions", group: "metrics", label: "Sessões", input: { field: "sessions", source: "manual", integer: true }, total: (t) => fmtInt(t.sessions) },
  { key: "atc", group: "metrics", label: "ATC", hint: "Add to cart rate", input: { field: "atc", source: "manual", unit: "%" }, avg: (a) => fmtPct(a.atc) },
  { key: "cvr", group: "metrics", label: "CVR", hint: "Encomendas ÷ sessões × 100", cell: (d) => fmtPct(cvrOf(d)), avg: (a) => fmtPct(a.cvr) },
];

const toneClass = (t: Tone) =>
  t === "pos" ? "bg-emerald-500/10 text-emerald-400" : t === "mid" ? "bg-amber-500/10 text-amber-400" : t === "neg" ? "bg-red-500/10 text-red-400" : "";

// ---------- utilitários ----------

const monthLabel = new Intl.DateTimeFormat("pt-PT", { month: "long", year: "numeric", timeZone: "UTC" });
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const dayLabel = { format: (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` };
const weekdayLabel = { format: (d: Date) => WEEKDAYS[d.getUTCDay()] };
const asDate = (iso: string) => new Date(`${iso}T12:00:00Z`);

const feesFallback = () => defaultFeeSettings;

/** Valores a zero aparecem a cinzento, para os números reais sobressaírem. */
const isZeroText = (s: string) => /^-?0(,0+)?\s?[€%×]?$/.test(s.replace(/\u00a0/g, " ").trim());
function Val({ text }: { text: string | undefined }) {
  if (!text) return null;
  return isZeroText(text) ? <span className="font-normal text-muted-foreground">{text}</span> : <>{text}</>;
}
const pctNum = (v: number) => v.toLocaleString("pt-PT", { maximumFractionDigits: 2 });

// ---------- importação por link (#importar=…) ----------

type ImportPayload = { y: number; m: number; days: (Partial<DayInput> & { date: string })[] };
let lastImport: { y: number; m: number } | null = null;

/** Lê um link "#importar=…", grava o mês no browser e limpa o URL. Devolve o mês importado. */
function consumeImport(): { y: number; m: number } | null {
  if (typeof window === "undefined") return lastImport;
  const h = window.location.hash;
  if (!h.startsWith("#importar=")) return lastImport;
  const p = decodeShare(h.slice("#importar=".length)) as unknown as ImportPayload | null;
  history.replaceState(null, "", window.location.pathname + window.location.search);
  if (!p || typeof p.y !== "number" || typeof p.m !== "number" || !Array.isArray(p.days)) return lastImport;
  const byDate = new Map(p.days.map((d) => [d.date, d]));
  writeStore(monthStorageKey(p.y, p.m), blankMonth(p.y, p.m).map((d) => ({ ...d, ...byDate.get(d.date) })));
  lastImport = { y: p.y, m: p.m };
  return lastImport;
}

// ---------- componente ----------

/** Só desenha no browser: a folha depende da data de hoje e dos valores guardados localmente. */
export function ProfitSheet({ shared }: { shared?: SharePayload }) {
  const mounted = useMounted();
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  // Primeiro escolhe-se a loja (o link partilhado abre logo a folha).
  if (!shared && hash !== "loja") return <ProfitStores />;
  return <ProfitSheetInner shared={shared} />;
}

type Filter = "all" | "incomplete" | "profit" | "loss";

function ProfitSheetInner({ shared }: { shared?: SharePayload }) {
  const [activeStore] = useStore<string>(ACTIVE_STORE_KEY, () => "main");
  const storeName = useActiveStoreName();
  const allStores = !shared && activeStore === ALL_STORES;
  const readOnly = !!shared || allStores;
  const [today] = useState(todayInLisbon);
  const [period, setPeriod] = useState<Period>(() => {
    const imp = shared ? null : consumeImport();
    if (!imp) return initialPeriod(today);
    return { range: "custom", custom: { from: isoDate(imp.y, imp.m, 1), to: isoDate(imp.y, imp.m, daysInMonth(imp.y, imp.m)) } };
  });
  const span = shared ? { from: isoDate(shared.y, shared.m, 1), to: isoDate(shared.y, shared.m, daysInMonth(shared.y, shared.m)) } : periodDates(period.range, today, period.custom);
  const ym = { y: Number(span.from.slice(0, 4)), m: Number(span.from.slice(5, 7)) - 1 };
  const tick = useStoreTick();
  // Dias do período, de um ou mais meses (cada mês fica guardado à parte).
  const storedDays = useMemo(() => {
    void tick;
    return getDays(span.from, span.to);
  }, [tick, span.from, span.to]);
  const [storedFees, setFeesState] = useStore<FeeSettings>(FEES_KEY, feesFallback);
  const days = shared ? shared.days : storedDays;
  const fees = shared ? shared.fees : storedFees;
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [collapsed, setCollapsed] = useState<Set<GroupKey>>(new Set());
  const [showFees, setShowFees] = useState(false);
  const [showImport, setShowImport] = useState(false);
  // Volta da autorização na Shopify (?shopify=…): abre logo o painel.
  const [shopifyResult] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("shopify")));
  const [showShopify, setShowShopify] = useState(!!shopifyResult);
  const [openNote, setOpenNote] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const totalDays = days.length;


  function updateDay(date: string, patch: Partial<DayInput>) {
    const y = Number(date.slice(0, 4));
    const m = Number(date.slice(5, 7)) - 1;
    const key = monthStorageKey(y, m);
    writeStore(key, readStore<DayInput[]>(key, () => blankMonth(y, m)).map((d) => (d.date === date ? { ...d, ...patch } : d)));
  }

  function setFees(patch: Partial<FeeSettings>) {
    setFeesState((prev) => ({ ...prev, ...patch }));
  }

  function share() {
    const url = `${location.origin}/partilha/profit-sheet#${encodeShare({ y: ym.y, m: ym.m, days, fees })}`;
    setShareUrl(url);
    navigator.clipboard?.writeText(url).catch(() => {});
  }

  const tracked = days.filter(isTracked);
  const currentFees = feesFor(fees, days.findLast((d) => isTracked(d))?.date ?? today);
  const totals = useMemo(() => sumDays(days, fees), [days, fees]);
  const monthAvg = useMemo(() => averageDays(days, fees), [days, fees]);
  // Comparação: o mesmo número de dias logo antes do período.
  const previous = useMemo(() => {
    void tick;
    const len = days.length || 1;
    const prev = getDays(addDays(span.from, -len), addDays(span.from, -1));
    return sumDays(prev.slice(0, Math.max(totals.days, 1)), fees);
  }, [tick, span.from, days.length, totals.days, fees]);

  const breakEven = useMemo(() => {
    if (!totals.adSpend) return null;
    const agency = (totals.metaAgency + totals.googleAgency) / totals.adSpend;
    const cashback = totals.cashback / totals.adSpend;
    const spend = (totals.netRev - totals.cogs - totals.txFee) / (1 + agency - cashback);
    return spend > 0 ? totals.netRev / spend : null;
  }, [totals]);

  const incomplete = tracked.filter((d) => isIncomplete(d, fees));
  const inLoss = tracked.filter((d) => computeDay(d, fees).profit < 0);
  const inProfit = tracked.filter((d) => computeDay(d, fees).profit > 0);
  const soldWithoutCost = tracked.filter((d) => d.cogs === null).reduce((s, d) => s + computeDay(d, fees).netRev, 0);

  const visibleDays = filter === "incomplete" ? incomplete : filter === "profit" ? inProfit : filter === "loss" ? inLoss : days;
  const visibleColumns = columns.filter((c) => !collapsed.has(c.group));

  // Uma linha por dia (sem resumos semanais).
  const rows: ({ kind: "day"; day: DayInput } | { kind: "week"; label: string; avg: Averages })[] = visibleDays.map((day) => ({ kind: "day", day }));

  function toggleGroup(g: GroupKey) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(g)) next.delete(g);
      else next.add(g);
      return next;
    });
  }

  function scrollTable(dir: 1 | -1) {
    scroller.current?.scrollBy({ left: dir * 480, behavior: "smooth" });
  }

  function goToday() {
    if (today < span.from || today > span.to) setPeriod(initialPeriod(today));
    setFilter("all");
    requestAnimationFrame(() =>
      document.getElementById(`day-${today}`)?.scrollIntoView({ behavior: "smooth", block: "center" }),
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {!shared && (
            <Link href="/profit-sheet" onClick={(e) => { e.preventDefault(); goHash(""); }} className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-4" /> Lojas
            </Link>
          )}
        <h1 className="text-2xl font-semibold">Profit Sheet{!shared && <span className="text-muted-foreground"> · {storeName}</span>}{readOnly && <span className="ml-2 text-base font-normal text-muted-foreground">· só leitura</span>}</h1>
        </div>
        {shared ? (
          <span className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium">{monthLabel.format(new Date(Date.UTC(ym.y, ym.m, 1))).replace(/^./, (c) => c.toUpperCase())}</span>
        ) : (
          <PeriodSelect value={period} today={today} allowFuture onChange={(p) => { setPeriod(p); setFilter("all"); }} />
        )}
      </div>

      <ProfitSummary current={totals} previous={previous} daysInMonth={totalDays} />

      {/* Barra de controlo */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <h2 className="text-lg font-semibold">Números diários</h2>
              <p className="text-sm text-muted-foreground">Preenche as células com €. O resto é calculado.</p>
            </div>
            {incomplete.length > 0 && (
              <button onClick={() => setFilter("incomplete")} className="rounded-md bg-amber-500/15 px-3 py-1.5 text-sm font-medium text-amber-400">
                ● {incomplete.length} em falta
              </button>
            )}
            {soldWithoutCost > 0 && (
              <span className="rounded-md bg-amber-500/15 px-3 py-1.5 text-sm font-medium text-amber-400">
                ● {fmtMoney(soldWithoutCost)} vendidos sem custo
              </span>
            )}
          </div>
          <div className="flex rounded-lg border border-border bg-card p-0.5 text-sm">
            {([
              ["all", "Todos os dias"],
              ["profit", `Dias de lucro (${inProfit.length})`],
              ["loss", `Em prejuízo (${inLoss.length})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setFilter(key)}
                className={cn("rounded-md px-3 py-1.5 text-muted-foreground", filter === key && "bg-muted font-medium text-foreground")}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="text-muted-foreground">Agência Meta: <b className="text-foreground">{pctNum(currentFees.metaAgencyPct)}%</b></span>
            <span className="text-muted-foreground">Agência Google: <b className="text-foreground">{pctNum(currentFees.googleAgencyPct)}%</b></span>
            <span className="text-muted-foreground">Taxas de transação: <b className="text-foreground">{pctNum(currentFees.txPct)}%</b></span>
            <span className="text-muted-foreground">
              Cashback cartão: <b className="text-emerald-400">+{pctNum(currentFees.cashbackPct)}%</b>{" "}
              {currentFees.cashbackOn === "both" ? "Meta + Google" : currentFees.cashbackOn === "meta" ? "só Meta" : "só Google"}
            </span>
            <span className="flex items-center gap-2 text-muted-foreground">
              Canais:
              <Toggle label="Meta" checked={fees.metaEnabled} disabled={readOnly} onChange={(v) => setFees({ metaEnabled: v })} />
              <Toggle label="Google" checked={fees.googleEnabled} disabled={readOnly} onChange={(v) => setFees({ googleEnabled: v })} />
            </span>
            {!readOnly && (
              <button onClick={() => setShowFees((v) => !v)} className="rounded-lg border border-border bg-card px-3 py-1.5 font-medium hover:bg-muted">
                Alterar taxas
              </button>
            )}
          </div>
          <div className="flex items-center gap-1">
            {!readOnly && isSupabaseConfigured && (
              <button onClick={() => setShowShopify((v) => !v)} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 font-medium hover:bg-muted">
                <ShoppingBag className="size-4" /> Shopify
              </button>
            )}
            {!readOnly && (
              <button onClick={() => setShowImport((v) => !v)} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 font-medium hover:bg-muted">
                <FileSpreadsheet className="size-4" /> Importar sheet
              </button>
            )}
            {!readOnly && (
              <button onClick={share} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 font-medium hover:bg-muted">
                <Share2 className="size-4" /> Partilhar
              </button>
            )}
            <button onClick={goToday} className="rounded-lg border border-border bg-card px-3 py-1.5 font-medium hover:bg-muted">Hoje</button>
            <button aria-label="Ver colunas à esquerda" onClick={() => scrollTable(-1)} className="rounded-lg p-2 text-primary hover:bg-muted"><ArrowLeft className="size-4" /></button>
            <button aria-label="Ver colunas à direita" onClick={() => scrollTable(1)} className="rounded-lg p-2 text-primary hover:bg-muted"><ArrowRight className="size-4" /></button>
          </div>
        </div>

        {showShopify && !readOnly && (
          <ShopifyLink
            storeId={activeStore}
            storeName={storeName}
            returned={shopifyResult}
            onClose={() => setShowShopify(false)}
            onSynced={() => setFilter("all")}
          />
        )}

        {showImport && !readOnly && (
          <ProfitImport
            onClose={() => setShowImport(false)}
            onImported={(from, to) => {
              setPeriod({ range: "custom", custom: { from, to } });
              setFilter("all");
            }}
          />
        )}

        {showFees && (
          <FeesDialog
            settings={fees}
            currentFrom={currentFees.from}
            current={currentFees}
            today={today}
            onApply={(next) => {
              setFeesState(next);
              setShowFees(false);
            }}
            onCancel={() => setShowFees(false)}
          />
        )}

        {shareUrl && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 text-sm">
            <span className="text-muted-foreground">Link copiado. Quem o abrir vê esta Profit Sheet só para leitura:</span>
            <input readOnly value={shareUrl} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2" />
            <button onClick={() => setShareUrl(null)} className="text-muted-foreground hover:text-foreground">Fechar</button>
          </div>
        )}
      </section>

      {/* Tabela */}
      <div ref={scroller} className="max-h-[70vh] overflow-auto rounded-xl border border-border bg-card">
        <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
          <thead className="sticky top-0 z-20">
            <tr>
              <th className="sticky left-0 z-30 bg-card" />
              {groups.map((g) => {
                const span = columns.filter((c) => c.group === g.key).length;
                const isCollapsed = collapsed.has(g.key);
                return (
                  <th key={g.key} colSpan={isCollapsed ? 1 : span} className={cn("relative px-4 py-2.5 text-left font-medium", g.head)}>
                    <button onClick={() => toggleGroup(g.key)} className="flex items-center gap-1.5" title={isCollapsed ? "Mostrar colunas" : "Esconder colunas"}>
                      {g.label}
                      {isCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                    </button>
                    <span className={cn("absolute inset-x-0 bottom-0 h-0.5", g.bar)} />
                  </th>
                );
              })}
              <th className="bg-card px-4 py-2.5 text-left font-medium">Nota</th>
            </tr>
            <tr>
              <th className="sticky left-0 z-30 border-b border-border bg-card px-4 py-2.5 text-left font-medium text-muted-foreground">Dia</th>
              {groups.map((g) =>
                collapsed.has(g.key) ? (
                  <th key={g.key} className={cn("border-b border-border", g.head)} />
                ) : (
                  visibleColumns
                    .filter((c) => c.group === g.key)
                    .map((c) => (
                      <th key={c.key} title={c.hint} className={cn("whitespace-nowrap border-b border-border px-4 py-2.5 text-right font-medium", g.head, c.hint && "underline decoration-dotted underline-offset-4")}>
                        {c.label}
                      </th>
                    ))
                ),
              )}
              <th className="border-b border-border bg-card" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={visibleColumns.length + groups.length + 2} className="px-4 py-10 text-center text-muted-foreground">
                  Nada a mostrar neste filtro.
                </td>
              </tr>
            )}
            {rows.map((row) => {
              if (row.kind === "week") {
                return (
                  <tr key={`wk-${row.label}`} className="bg-[#262d55] font-semibold [&>td]:border-y [&>td]:border-primary/50">
                    <td className="sticky left-0 z-10 whitespace-nowrap border-l-4 !border-l-primary bg-[#262d55] px-4 py-2.5 text-white">
                      {row.label}
                      <span className="ml-1.5 text-xs font-normal text-white/70">
                        {row.avg.days ? `(${row.avg.days} ${row.avg.days === 1 ? "dia" : "dias"})` : "(sem dados)"}
                      </span>
                    </td>
                    {groups.map((g) =>
                      collapsed.has(g.key) ? (
                        <td key={g.key} className="border-b border-border" />
                      ) : (
                        visibleColumns
                          .filter((c) => c.group === g.key)
                          .map((c) => (
                            <td key={c.key} className={cn("whitespace-nowrap border-b border-border px-4 py-2.5 text-right tabular-nums", row.avg.days > 0 && c.tone && toneClass(c.tone(row.avg, breakEven)))}>
                              {row.avg.days ? <Val text={c.avg?.(row.avg) ?? c.total?.(row.avg)} /> : "—"}
                            </td>
                          ))
                      ),
                    )}
                    <td className="border-b border-border" />
                  </tr>
                );
              }

              const d = row.day;
              const tracked = isTracked(d);
              const r = computeDay(d, fees);
              const isToday = d.date === today;
              return (
                <Fragment key={d.date}>
                  <tr id={`day-${d.date}`} className={cn("group hover:bg-muted/40", isToday && "bg-primary/5")}>
                    <td className={cn("sticky left-0 z-10 whitespace-nowrap border-b border-border bg-card px-4 py-1.5 group-hover:bg-muted", isToday && "text-primary")}>
                      <span className="font-medium">{dayLabel.format(asDate(d.date))}</span>{" "}
                      <span className="text-muted-foreground">{weekdayLabel.format(asDate(d.date))}</span>
                    </td>
                    {groups.map((g) =>
                      collapsed.has(g.key) ? (
                        <td key={g.key} className="border-b border-border" />
                      ) : (
                        visibleColumns
                          .filter((c) => c.group === g.key)
                          .map((c) => (
                            <td
                              key={c.key}
                              className={cn(
                                "whitespace-nowrap border-b border-border px-3 py-1.5 text-right tabular-nums",
                                tracked && c.tone && toneClass(c.tone(r, breakEven)),
                              )}
                            >
                              {c.input && readOnly ? (
                                tracked ? <Val text={c.input.unit === "%" ? fmtPct(d[c.input.field]) : c.input.integer ? fmtInt(d[c.input.field]) : fmtMoney(c.input.field === "txFee" ? r.txFee : c.input.field === "aov" ? r.aov : d[c.input.field])} /> : <span className="text-muted-foreground/40">—</span>
                              ) : c.input ? (
                                <EditableCell
                                  label={`${c.label} ${d.date}`}
                                  value={d[c.input.field] ?? null}
                                  fallback={!tracked ? undefined : c.input.field === "txFee" ? r.txFee : c.input.field === "discounts" || c.input.field === "reversals" ? 0 : undefined}
                                  flagMissing={tracked && c.input.field !== "gross" && c.input.field !== "orders" && c.input.field !== "aov" && c.input.field !== "sessions" && c.input.unit !== "%"}
                                  integer={c.input.integer}
                                  unit={c.input.unit}
                                  source={c.input.source}
                                  disabled={(c.input.field === "adsMeta" && !fees.metaEnabled) || (c.input.field === "adsGoogle" && !fees.googleEnabled)}
                                  onChange={(v) => updateDay(d.date, { [c.input!.field]: v })}
                                />
                              ) : tracked ? (
                                <Val text={c.cell?.(d, r)} />
                              ) : (
                                <span className="text-muted-foreground/40">—</span>
                              )}
                              {c.key === "cogs" && !!d.cogsMissing?.length && (
                                <a
                                  href={`/product-feed?${new URLSearchParams({ "sem-cogs": d.cogsMissing.join("|"), dia: d.date }).toString()}#loja`}
                                  className="mt-0.5 block text-[11px] font-normal leading-tight text-amber-400 hover:underline"
                                  title={`Sem custo no Product Feed:\n${d.cogsMissing.join("\n")}`}
                                >
                                  {d.cogsMissing.length === 1 ? "1 COGS de produto em falta" : `${d.cogsMissing.length} COGS de produtos em falta`}
                                </a>
                              )}
                            </td>
                          ))
                      ),
                    )}
                    <td className="border-b border-border px-4 py-1.5 text-center">
                      <button
                        aria-label="Nota"
                        title={d.note || undefined}
                        disabled={readOnly && !d.note}
                        onClick={() => setOpenNote(openNote === d.date ? null : d.date)}
                        className={cn("rounded p-1 hover:bg-muted", d.note ? "text-primary" : "text-muted-foreground")}
                      >
                        <StickyNote className="size-4" />
                      </button>
                    </td>
                  </tr>
                  {openNote === d.date && (
                    <tr>
                      <td colSpan={visibleColumns.length + groups.length + 2} className="border-b border-border bg-background px-4 py-3">
                        <textarea
                          autoFocus
                          readOnly={readOnly}
                          defaultValue={d.note}
                          placeholder="Nota para este dia…"
                          onBlur={(e) => !readOnly && updateDay(d.date, { note: e.target.value })}
                          className="sticky left-4 h-20 w-full max-w-xl rounded-lg border border-border bg-card p-2 text-sm outline-none focus:border-primary"
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {filter === "all" && tracked.length > 0 && (
              <tr className="bg-muted font-semibold">
                <td className="sticky left-0 z-10 bg-muted px-4 py-3">Total do mês</td>
                {groups.map((g) =>
                  collapsed.has(g.key) ? (
                    <td key={g.key} />
                  ) : (
                    visibleColumns
                      .filter((c) => c.group === g.key)
                      .map((c) => (
                        <td key={c.key} className={cn("whitespace-nowrap px-4 py-3 text-right tabular-nums", c.tone && toneClass(c.tone(totals, breakEven)))}>
                          <Val text={c.total?.(totals) ?? c.avg?.(monthAvg)} />
                        </td>
                      ))
                  ),
                )}
                <td />
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className={cn("text-xs text-muted-foreground", readOnly && "hidden")}>
        Dados de exemplo. As alterações ficam guardadas só neste browser até a base de dados estar ligada.
      </p>
    </div>
  );
}

function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      disabled={disabled}
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-1.5 text-foreground"
    >
      {label}
      <span className={cn("relative h-5 w-9 rounded-full transition-colors", checked ? "bg-primary" : "bg-muted")}>
        <span className={cn("absolute top-0.5 size-4 rounded-full bg-white transition-all", checked ? "left-4.5" : "left-0.5")} />
      </span>
    </button>
  );
}
