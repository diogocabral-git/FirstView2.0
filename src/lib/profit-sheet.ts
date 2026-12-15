import { readStoreFor, registerMerger } from "./store";
// Profit Sheet: tipos, cálculos e dados de exemplo.
// Os campos marcados como "input" são preenchidos à mão (ou vêm das integrações);
// tudo o resto é calculado aqui.

export type DayInput = {
  date: string; // YYYY-MM-DD
  gross: number | null; // receita bruta (Shopify)
  discounts: number | null; // descontos (Shopify)
  reversals: number | null; // reembolsos/estornos (Shopify)
  orders: number | null; // nº de encomendas (Shopify)
  aov: number | null; // AOV introduzido à mão pelo utilizador
  cogs: number | null; // custo dos produtos
  adsMeta: number | null; // gasto Meta Ads
  adsGoogle: number | null; // gasto Google Ads
  txFee: number | null; // taxas de pagamento (Shopify Payments, PayPal…)
  sessions?: number | null; // sessões na loja
  atc: number | null; // add-to-cart rate (%)
  checkout: number | null; // checkout rate (%)
  cvr: number | null; // conversion rate (%)
  /** Produtos vendidos nesse dia sem custo no Product Feed (o COGS fica incompleto). */
  cogsMissing?: string[];
  /** Encomendas (#1234) de cada produto sem custo nesse dia. */
  cogsMissingOrders?: Record<string, string[]>;
  /** Só na vista "Todas as lojas": valores já calculados com as taxas de cada loja. */
  fixed?: { metaAgency: number; googleAgency: number; cashback: number };
  note: string;
};

/** Taxas em vigor a partir de uma data (`from` = null: desde sempre). */
export type FeePeriod = {
  from: string | null;
  metaAgencyPct: number;
  googleAgencyPct: number;
  txPct: number; // taxa de transação do fornecedor de pagamentos (% da receita bruta)
  cashbackPct: number; // cashback do cartão sobre o gasto em anúncios
  cashbackOn: "both" | "meta" | "google";
};

export type FeeSettings = {
  periods: FeePeriod[]; // ordenadas por `from`
  metaEnabled: boolean;
  googleEnabled: boolean;
};

export const defaultFeeSettings: FeeSettings = {
  periods: [{ from: null, metaAgencyPct: 0, googleAgencyPct: 10, txPct: 0, cashbackPct: 0, cashbackOn: "both" }],
  metaEnabled: true,
  googleEnabled: true,
};

export function feesFor(s: FeeSettings, date: string): FeePeriod {
  let current = s.periods[0];
  for (const p of s.periods) if (p.from === null || p.from <= date) current = p;
  return current;
}

/** "A partir de um dia": novas taxas a partir de `from`. "Corrigir todo o histórico": from = null. */
export function applyFees(s: FeeSettings, period: FeePeriod): FeeSettings {
  if (period.from === null) return { ...s, periods: [period] };
  const kept = s.periods.filter((p) => p.from === null || p.from < period.from!);
  return { ...s, periods: [...kept, period] };
}

export type DayResult = {
  netRev: number;
  txFee: number;
  aov: number | null;
  cogPct: number | null;
  adsMeta: number;
  adsGoogle: number;
  adSpend: number;
  cashback: number;
  roas: number | null;
  metaAgency: number;
  googleAgency: number;
  totalCost: number;
  profit: number;
  margin: number | null;
};

const n = (v: number | null | undefined) => v ?? 0;
const ratio = (a: number, b: number) => (b ? a / b : null);

/** CVR (%) = encomendas ÷ sessões × 100. Sem sessões, usa o valor guardado (ex.: importado). */
export function cvrOf(d: Pick<DayInput, "orders" | "sessions" | "cvr">): number | null {
  if (d.sessions && d.sessions > 0 && d.orders !== null && d.orders !== undefined) return (d.orders / d.sessions) * 100;
  return d.cvr ?? null;
}

export function isTracked(d: DayInput) {
  return d.gross !== null;
}

export function isIncomplete(d: DayInput, s: FeeSettings) {
  if (!isTracked(d)) return false;
  return d.cogs === null || (s.metaEnabled && d.adsMeta === null) || (s.googleEnabled && d.adsGoogle === null);
}

