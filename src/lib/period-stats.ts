"use client";

// Agregados por período (semana/mês/intervalo) a partir da Profit Sheet, despesas e reports.

import { addDays, asDate, monthKey, shiftMonth, weekStart } from "./dates";
import { getDays, getExpenses, getFeeSettings, getReports, getSubscriptions } from "./data";
import { monthExpenses } from "./expenses";
import { breakEvenRoas, daysInMonth, isoDate, monthStorageKey, sumDays, type DayInput, type Totals } from "./profit-sheet";
import { activeStoreId, isAllStores, readStore, readStoreFor, STORES_KEY, type Store } from "./store";
import { caseConfigs, type CaseRecord } from "./cases";
import { SUPPLIER_REFUNDS_KEY, type SupplierRefundEntry } from "./cost-sheets-core";

export type PeriodStats = {
  key: string;
  label: string;
  from: string;
  to: string;
  totals: Totals;
  expenses: number;
  /** Reembolsos do período em euros (todos os da Shopify). */
  refunds: number;
  /** Chargebacks perdidos + taxas, em euros. */
  chargebacks: number;
  /** Chargebacks ainda em aberto (em risco, não descontam), em euros. */
  chargebacksOpen: number;
  /** Reembolsos de fornecedores recebidos no período (Gestão de Contas), em euros. */
  supplierRefunds: number;
  /** Real Profit: lucro − despesas − reembolsos − chargebacks + reembolsos de fornecedores. */
  finalProfit: number;
  refundRate: number | null;
  reportsSent: number;
  reportDays: number;
  breakEven: number | null;
};

/** Despesas do intervalo por categoria: cada mês reparte o seu total pelos dias. */
export function expensesByCategoryBetween(from: string, to: string) {
  const exps = getExpenses();
  const subs = getSubscriptions();
  const byCategory: Record<string, number> = {};
  let total = 0;
  let cursor = from;
  while (cursor <= to) {
    const y = Number(cursor.slice(0, 4));
    const m = Number(cursor.slice(5, 7)) - 1;
    const dim = daysInMonth(y, m);
    const monthEnd = isoDate(y, m, dim);
    const end = to < monthEnd ? to : monthEnd;
    const days = Number(end.slice(8, 10)) - Number(cursor.slice(8, 10)) + 1;
    const month = monthExpenses(exps, subs, y, m);
    for (const [k, v] of Object.entries(month.byCategory)) byCategory[k] = (byCategory[k] ?? 0) + (v * days) / dim;
    total += (month.total * days) / dim;
    cursor = addDays(end, 1);
  }
  return { byCategory, total };
}

/** Despesas do intervalo: cada mês reparte o seu total pelos dias. */
export function expensesBetween(from: string, to: string) {
  return expensesByCategoryBetween(from, to).total;
}

/** Câmbio para euros: o do site de uma loja com essa moeda (Product Feed), senão um valor aproximado. */
function eurRate(cur: string) {
  if (!cur || cur === "EUR") return 1;
  for (const st of readStore<Store[]>(STORES_KEY, () => [])) {
    const site = readStoreFor<{ data?: { currency?: string; rate?: number } | null }>("fv.v2.feed.site", st.id, () => ({}));
    if (site.data?.currency === cur && site.data.rate) return site.data.rate;
  }
  return ({ GBP: 1.17, USD: 0.92 } as Record<string, number>)[cur] ?? 1;
}

/**
 * Custo dos chargebacks com data no intervalo, em euros: o valor dos perdidos (ou aceites) + a taxa de todos.
 * Os que ainda estão em aberto não descontam: ficam como valor em risco (chargebacksOpenBetween).
 */
export function chargebacksBetween(from: string, to: string) {
  return chargebackSums(from, to).lost;
}

/** Valor dos chargebacks ainda em aberto (em risco), em euros. */
export function chargebacksOpenBetween(from: string, to: string) {
  return chargebackSums(from, to).open;
}

function chargebackSums(from: string, to: string) {
  const config = caseConfigs.chargebacks;
  const lost = new Set(config.statuses.filter((s) => s.lost).map((s) => s.key));
  const open = new Set(config.statuses.filter((s) => s.open).map((s) => s.key));
  let lostTotal = 0;
  let openTotal = 0;
  for (const r of readStore<CaseRecord[]>(config.storageKey, () => [])) {
    if (!r.date || r.date < from || r.date > to) continue;
    const rate = eurRate(String(r.currency || "EUR"));
    const amount = Number(r.amount) || 0;
    lostTotal += ((lost.has(r.status) ? amount : 0) + (Number(r.fee) || 0)) * rate;
    if (open.has(r.status)) openTotal += amount * rate;
  }
  return { lost: Math.round(lostTotal * 100) / 100, open: Math.round(openTotal * 100) / 100 };
}

