"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowRight, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { readStoreFor, setActiveStore, STORES_KEY, useStore, useStoreTick, type Store } from "@/lib/store";
import { FEED_SETTINGS_KEY, defaultFeedSettings, type FeedSettings } from "@/lib/product-feed";
import { approvalOf, caseConfigs, logKey, outcomeOf, type CaseConfig, type CaseLog, type CaseRecord } from "@/lib/cases";
import { goHash, fmtCur, fmtPercent, curOf, unseenDecisions } from "@/components/cases/case-tracker";
import { concludedRows, type Row } from "@/components/cases/refunds-report";
import { todayInLisbon } from "@/lib/dates";

const defaultStores = (): Store[] => [{ id: "main", name: "A minha loja" }];
const noCases = (): CaseRecord[] => [];
const noLog = (): CaseLog => ({});
const feedDefaults = () => defaultFeedSettings;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/** Site da loja: o link do Product Feed ou, sem ele, o das definições do feed. */
const storeDomain = (id: string, fallback?: string) =>
  domainOf(readStoreFor<{ url?: string }>("fv.v2.feed.site", id, () => ({})).url || fallback || "");
export const domainOf = (url: string) => url.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");

type Summary = {
  store: Store;
  domain: string;
  total: number;
  open: number;
  pending: number;
  approved: number;
  won: number;
  lost: number;
  openValue: number;
  cur: string;
};