export function computeDay(d: DayInput, s: FeeSettings): DayResult {
  const fees = feesFor(s, d.date);
  // Receita = Gross Sales − Discounts. Os reembolsos não se tiram (ficam só nas estatísticas de reembolsos).
  const netRev = n(d.gross) - n(d.discounts);
  const adsMeta = s.metaEnabled ? n(d.adsMeta) : 0;
  const adsGoogle = s.googleEnabled ? n(d.adsGoogle) : 0;
  const adSpend = adsMeta + adsGoogle;
  const cashbackBase = fees.cashbackOn === "meta" ? adsMeta : fees.cashbackOn === "google" ? adsGoogle : adSpend;
  const cashback = d.fixed ? d.fixed.cashback : (cashbackBase * fees.cashbackPct) / 100;
  const metaAgency = d.fixed ? d.fixed.metaAgency : (adsMeta * fees.metaAgencyPct) / 100;
  const googleAgency = d.fixed ? d.fixed.googleAgency : (adsGoogle * fees.googleAgencyPct) / 100;
  // Sempre calculada: % do fornecedor de pagamentos sobre a receita bruta (não se edita à mão).
  const txFee = d.fixed ? n(d.txFee) : (n(d.gross) * fees.txPct) / 100;
  const totalCost = n(d.cogs) + adSpend + metaAgency + googleAgency + txFee - cashback;
  const profit = netRev - totalCost;
  return {
    netRev,
    txFee,
    aov: d.aov ?? null,
    cogPct: d.cogs === null ? null : ratio(d.cogs * 100, netRev),
    adsMeta,
    adsGoogle,
    adSpend,
    cashback,
    roas: ratio(netRev, adSpend),
    metaAgency,
    googleAgency,
    totalCost,
    profit,
    margin: netRev > 0 ? ratio(profit * 100, netRev) : null,
  };
}

export type Totals = DayResult & {
  gross: number;
  discounts: number;
  reversals: number;
  orders: number;
  cogs: number;
  sessions: number;
  days: number;
};

export function sumDays(days: DayInput[], fees: FeeSettings): Totals {
  const t = {
    gross: 0, discounts: 0, reversals: 0, orders: 0, cogs: 0, sessions: 0, txFee: 0, days: 0,
    netRev: 0, adsMeta: 0, adsGoogle: 0, adSpend: 0, cashback: 0, metaAgency: 0, googleAgency: 0, totalCost: 0, profit: 0,
  };
  const aovs: number[] = [];
  for (const d of days) {
    if (!isTracked(d)) continue;
    const r = computeDay(d, fees);
    if (r.aov !== null) aovs.push(r.aov);
    t.days++;
    t.gross += n(d.gross);
    t.discounts += n(d.discounts);
    t.reversals += n(d.reversals);
    t.orders += n(d.orders);
    t.cogs += n(d.cogs);
    t.sessions += n(d.sessions);
    t.txFee += r.txFee;
    t.netRev += r.netRev;
    t.adsMeta += r.adsMeta;
    t.adsGoogle += r.adsGoogle;
    t.adSpend += r.adSpend;
    t.cashback += r.cashback;
    t.metaAgency += r.metaAgency;
    t.googleAgency += r.googleAgency;
    t.totalCost += r.totalCost;
    t.profit += r.profit;
  }
  return {
    ...t,
    aov: aovs.length ? aovs.reduce((a, b) => a + b, 0) / aovs.length : null,
    cogPct: ratio(t.cogs * 100, t.netRev),
    roas: ratio(t.netRev, t.adSpend),
    margin: ratio(t.profit * 100, t.netRev),
  };
}

/** ROAS a partir do qual o lucro é zero, com os custos atuais. */
export function breakEvenRoas(t: Totals) {
  if (!t.adSpend) return null;
  const agencyRate = (t.metaAgency + t.googleAgency) / t.adSpend;
  const cashbackRate = t.cashback / t.adSpend;
  const breakEvenSpend = (t.netRev - t.cogs - t.txFee) / (1 + agencyRate - cashbackRate);
  return breakEvenSpend > 0 ? t.netRev / breakEvenSpend : null;
}

// ---------- datas ----------

export function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

