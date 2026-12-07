"use client";

// Importar uma Profit Sheet existente (Google Sheet, Excel ou CSV) para a Profit Sheet da loja.
// Cada linha com uma data é um dia; as colunas são reconhecidas pelo nome e podem ser corrigidas.
// Só os valores preenchidos na sheet substituem os da plataforma: células vazias não apagam nada.

import { blankMonth, monthStorageKey, type DayInput } from "./profit-sheet";
import { readStore, writeStore } from "./store";
import { splitHeader, type Tab } from "./cost-sheets";
import { parseNumber } from "@/components/profit-sheet/format";

export const PROFIT_LINK_KEY = "fv.v2.profit.link";

export type PField = "date" | "gross" | "discounts" | "reversals" | "orders" | "aov" | "cogs" | "adsMeta" | "adsGoogle" | "txFee" | "sessions" | "atc" | "cvr" | "note";
export type PMapping = Record<PField, number | null>;
export type SavedLink = { url: string; mapping: PMapping; header: string[]; readAt: string; days: number };

/** Nome de coluna para comparar: sem acentos, minúsculas e quebras de linha como espaço. */
const lower = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Campos da Profit Sheet, com os nomes de coluna mais comuns (por ordem de preferência). */
export const PFIELDS: { key: PField; label: string; tests: RegExp[]; percent?: boolean; integer?: boolean }[] = [
  { key: "date", label: "Data", tests: [/^(data|date|dia|day)$/, /data|date|dia\b|day\b/] },
  { key: "gross", label: "Receita bruta", tests: [/receita bruta|gross|vendas brutas|faturacao bruta/, /^(receita|vendas|sales|revenue|faturacao|total sales)$/, /receita(?! liq)|vendas|sales|revenue|faturacao/] },
  { key: "discounts", label: "Descontos", tests: [/desconto|discount/] },
  { key: "reversals", label: "Reembolsos", tests: [/reembols|refund|estorno|devoluc|reversal|return/] },
  { key: "orders", label: "Encomendas", tests: [/^(encomendas|orders|pedidos|n.? encomendas|vendas \(n|#)/, /encomenda|order|pedido/], integer: true },
  { key: "aov", label: "AOV", tests: [/^aov$|ticket medio|valor medio|average order/] },
  { key: "cogs", label: "COGS", tests: [/^cogs?$|cost of goods|custo d[oe]s? produto|custo d[ao]s? mercadoria|product cost/, /\bcogs?\b/] },
  { key: "adsMeta", label: "Ads Meta", tests: [/(ads|ad spend|adspend|gasto|spend|custo).*(meta|facebook|fb)|(meta|facebook|fb).*(ads|gasto|spend)/, /^(meta|facebook|fb)$/] },
  { key: "adsGoogle", label: "Ads Google", tests: [/(ads|gasto|spend|custo).*google|google.*(ads|gasto|spend)/, /^google$/] },
  { key: "txFee", label: "Taxas transação", tests: [/taxa.*(transac|pagament)|transaction fee|payment fee|shopify payments/, /^(taxas?|fees?)$/] },
  { key: "sessions", label: "Sessões", tests: [/^(sessoes|sessions|sessao|session|visitas|visits)$/, /sess(oe|io)ns?|visitas|visits/], integer: true },
  { key: "atc", label: "ATC %", tests: [/^atc|add to cart|carrinho/], percent: true },
  { key: "cvr", label: "CVR %", tests: [/^cvr|conversion rate|conversao|^cr$/], percent: true },
  { key: "note", label: "Nota", tests: [/^(nota|notas|note|notes|obs|observac|comentario)/] },
];

export function guessProfitMapping(header: string[]): PMapping {
  const used = new Set<number>();
  const names = header.map(lower);
  const m = Object.fromEntries(PFIELDS.map((f) => [f.key, null])) as PMapping;
  // Colunas que a plataforma calcula sozinha (agências, totais, lucro, ROAS…) nunca são importadas.
  const computed = /agenc|total|profit|lucro|margin|margem|roas|cumulative|acumulad|net revenue|receita liq|impact/;
  for (const f of PFIELDS) {
    for (const t of f.tests) {
      const i = names.findIndex(
        (n, j) => n && !used.has(j) && t.test(n) && (f.key === "date" || f.key === "note" || !computed.test(n)) && (!!f.percent || !n.includes("%")),
      );
      if (i >= 0) {
        m[f.key] = i;
        used.add(i);
        break;
      }
    }
  }
  return m;
}

const MONTHS: Record<string, number> = {
  jan: 0, fev: 1, feb: 1, mar: 2, abr: 3, apr: 3, mai: 4, may: 4, jun: 5, jul: 6, ago: 7, aug: 7, set: 8, sep: 8, out: 9, oct: 9, nov: 10, dez: 11, dec: 11,
};

const pad = (n: number) => String(n).padStart(2, "0");
const valid = (y: number, m: number, d: number) => y > 2000 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Data de uma célula: "2025-11-03", "03/11/2025", "3/11", "3 nov 2025", "seg, 3 nov"…
 * Sem ano na célula, usa o ano do nome da aba (ex.: "Novembro 2025") ou o ano atual.
 */
export function parseDay(raw: string, tabName: string, fallbackYear: number): string | null {
  const t = lower(raw);
  if (!t) return null;
  const tabYear = Number(tabName.match(/(20\d{2})/)?.[1]) || fallbackYear;
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m && valid(+m[1], +m[2], +m[3])) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = t.match(/(?:^|\D)(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?(?!\d)/);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : tabYear;
    if (valid(y, +m[2], +m[1])) return `${y}-${pad(+m[2])}-${pad(+m[1])}`;
  }
  m = t.match(/(\d{1,2})\s*(?:de\s+)?([a-z]{3})[a-z]*\.?(?:\s*(?:de\s+)?(\d{4}))?/);
  if (m && m[2] in MONTHS) {
    const y = m[3] ? +m[3] : tabYear;
    if (valid(y, MONTHS[m[2]] + 1, +m[1])) return `${y}-${pad(MONTHS[m[2]] + 1)}-${pad(+m[1])}`;
  }
  return null;
}

export type ImportRow = { tab: string; cells: string[] };

const isNum = (c: string) => c.trim() !== "" && parseNumber(c.replace(/[%£$]/g, "")) !== null;

/**
 * Encontra a tabela de dias de uma aba: a primeira linha com uma data e números,
 * e o cabeçalho é a linha de texto mais próxima acima dela. Abas sem datas (instruções, SOP…) ficam de fora.
 */
function findTable(tab: Tab, year: number) {
  const data = tab.data.map((r) => r.map((c) => String(c ?? "").trim()));
  const first = data.findIndex((r) => r.some((c) => !isNum(c) && parseDay(c, tab.name, year)) && r.filter(isNum).length >= 2);
  const firstIso = first < 0 ? data.findIndex((r) => r.some((c) => /^\d{4}-\d{2}-\d{2}/.test(c)) && r.filter(isNum).length >= 2) : first;
  if (firstIso < 0) return null;
  let h = firstIso - 1;
  while (h >= 0 && data[h].filter((c) => c && !isNum(c)).length < 2) h--;
  if (h < 0) return null;
  const header = data[h];
  const rows = data.slice(h + 1).filter((r) => r.some((c) => c));
  const dated = rows.filter((r) => r.some((c) => parseDay(c, tab.name, year))).length;
  return { header, rows, dated };
}

/**
 * Junta as abas com dias. Quando há abas com colunas diferentes, usa as colunas do grupo com mais dias
 * e junta as outras abas que tenham quase as mesmas colunas (ex.: uma aba por mês).
 */
export function collectRows(tabs: Tab[], year = new Date().getFullYear()) {
  const tables = tabs.map((t) => ({ tab: t, table: findTable(t, year) })).filter((x) => x.table && x.table.dated > 0);
  if (!tables.length) {
    // Sem datas reconhecidas: mostra a primeira aba para se escolher a coluna à mão.
    const part = splitHeader(tabs[0]?.data ?? []);
    return { header: part.header, rows: part.rows.map((cells) => ({ tab: tabs[0]?.name ?? "", cells })), used: part.header.length ? 1 : 0 };
  }
  const sig = (h: string[]) => h.map(lower).filter(Boolean).join("|");
  const groups = new Map<string, number>();
  for (const x of tables) groups.set(sig(x.table!.header), (groups.get(sig(x.table!.header)) ?? 0) + x.table!.dated);
  const best = [...groups].sort((a, b) => b[1] - a[1])[0][0];
  const header = tables.find((x) => sig(x.table!.header) === best)!.table!.header;
  const names = header.map(lower);
  const rows: ImportRow[] = [];
  let used = 0;
  for (const { tab, table } of tables) {
    const at = new Map(table!.header.map((h, i) => [lower(h), i] as const));
    const found = names.filter((n) => n && at.has(n)).length;
    if (found < Math.max(2, Math.ceil(names.filter(Boolean).length * 0.6))) continue;
    used++;
    for (const r of table!.rows) rows.push({ tab: tab.name, cells: names.map((n) => (at.has(n) ? r[at.get(n)!] ?? "" : "")) });
  }
  return { header, rows, used };
}

export type ParsedDay = Partial<DayInput> & { date: string };

/** Lê os dias. Se a mesma data aparecer várias vezes, vale a última linha. */
export function parseDays(rows: ImportRow[], mapping: PMapping, fallbackYear: number) {
  const days = new Map<string, ParsedDay>();
  let skipped = 0;
  if (mapping.date === null) return { days: [] as ParsedDay[], skipped: rows.length };
  // Percentagens guardadas como fração (0,025 = 2,5%): se toda a coluna for ≤ 1, multiplica por 100.
  const fraction = new Set<PField>();
  for (const f of PFIELDS.filter((x) => x.percent)) {
    const i = mapping[f.key];
    if (i === null) continue;
    const vals = rows.map((r) => r.cells[i] ?? "").filter((c) => c.trim() && !c.includes("%")).map((c) => parseNumber(c)).filter((v): v is number => v !== null);
    if (vals.length && vals.every((v) => Math.abs(v) <= 1)) fraction.add(f.key);
  }
  for (const r of rows) {
    const date = parseDay(r.cells[mapping.date] ?? "", r.tab, fallbackYear);
    if (!date) {
      skipped++;
      continue;
    }
    const day: ParsedDay = { date };
    let any = false;
    for (const f of PFIELDS) {
      const i = mapping[f.key];
      if (f.key === "date" || i === null) continue;
      const raw = String(r.cells[i] ?? "").trim();
      if (!raw || raw === "-" || raw === "—") continue;
      if (f.key === "note") {
        day.note = raw;
        any = true;
        continue;
      }
      let v = parseNumber(raw.replace(/[%£$]/g, "").replace(/^\((.*)\)$/, "-$1"));
      if (v === null) continue;
      if (f.key === "discounts" || f.key === "reversals") v = Math.abs(v);
      if (fraction.has(f.key)) v *= 100;
      if (f.integer) v = Math.round(v);
      else v = Math.round(v * 100) / 100;
      (day as Record<string, unknown>)[f.key] = v;
      any = true;
    }
    // Dias ainda por preencher (só zeros, ex.: fórmulas nos dias futuros) não contam.
    const values = Object.entries(day).filter(([k]) => k !== "date" && k !== "note").map(([, v]) => v as number);
    if (any && !day.note && values.every((v) => v === 0)) any = false;
    if (any) days.set(date, { ...(days.get(date) ?? {}), ...day });
    else skipped++;
  }
  return { days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)), skipped };
}

/** Quantos dos dias importados já têm valores na loja (para avisar antes de substituir). */
export function countExisting(days: ParsedDay[]) {
  let n = 0;
  const months = new Map<string, DayInput[]>();
  for (const d of days) {
    const y = +d.date.slice(0, 4);
    const m = +d.date.slice(5, 7) - 1;
    const key = monthStorageKey(y, m);
    if (!months.has(key)) months.set(key, readStore<DayInput[]>(key, () => blankMonth(y, m)));
    const cur = months.get(key)!.find((x) => x.date === d.date);
    if (cur && cur.gross !== null) n++;
  }
  return n;
}

/** Grava os dias na loja ativa, cada um no seu mês. */
export function applyDays(days: ParsedDay[]) {
  const byMonth = new Map<string, { y: number; m: number; days: ParsedDay[] }>();
  for (const d of days) {
    const y = +d.date.slice(0, 4);
    const m = +d.date.slice(5, 7) - 1;
    const key = monthStorageKey(y, m);
    if (!byMonth.has(key)) byMonth.set(key, { y, m, days: [] });
    byMonth.get(key)!.days.push(d);
  }
  for (const [key, { y, m, days: list }] of byMonth) {
    const patch = new Map(list.map((d) => [d.date, d]));
    writeStore(key, readStore<DayInput[]>(key, () => blankMonth(y, m)).map((d) => (patch.has(d.date) ? { ...d, ...patch.get(d.date) } : d)));
  }
  return byMonth.size;
}

/** Coluna com mais datas (para quando o nome da coluna não diz que é a data). */
export function guessDateColumn(header: string[], rows: ImportRow[], year = new Date().getFullYear()) {
  let best: number | null = null;
  let bestCount = 0;
  header.forEach((_, i) => {
    const n = rows.filter((r) => !isNum(r.cells[i] ?? "") && parseDay(r.cells[i] ?? "", r.tab, year)).length;
    if (n > bestCount) {
      best = i;
      bestCount = n;
    }
  });
  return best;
}
