"use client";

// Research de produtos: ideias a pesquisar e testar, e o resultado de cada teste.
// Partilhado por todas as lojas (cada produto pode indicar a loja onde vai ser testado).

export const RESEARCH_KEY = "fv.v2.research";

export type Status = "idea" | "todo" | "testing" | "tested" | "discarded";
export type Decision = "winner" | "scale" | "loser" | null;

export type TestResult = {
  from: string | null;
  to: string | null;
  spend: number | null;
  revenue: number | null;
  orders: number | null;
  decision: Decision;
  notes: string;
};

export type ResearchItem = {
  id: string;
  name: string;
  link: string;
  supplier: string;
  image: string;
  niche: string;
  storeId: string | null;
  price: number | null;
  cost: number | null;
  shipping: number | null;
  competitors: string;
  notes: string;
  status: Status;
  createdAt: string;
  by?: string;
  result?: TestResult;
};

export const STATUSES: { key: Status; label: string; tone: string }[] = [
  { key: "idea", label: "Ideia", tone: "bg-zinc-500/15 text-zinc-300" },
  { key: "todo", label: "Por testar", tone: "bg-amber-500/15 text-amber-400" },
  { key: "testing", label: "Em teste", tone: "bg-sky-500/15 text-sky-400" },
  { key: "tested", label: "Testado", tone: "bg-emerald-500/15 text-emerald-400" },
  { key: "discarded", label: "Descartado", tone: "bg-red-500/15 text-red-400" },
];

export const DECISIONS: { key: Exclude<Decision, null>; label: string; tone: string }[] = [
  { key: "winner", label: "Vencedor", tone: "bg-emerald-500/15 text-emerald-400" },
  { key: "scale", label: "A escalar", tone: "bg-sky-500/15 text-sky-400" },
  { key: "loser", label: "Perdedor", tone: "bg-red-500/15 text-red-400" },
];

export const noResearch = (): ResearchItem[] => [];
export const emptyResult = (): TestResult => ({ from: null, to: null, spend: null, revenue: null, orders: null, decision: null, notes: "" });

export function newItem(): ResearchItem {
  return {
    id: Math.random().toString(36).slice(2, 10),
    name: "", link: "", supplier: "", image: "", niche: "", storeId: null,
    price: null, cost: null, shipping: null, competitors: "", notes: "",
    status: "idea", createdAt: new Date().toISOString(),
  };
}

/** Custo por unidade (produto + envio). */
export const unitCost = (i: ResearchItem) => (i.cost === null ? null : i.cost + (i.shipping ?? 0));

/** Margem por unidade e Breakeven ROAS: preço ÷ (preço − custo). */
export function economics(i: ResearchItem) {
  const cost = unitCost(i);
  if (i.price === null || cost === null || i.price <= 0) return { margin: null, marginPct: null, ber: null };
  const margin = i.price - cost;
  return { margin, marginPct: (margin / i.price) * 100, ber: margin > 0 ? i.price / margin : Infinity };
}

/** Números de um teste: ROAS, CPA e lucro (vendas − custo dos produtos − anúncios). */
export function testNumbers(i: ResearchItem) {
  const r = i.result;
  if (!r) return null;
  const spend = r.spend ?? 0;
  const revenue = r.revenue ?? 0;
  const orders = r.orders ?? 0;
  const cost = unitCost(i);
  // Sem nº de encomendas, estima as unidades pela receita e o preço.
  const units = orders || (i.price ? revenue / i.price : 0);
  const profit = revenue - (cost ?? 0) * units - spend;
  return {
    spend, revenue, orders,
    roas: spend ? revenue / spend : null,
    cpa: orders ? spend / orders : null,
    profit: cost === null ? null : profit,
    ber: economics(i).ber,
  };
}

/** Sugestão de decisão: ROAS acima do BER dá lucro. */
export function suggestion(i: ResearchItem): Decision {
  const n = testNumbers(i);
  if (!n || n.roas === null || n.ber === null || !Number.isFinite(n.ber)) return null;
  if (n.roas >= n.ber * 1.2) return "winner";
  if (n.roas >= n.ber) return "scale";
  return "loser";
}