export function isoDate(year: number, month: number, day: number) {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function weekday(date: string) {
  return new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = domingo
}

// ---------- mês vazio ----------

export function emptyDay(date: string): DayInput {
  return {
    date, gross: null, discounts: null, reversals: null, orders: null, aov: null, cogs: null,
    adsMeta: null, adsGoogle: null, txFee: null, sessions: null, atc: null, checkout: null, cvr: null, note: "",
  };
}

/** Mês sem dados (todos os dias por preencher). */
export function blankMonth(year: number, month: number): DayInput[] {
  return Array.from({ length: daysInMonth(year, month) }, (_, i) => emptyDay(isoDate(year, month, i + 1)));
}

// ---------- acesso aos dados (demo: localStorage) ----------

export const monthStorageKey = (y: number, m: number) => `fv.v2.ps.${y}-${String(m + 1).padStart(2, "0")}`;
export const FEES_KEY = "fv.v2.ps.fees";

// ---------- vista "Todas as lojas" ----------
// Os dias de cada loja são somados; as taxas de cada loja são aplicadas antes de somar,
// por isso a vista combinada usa taxas a zero e os valores já calculados.

registerMerger("fv.v2.ps.", (key, perStore) => {
  if (key === FEES_KEY) {
    const all = perStore.map((p) => p.value as FeeSettings);
    return { ...defaultFeeSettings, metaEnabled: all.some((f) => f.metaEnabled), googleEnabled: all.some((f) => f.googleEnabled) };
  }
  const y = Number(key.slice(-7, -3));
  const m = Number(key.slice(-2)) - 1;
  const base = blankMonth(y, m);
  return base.map((day, i) => {
    const parts = perStore
      .map((p) => {
        const days = p.value as DayInput[];
        const d = days.find((x) => x.date === day.date) ?? days[i];
        const fees = readStoreFor<FeeSettings>(FEES_KEY, p.id, () => defaultFeeSettings);
        return d && isTracked(d) ? { d, r: computeDay(d, fees), fees } : null;
      })
      .filter((x): x is { d: DayInput; r: DayResult; fees: FeeSettings } => x !== null);
    if (!parts.length) return day;
    const sum = (f: (x: (typeof parts)[number]) => number | null) => parts.reduce((s, x) => s + (f(x) ?? 0), 0);
    const anyVal = (f: (x: (typeof parts)[number]) => number | null) => (parts.some((x) => f(x) !== null) ? sum(f) : null);
    const mean = (f: (x: (typeof parts)[number]) => number | null) => {
      const v = parts.map(f).filter((x): x is number => x !== null);
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    };
    const orders = anyVal((x) => x.d.orders);
    const aovParts = parts.filter((x) => x.d.aov != null);
    const aovOrders = aovParts.reduce((s, x) => s + (x.d.orders ?? 0), 0);
    const aov = !aovParts.length ? null
      : aovOrders > 0 ? aovParts.reduce((s, x) => s + (x.d.aov ?? 0) * (x.d.orders ?? 0), 0) / aovOrders
      : mean((x) => x.d.aov ?? null);
    return {
      ...day,
      gross: sum((x) => x.d.gross),
      discounts: anyVal((x) => x.d.discounts),
      reversals: anyVal((x) => x.d.reversals),
      orders,
      aov,
      cogs: anyVal((x) => x.d.cogs),
      adsMeta: sum((x) => x.r.adsMeta),
      adsGoogle: sum((x) => x.r.adsGoogle),
      txFee: sum((x) => x.r.txFee),
      sessions: sum((x) => x.d.sessions ?? 0),
      atc: mean((x) => x.d.atc),
      checkout: mean((x) => x.d.checkout),
      cvr: mean((x) => x.d.cvr),
      note: parts.map((x) => x.d.note).filter(Boolean).join(" · "),
      fixed: { metaAgency: sum((x) => x.r.metaAgency), googleAgency: sum((x) => x.r.googleAgency), cashback: sum((x) => x.r.cashback) },
    };
  });
});

export type Averages = Totals & { atc: number | null; checkout: number | null; cvr: number | null };

/**
 * Linha da semana: valores em € somados; AOV, COGS %, ATC, checkout e CVR em média dos dias com dados;
 * ROAS e margem calculados a partir das somas.
 */
export function averageDays(days: DayInput[], fees: FeeSettings): Averages {
  const t = sumDays(days, fees);
  const tracked = days.filter(isTracked);
  const mean = (vals: (number | null)[]) => {
    const v = vals.filter((x): x is number => x !== null && Number.isFinite(x));
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  };
  const results = tracked.map((d) => computeDay(d, fees));
  return {
    ...t,
    aov: mean(results.map((r) => r.aov)),
    cogPct: mean(results.map((r) => (r.netRev > 0 ? r.cogPct : null))),
    atc: mean(tracked.map((d) => d.atc)),
    checkout: mean(tracked.map((d) => d.checkout)),
    cvr: (() => {
      // Período: soma das encomendas ÷ soma das sessões (só dias com sessões).
      const withSessions = tracked.filter((d) => (d.sessions ?? 0) > 0 && d.orders !== null);
      const sessions = withSessions.reduce((s, d) => s + (d.sessions ?? 0), 0);
      return sessions > 0 ? (withSessions.reduce((s, d) => s + (d.orders ?? 0), 0) / sessions) * 100 : mean(tracked.map(cvrOf));
    })(),
  };
}
