"use client";

// Sheets de custos do Product Feed: leitura, ligação das linhas aos produtos da loja e atualização das cotações.
// Funciona com sheets simples (produto + custo) e com as sheets de encomendas do fornecedor
// (产品名称 = nome do produto, 产品总数 = quantidade, price = custo da linha, 付款时间 = data).

import { readStoreFor, writeStoreFor, STORES_KEY, type Store } from "./store";
import { FEED_KEY, type FeedProduct } from "./product-feed";
import { parseNumber } from "@/components/profit-sheet/format";

export const SHEETS_KEY = "fv.v2.feed.sheets";
export const COGS_KEY = "fv.v2.feed.cogs";
export const COSTS_KEY = "fv.v2.feed.costs";
const SITE_KEY = "fv.v2.feed.site";
/** De quantos em quantos dias as sheets com link são lidas outra vez. */
export const RECHECK_DAYS = 3;

export type Field = "product" | "cogs" | "qty" | "date" | "shipping" | "fees" | "other";
export type Mapping = Record<Field, number | null>;
export type QuoteChange = { key: string; title: string; from: number | null; to: number };
export type CostSheet = {
  id: string;
  name: string;
  url?: string;
  mapping: Mapping;
  rows: string[][];
  header: string[];
  /** Com link: lê todas as abas e junta-as (por omissão). false = só a aba `tabName`. */
  allTabs?: boolean;
  tabName?: string;
  addedAt: string;
  checkedAt?: string;
  matched: number;
  total: number;
  /** Cotações que mudaram na última leitura (para mostrar "novas cotações"). */
  changes?: QuoteChange[];
  changesSeen?: boolean;
};
export type ExtraCosts = { shipping?: number; fees?: number; other?: number };
export type Item = { key: string; title: string };

export const FIELDS: { key: Field; label: string; hint: string; tests: RegExp[] }[] = [
  { key: "product", label: "Produto", hint: "nome, handle ou SKU", tests: [/产品名称|品名|商品名/, /produto|product|t[ií]tulo|title|nome|name|artigo/, /handle/, /sku/] },
  { key: "cogs", label: "Custo", hint: "da linha ou por unidade", tests: [/^price$|单价|成本|采购价/, /cog|custo|cost|compra|purchase|fornecedor|supplier|unit/, /price|pre[çc]o/] },
  { key: "qty", label: "Quantidade", hint: "opcional: divide o custo", tests: [/产品总数|数量|总数/, /qty|quantity|quantidade|qtd|units/] },
  { key: "date", label: "Data", hint: "opcional: vale a mais recente", tests: [/付款时间|下单时间|时间|日期/, /date|data|time|paid/] },
  { key: "shipping", label: "Envio", hint: "opcional", tests: [/运费/, /envio|shipping|portes|frete|transporte/] },
  { key: "other", label: "Outros", hint: "opcional", tests: [/outro|other|extra|embalagem|packag/] },
];

const lower = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
export const norm = (t: string) => lower(t).replace(/[^a-z0-9]+/g, " ").trim();
const slug = (t: string) => norm(t).replace(/ /g, "-");

/** Primeira linha com pelo menos dois textos é o cabeçalho. */
export function splitHeader(data: string[][]) {
  const clean = data.map((r) => r.map((c) => String(c ?? "").trim())).filter((r) => r.some((c) => c));
  const i = Math.max(0, clean.findIndex((r) => r.filter((c) => c && Number.isNaN(Number(c.replace(",", ".")))).length >= 2));
  return { header: clean[i] ?? [], rows: clean.slice(i + 1) };
}

export function guessMapping(header: string[]): Mapping {
  const used = new Set<number>();
  const m = { product: null, cogs: null, qty: null, date: null, shipping: null, fees: null, other: null } as Mapping;
  const h = header.map(lower);
  for (const f of FIELDS) {
    for (const t of f.tests) {
      const idx = h.findIndex((x, i) => !used.has(i) && x && t.test(x));
      if (idx >= 0) {
        m[f.key] = idx;
        used.add(idx);
        break;
      }
    }
  }
  return m;
}