/** Reembolsos do intervalo, em euros: todos os reembolsos dados na Shopify. */
export function refundsBetween(from: string, to: string) {
  const ids = isAllStores() ? readStore<Store[]>(STORES_KEY, () => []).map((s) => s.id) : [activeStoreId()];
  let total = 0;
  for (const id of ids) {
    // Todos os reembolsos dados na Shopify (já em EUR na Profit Sheet), não só os da sheet de CS.
    for (let ym = from.slice(0, 7); ym <= to.slice(0, 7); ) {
      const y = Number(ym.slice(0, 4));
      const m = Number(ym.slice(5, 7)) - 1;
      for (const d of readStoreFor<DayInput[]>(monthStorageKey(y, m), id, () => [])) if (d.date >= from && d.date <= to) total += d.reversals ?? 0;
      ym = m === 11 ? `${y + 1}-01` : `${y}-${String(m + 2).padStart(2, "0")}`;
    }
  }
  return Math.round(total * 100) / 100;
}

/**
 * Reembolsos de fornecedores recebidos no intervalo (data em que foram recebidos).
 * Os do negócio todo repartem-se pelas lojas, como as despesas.
 */
export function supplierRefundsBetween(from: string, to: string) {
  const list = readStore<SupplierRefundEntry[]>(SUPPLIER_REFUNDS_KEY, () => []);
  const all = isAllStores();
  const active = activeStoreId();
  const n = Math.max(1, readStore<Store[]>(STORES_KEY, () => []).length);
  let total = 0;
  for (const e of list) {
    if (!e.done) continue;
    const day = (e.doneAt || e.date || "").slice(0, 10);
    if (!day || day < from || day > to) continue;
    const scope = e.scope || "business";
    if (all || scope === active) total += e.amount;
    else if (scope === "business") total += e.amount / n;
  }
  return Math.round(total * 100) / 100;
}

export function statsBetween(from: string, to: string, today: string, label = "", key = from): PeriodStats {
  const fees = getFeeSettings();
  const totals = sumDays(getDays(from, to), fees);
  const reports = getReports();
  const lastReportDay = to < today ? to : addDays(today, -1);
  let reportDays = 0;
  let reportsSent = 0;
  for (let d = from; d <= lastReportDay; d = addDays(d, 1)) {
    reportDays++;
    if (reports[d]?.submittedAt) reportsSent++;
  }
  const expenses = expensesBetween(from, to < today ? to : today);
  const refunds = refundsBetween(from, to);
  const cb = chargebackSums(from, to);
  const chargebacks = cb.lost;
  const supplierRefunds = supplierRefundsBetween(from, to);
  return {
    key,
    label,
    from,
    to,
    totals,
    expenses,
    refunds,
    chargebacks,
    chargebacksOpen: cb.open,
    supplierRefunds,
    finalProfit: totals.profit - expenses - refunds - chargebacks + supplierRefunds,
    refundRate: totals.gross ? (totals.reversals / totals.gross) * 100 : null,
    reportsSent,
    reportDays,
    breakEven: breakEvenRoas(totals),
  };
}

export function lastWeeks(today: string, count: number): PeriodStats[] {
  const thisMonday = weekStart(today);
  return Array.from({ length: count }, (_, i) => {
    const from = addDays(thisMonday, -7 * i);
    const to = addDays(from, 6);
    const f = asDate(from);
    const t = asDate(to);
    const label = `${f.getUTCDate()}/${f.getUTCMonth() + 1} – ${t.getUTCDate()}/${t.getUTCMonth() + 1}`;
    return statsBetween(from, to, today, label);
  });
}

export function lastMonths(today: string, count: number): PeriodStats[] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  return Array.from({ length: count }, (_, i) => {
    const p = shiftMonth(y, m, -i);
    const from = isoDate(p.y, p.m, 1);
    const to = isoDate(p.y, p.m, daysInMonth(p.y, p.m));
    return statsBetween(from, to, today, "", monthKey(p.y, p.m));
  });
}