function summarize(config: CaseConfig, store: Store): Summary {
  const records = readStoreFor<CaseRecord[]>(config.storageKey, store.id, noCases);
  const log = readStoreFor<CaseLog>(logKey(config), store.id, noLog);
  const isOpen = (r: CaseRecord) => !!config.statuses.find((s) => s.key === r.status)?.open;
  const open = records.filter((r) => isOpen(r) && approvalOf(config, r) !== "pending");
  const counts = new Map<string, number>();
  for (const r of records) counts.set(curOf(config, r), (counts.get(curOf(config, r)) ?? 0) + 1);
  const feed = readStoreFor<FeedSettings>(FEED_SETTINGS_KEY, store.id, feedDefaults);
  return {
    store,
    domain: storeDomain(store.id, feed.storeUrl),
    total: records.length,
    open: open.length,
    pending: records.filter((r) => approvalOf(config, r) === "pending").length,
    approved: unseenDecisions(records, log).length,
    won: records.filter((r) => outcomeOf(config, r) === "Ganha").length,
    lost: records.filter((r) => outcomeOf(config, r) === "Perdida").length,
    openValue: records.filter(isOpen).reduce((a, r) => a + r.amount, 0),
    cur: [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "GBP",
  };
}

export type CardData = {
  store: Store;
  domain: string;
  badge?: string;
  bigLabel: string;
  big: string;
  sub: string;
  cells: { label: string; value: string; tone?: keyof typeof TONE }[];
};

export function useStores() {
  const tick = useStoreTick();
  const [stores] = useStore<Store[]>(STORES_KEY, defaultStores);
  return { tick, stores: stores.length ? stores : defaultStores() };
}

/** Grelha de cartões, um por loja. Ao escolher, a loja fica ativa e abre a lista (#loja). */
export function StoreCards({ title, subtitle, cta, cards, action }: { title: string; subtitle: string; cta: string; cards: CardData[]; action?: React.ReactNode }) {
  const open = (id: string) => {
    setActiveStore(id);
    goHash("loja");
  };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-muted-foreground">{subtitle}</p>
        </div>
        {action}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {cards.map((c) => (
          <button
            key={c.store.id}
            onClick={() => open(c.store.id)}
            className="group overflow-hidden rounded-xl border border-border bg-card text-left transition-colors hover:border-primary/60"
          >
            <div className="flex items-start justify-between gap-3 p-5">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-md bg-muted text-sm font-semibold text-muted-foreground">{initials(c.store.name)}</div>
                <div>
                  <div className="font-semibold">{c.store.name}</div>
                  <div className="text-sm text-muted-foreground">{c.domain || storeDomain(c.store.id) || "sem site definido"}</div>
                </div>
              </div>
              {c.badge && (
                <span className="flex items-center gap-1.5 rounded-md bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-400">
                  <span className="size-1.5 rounded-full bg-amber-400" /> {c.badge}
                </span>
              )}
            </div>
            <div className="px-5 pb-4">
              <div className="text-sm text-muted-foreground">{c.bigLabel}</div>
              <div className="text-3xl font-semibold tabular-nums">{c.big}</div>
              <div className="text-sm text-muted-foreground">{c.sub}</div>
            </div>
            <div className="grid grid-cols-5 border-t border-border">
              {c.cells.map((cell) => <Cell key={cell.label} {...cell} />)}
            </div>
            <div className="flex items-center justify-end gap-1 border-t border-border bg-muted/30 px-5 py-3 text-sm font-medium text-primary">
              {cta} <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Primeiro ecrã das disputas: um cartão por loja com os números de cada separador. */
export function StoreOverview({ config }: { config: CaseConfig }) {
  const { tick, stores } = useStores();
  const cards = useMemo<CardData[]>(() => {
    void tick;
    return stores.map((store) => {
      const s = summarize(config, store);
      const n = (v: number) => String(v);
      return {
        store,
        domain: s.domain,
        badge: s.pending ? `${s.pending} à espera de aprovação` : undefined,
        bigLabel: "Valor em disputas abertas",
        big: fmtCur(s.openValue, s.cur),
        sub: `${s.total} disputa${s.total === 1 ? "" : "s"} no total`,
        cells: [
          { label: "Em aberto", value: n(s.open) },
          { label: "À espera de aprovação", value: n(s.pending), tone: s.pending ? "warning" : undefined },
          { label: "Aprovadas", value: n(s.approved), tone: s.approved ? "primary" : undefined },
          { label: "Ganhas", value: n(s.won), tone: s.won ? "success" : undefined },
          { label: "Perdidas", value: n(s.lost), tone: s.lost ? "destructive" : undefined },
        ],
      };
    });
  }, [tick, stores, config]);
  return <StoreCards title={config.title} subtitle="Escolha uma loja para ver e registar as disputas." cta="Abrir disputas"
      cards={cards}
      action={
        <Link href="/disputes/horas" className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium hover:border-primary/60">
          <Clock className="size-4" /> Horas de trabalho
        </Link>
      }
    />;
}

/** Primeiro ecrã dos reembolsos: um cartão por loja com o resumo das disputas concluídas. */
export function RefundsStores() {
  const { tick, stores } = useStores();
  const config = caseConfigs.disputes;
  const month = todayInLisbon().slice(0, 7);
  const cards = useMemo<CardData[]>(() => {
    void tick;
    return stores.map((store) => {
      const records = readStoreFor<CaseRecord[]>(config.storageKey, store.id, noCases);
      const rows = concludedRows(records, readStoreFor<CaseLog>(logKey(config), store.id, noLog));
      const counts = new Map<string, number>();
      for (const x of rows) counts.set(curOf(config, x.r), (counts.get(curOf(config, x.r)) ?? 0) + 1);
      const cur = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "GBP";
      const sum = (list: Row[], f: (x: Row) => number) => list.reduce((a, x) => a + f(x), 0);
      const thisMonth = rows.filter((x) => x.concludedAt.startsWith(month));
      const won = rows.filter((x) => x.outcome === "Ganha").length;
      const avg = rows.length ? sum(rows, (x) => x.pct) / rows.length : 0;
      const feed = readStoreFor<FeedSettings>(FEED_SETTINGS_KEY, store.id, feedDefaults);
      return {
        store,
        domain: storeDomain(store.id, feed.storeUrl),
        bigLabel: "Total reembolsado",
        big: fmtCur(sum(rows, (x) => x.refunded), cur),
        sub: `${fmtCur(sum(thisMonth, (x) => x.refunded), cur)} este mês`,
        cells: [
          { label: "Concluídas", value: String(rows.length) },
          { label: "Ganhas", value: String(won), tone: won ? "success" : undefined },
          { label: "Perdidas", value: String(rows.length - won), tone: rows.length - won ? "destructive" : undefined },
          { label: "% média", value: rows.length ? fmtPercent(Math.round(avg * 10) / 10) : "—" },
          { label: "Valor salvo", value: fmtCur(sum(rows, (x) => x.kept), cur) },
        ],
      };
    });
  }, [tick, stores, config, month]);
  return <StoreCards title="Reembolsos" subtitle="Escolha uma loja para ver o resumo das disputas concluídas." cta="Ver reembolsos" cards={cards} />;
}

const TONE = { warning: "text-amber-400", primary: "text-primary", success: "text-emerald-400", destructive: "text-red-400" } as const;

function Cell({ label, value, tone }: { label: string; value: string; tone?: keyof typeof TONE }) {
  return (
    <div className="border-r border-border px-4 py-3 last:border-r-0">
      <div className="min-h-8 text-xs leading-tight text-muted-foreground">{label}</div>
      <div className={cn("mt-1 text-lg font-semibold tabular-nums", tone && TONE[tone])}>{value}</div>
    </div>
  );
}