/** Liga um nome/handle/SKU da sheet a um produto da loja. */
export function matcher(items: Item[], products: FeedProduct[]) {
  const exact = new Map<string, string>();
  for (const i of items) {
    exact.set(norm(i.key), i.key);
    exact.set(norm(i.title), i.key);
    exact.set(slug(i.title), i.key);
  }
  for (const p of products) {
    const key = p.itemGroupId || p.id;
    if (p.id) exact.set(norm(p.id), key);
    if (p.mpn) exact.set(norm(p.mpn), key);
  }
  const titled = items.map((i) => ({ key: i.key, n: norm(i.title), words: new Set(norm(i.title).split(" ").filter((w) => w.length > 1)) })).filter((t) => t.n);
  return (raw: string) => {
    const v = raw.trim();
    if (!v) return null;
    const handle = v.match(/\/products\/([^/?#]+)/)?.[1];
    const hit = exact.get(norm(handle ?? v)) ?? exact.get(slug(v));
    if (hit) return hit;
    const n = norm(v);
    if (n.length < 4) return null;
    // O nome do fornecedor costuma ser o título da loja com a variante à frente (ex.: "Advent Calendar - Red / M").
    let best: { key: string; len: number } | null = null;
    for (const t of titled) if (t.n.length >= 4 && (n.startsWith(t.n) || n.includes(` ${t.n}`) || t.n.startsWith(n)) && (!best || t.n.length > best.len)) best = { key: t.key, len: t.n.length };
    if (best) return best.key;
    // Por último: as palavras quase todas iguais.
    const words = new Set(n.split(" ").filter((w) => w.length > 1));
    let top: { key: string; score: number } | null = null;
    for (const t of titled) {
      let common = 0;
      for (const w of t.words) if (words.has(w)) common++;
      const score = common / Math.max(t.words.size, 1);
      if (common >= 2 && score >= 0.8 && (!top || score > top.score)) top = { key: t.key, score };
    }
    return top?.key ?? null;
  };
}

/** "2025/11/22 17:40", "22/11/2025", "2025-11-22" → número para comparar (0 se não der). */
function dateValue(raw: string) {
  const t = raw.trim();
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return Date.UTC(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0));
  const d = Date.parse(t);
  return Number.isFinite(d) ? d : 0;
}

export type Applied = { key: string; cogs?: number; extra: ExtraCosts };

/** Lê as linhas: uma cotação por produto (a mais recente, ou a última linha). */
export function evaluate(sheet: Pick<CostSheet, "rows" | "mapping">, find: (v: string) => string | null) {
  const latest = new Map<string, { at: number; order: number; a: Applied }>();
  const unmatched = new Set<string>();
  let lines = 0;
  const cell = (row: string[], f: Field) => (sheet.mapping[f] === null ? "" : String(row[sheet.mapping[f]!] ?? "").trim());
  const num = (row: string[], f: Field) => {
    const v = parseNumber(cell(row, f).replace(/[£$¥]/g, ""));
    return v === null || v < 0 ? undefined : v;
  };
  sheet.rows.forEach((row, order) => {
    const id = cell(row, "product");
    if (!id) return;
    lines++;
    const key = find(id);
    if (!key) {
      unmatched.add(id);
      return;
    }
    const qty = sheet.mapping.qty === null ? 1 : num(row, "qty") || 1;
    const per = (v: number | undefined) => (v === undefined ? undefined : Math.round((v / qty) * 100) / 100);
    const extra: ExtraCosts = {};
    const s = per(num(row, "shipping"));
    const f = per(num(row, "fees"));
    const o = per(num(row, "other"));
    if (s !== undefined) extra.shipping = s;
    if (f !== undefined) extra.fees = f;
    if (o !== undefined) extra.other = o;
    const a: Applied = { key, cogs: per(num(row, "cogs")), extra };
    const at = sheet.mapping.date === null ? 0 : dateValue(cell(row, "date"));
    const prev = latest.get(key);
    if (!prev || at > prev.at || (at === prev.at && order > prev.order)) latest.set(key, { at, order, a });
  });
  return { applied: [...latest.values()].map((x) => x.a), unmatched: [...unmatched], lines };
}

/** Grava os custos e devolve as cotações que mudaram. */
export function applyCosts(storeId: string, applied: Applied[], titles: Map<string, string>): QuoteChange[] {
  const cogs = { ...readStoreFor<Record<string, number>>(COGS_KEY, storeId, () => ({})) };
  const costs = { ...readStoreFor<Record<string, ExtraCosts>>(COSTS_KEY, storeId, () => ({})) };
  const changes: QuoteChange[] = [];
  for (const a of applied) {
    if (a.cogs !== undefined && cogs[a.key] !== a.cogs) {
      changes.push({ key: a.key, title: titles.get(a.key) ?? a.key, from: cogs[a.key] ?? null, to: a.cogs });
      cogs[a.key] = a.cogs;
    }
    if (Object.keys(a.extra).length) costs[a.key] = { ...(costs[a.key] ?? {}), ...a.extra };
  }
  writeStoreFor(COGS_KEY, storeId, cogs);
  writeStoreFor(COSTS_KEY, storeId, costs);
  return changes;
}

export type Tab = { name: string; data: string[][] };

/** Nome de coluna para comparar (mantém letras chinesas). */
const colKey = (h: string) => lower(h).replace(/\s+/g, " ");

const cellText = (c: unknown) =>
  c === null || c === undefined ? "" : c instanceof Date ? c.toISOString().slice(0, 16).replace("T", " ") : String(c);

/** Todas as abas de um ficheiro Excel. */
export async function readXlsxTabs(input: Blob): Promise<Tab[]> {
  const { default: readXlsxFile } = await import("read-excel-file/browser");
  const tabs = await readXlsxFile(input as File);
  return tabs.map((t) => ({ name: t.sheet, data: t.data.map((r) => r.map(cellText)) }));
}

/** Todas as abas de uma Google Sheet partilhada. */
export async function fetchSheetTabs(url: string): Promise<Tab[]> {
  const res = await fetch(`/api/sheets?url=${encodeURIComponent(url)}`);
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Não foi possível ler a sheet.");
  return readXlsxTabs(await res.blob());
}

/**
 * Junta as abas com as mesmas colunas da primeira (ex.: uma aba por dia de encomendas).
 * As colunas são ligadas pelo nome, por isso a ordem pode variar de aba para aba.
 */
export function mergeTabs(tabs: Tab[]) {
  let header: string[] = [];
  const rows: string[][] = [];
  let used = 0;
  for (const t of tabs) {
    const part = splitHeader(t.data);
    if (!part.header.length) continue;
    if (!header.length) header = part.header;
    const names = header.map(colKey);
    const at = new Map(part.header.map((h, i) => [colKey(h), i] as const));
    const found = names.filter((n) => n && at.has(n)).length;
    if (found < Math.max(2, Math.ceil(names.filter(Boolean).length * 0.8))) continue;
    used++;
    for (const r of part.rows) rows.push(names.map((n) => (at.has(n) ? r[at.get(n)!] ?? "" : "")));
  }
  return { header, rows, used };
}

/** Lê outra vez as linhas de uma sheet com link. */
async function readLinked(sheet: CostSheet) {
  const tabs = await fetchSheetTabs(sheet.url!);
  if (sheet.allTabs === false) {
    const tab = tabs.find((t) => t.name === sheet.tabName) ?? tabs[0];
    return { ...splitHeader(tab?.data ?? []), used: 1 };
  }
  return mergeTabs(tabs);
}

/** Produtos da loja (site + CSV), para ligar às linhas das sheets. */
export function storeItems(storeId: string) {
  const products = readStoreFor<FeedProduct[]>(FEED_KEY, storeId, () => []);
  const site = readStoreFor<{ data: { products: { handle: string; title: string }[] } | null }>(SITE_KEY, storeId, () => ({ data: null }));
  const map = new Map<string, Item>();
  for (const p of products) map.set(p.itemGroupId || p.id, { key: p.itemGroupId || p.id, title: p.title });
  for (const p of site.data?.products ?? []) map.set(p.handle, { key: p.handle, title: p.title });
  return { items: [...map.values()], products };
}

/** Volta a ler uma sheet com link e atualiza as cotações da loja. */
export async function recheckSheet(storeId: string, sheet: CostSheet): Promise<CostSheet> {
  let { header, rows } = sheet;
  let mapping = sheet.mapping;
  let name = sheet.name;
  if (sheet.url) {
    let used: number;
    ({ header, rows, used } = await readLinked(sheet));
    name = name.replace(/· \d+ abas$/, `· ${used} abas`);
    // As colunas escolhidas seguem o nome, caso a ordem tenha mudado.
    const at = new Map(header.map((h, i) => [colKey(h), i] as const));
    mapping = Object.fromEntries(
      Object.entries(sheet.mapping).map(([f, i]) => [f, i === null ? null : at.get(colKey(sheet.header[i] ?? "")) ?? (i < header.length ? i : null)]),
    ) as Mapping;
  }
  const { items, products } = storeItems(storeId);
  const r = evaluate({ rows, mapping }, matcher(items, products));
  const changes = applyCosts(storeId, r.applied, new Map(items.map((i) => [i.key, i.title])));
  return {
    ...sheet,
    name,
    header,
    rows,
    mapping,
    matched: r.applied.length,
    total: r.applied.length + r.unmatched.length,
    checkedAt: new Date().toISOString(),
    ...(changes.length ? { changes, changesSeen: false } : {}),
  };
}

let running = false;
/** Em cada loja, lê outra vez as sheets com link que não são lidas há 3 dias ou mais. */
export async function recheckDueSheets() {
  if (running) return;
  running = true;
  try {
    const stores = readStoreFor<Store[]>(STORES_KEY, "main", () => [{ id: "main", name: "" }]);
    for (const store of stores.length ? stores : [{ id: "main", name: "" }]) {
      const sheets = readStoreFor<CostSheet[]>(SHEETS_KEY, store.id, () => []);
      const due = sheets.filter((s) => s.url && Date.now() - Date.parse(s.checkedAt ?? s.addedAt) >= RECHECK_DAYS * 864e5);
      if (!due.length) continue;
      const updated = new Map<string, CostSheet>();
      for (const s of due) {
        try {
          updated.set(s.id, await recheckSheet(store.id, s));
        } catch {
          // Sem acesso à sheet: tenta outra vez na próxima visita.
        }
      }
      const fresh = readStoreFor<CostSheet[]>(SHEETS_KEY, store.id, () => []);
      writeStoreFor(SHEETS_KEY, store.id, fresh.map((s) => updated.get(s.id) ?? s));
    }
  } finally {
    running = false;
  }
}
