// Sheets de custos: partes sem browser (usadas no site e na leitura diária no servidor).

import type { FeedProduct } from "./product-feed";
import { parseNumber } from "@/components/profit-sheet/format";

export const SHEETS_KEY = "fv.v2.feed.sheets";
export const COGS_KEY = "fv.v2.feed.cogs";
export const COSTS_KEY = "fv.v2.feed.costs";
export const SITE_KEY = "fv.v2.feed.site";
/** Produtos e quantidades de cada encomenda da Shopify referida nas sheets ("#GRACEWINDSOR1543" → itens). */
export const ORDER_ITEMS_KEY = "fv.v2.feed.orderItems";
export type OrderItems = Record<string, { title: string; qty: number }[]>;
/** De quantos em quantos dias as sheets com link são lidas outra vez (no site; no servidor é todos os dias). */
export const RECHECK_DAYS = 1;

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
  /** Ids dos "Refund de fornecedor" já criados na Gestão de Contas a partir desta sheet (para não voltar a criar os apagados). */
  refundIds?: string[];
};
export type ExtraCosts = { shipping?: number; fees?: number; other?: number };
export type Item = { key: string; title: string };

export const FIELDS: { key: Field; label: string; hint: string; tests: RegExp[] }[] = [
  { key: "product", label: "Produto", hint: "nome, handle ou SKU", tests: [/产品名称|品名|商品名/, /produto|product|t[ií]tulo|title|nome|name|artigo/, /handle/, /sku/] },
  { key: "cogs", label: "Custo", hint: "da linha ou por unidade", tests: [/^price$|单价|成本|采购价|^价格$/, /cog|custo|cost|compra|purchase|fornecedor|supplier|unit/, /price|pre[çc]o/] },
  { key: "qty", label: "Quantidade", hint: "opcional: divide o custo", tests: [/产品总数|数量|总数/, /qty|quantity|quantidade|qtd|units/] },
  { key: "date", label: "Data", hint: "opcional: vale a mais recente", tests: [/付款时间|下单时间|时间|日期/, /date|data|time|paid/] },
  { key: "shipping", label: "Envio", hint: "opcional", tests: [/运费/, /关税/, /envio|shipping|portes|frete|transporte/] },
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
/** Separa uma linha com vários produtos ("Produto A+Produto B"). */
const splitProducts = (id: string) => id.split("+").map((p) => p.trim()).filter(Boolean);

/**
 * Lê as linhas: uma cotação por produto (a mais recente, ou a última linha).
 * Linhas com vários produtos ("A+B+C", custo = total da encomenda): se todos menos um já têm custo
 * (desta sheet ou de leituras anteriores, em `known`), o que falta = total − os outros. Com 2 ou mais em falta, ficam em branco.
 */
/** Coluna com o número da encomenda da loja (ex.: "#GRACEWINDSOR1543"). */
export function orderColumn(header: string[], rows: string[][]) {
  const byName = header.findIndex((h) => /平台编号|order ?(name|number|no)|n\.?º encomenda|encomenda/i.test(h));
  if (byName >= 0) return byName;
  const sample = rows.slice(0, 50);
  for (let i = 0; i < header.length; i++) {
    const hits = sample.filter((r) => /^#\S+/.test(String(r[i] ?? "").trim())).length;
    if (sample.length && hits / sample.length > 0.6) return i;
  }
  return null;
}

/** Encomendas das linhas com vários produtos (para ir buscar as quantidades de cada um à Shopify). */
export function multiOrderNames(sheet: Pick<CostSheet, "rows" | "mapping" | "header">) {
  const col = orderColumn(sheet.header, sheet.rows);
  const p = sheet.mapping.product;
  if (col === null || p === null) return [];
  const names = new Set<string>();
  for (const row of sheet.rows) {
    const name = String(row[col] ?? "").trim();
    if (name.startsWith("#") && splitProducts(String(row[p] ?? "")).length > 1) names.add(name);
  }
  return [...names];
}

export type MultiRow = {
  order: string;
  date: string;
  total: number;
  /** Cada produto da linha: unidades (da Shopify, se houver) e custo por unidade (conhecido, calculado ou em falta). */
  parts: { name: string; key: string | null; units: number; cost?: number; derived?: boolean }[];
  /** "ok": todos com custo; "derived": um calculado pela diferença; "blank": 2+ em falta; "unknown": quantidades por saber. */
  status: "ok" | "derived" | "blank" | "unknown";
};

/**
 * Lê as linhas: uma cotação por produto (a mais recente, ou a última linha).
 * Linhas com vários produtos ("A+B+C", custo = total da encomenda): se todos menos um já têm custo
 * (desta sheet ou de leituras anteriores, em `known`), o que falta = (total − os outros) ÷ unidades dele.
 * As unidades de cada produto vêm da encomenda na Shopify (`orderItems`); sem isso, só quando há 1 unidade de cada.
 * Com 2 ou mais em falta, ficam em branco.
 */
export function evaluate(
  sheet: Pick<CostSheet, "rows" | "mapping"> & { header?: string[] },
  find: (v: string) => string | null,
  known: Record<string, number> = {},
  orderItems: OrderItems = {},
) {
  const latest = new Map<string, { at: number; order: number; a: Applied }>();
  const unmatched = new Set<string>();
  const multi: { row: MultiRow; at: number; order: number }[] = [];
  const orderCol = sheet.header ? orderColumn(sheet.header, sheet.rows) : null;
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
    const at = sheet.mapping.date === null ? 0 : dateValue(cell(row, "date"));
    const parts = splitProducts(id);
    if (parts.length > 1) {
      const orderName = orderCol === null ? "" : String(row[orderCol] ?? "").trim();
      const keys = parts.map((p) => {
        const k = find(p);
        if (!k) unmatched.add(p);
        return k;
      });
      // Unidades de cada produto: da encomenda na Shopify; senão 1 de cada, se a quantidade da linha bater certo.
      const shop = orderItems[orderName];
      const shopUnits = new Map<string, number>();
      for (const it of shop ?? []) {
        const k = find(it.title);
        if (k) shopUnits.set(k, (shopUnits.get(k) ?? 0) + it.qty);
      }
      const qty = sheet.mapping.qty === null ? parts.length : num(row, "qty") || parts.length;
      const seen = new Set<string>();
      const rowParts: MultiRow["parts"] = [];
      let unknown = false;
      parts.forEach((name, i) => {
        const key = keys[i];
        if (key && seen.has(key)) return;
        if (key) seen.add(key);
        const units = key && shopUnits.has(key) ? shopUnits.get(key)! : qty === parts.length ? keys.filter((k) => k === key).length || 1 : 0;
        if (!units) unknown = true;
        rowParts.push({ name, key, units });
      });
      multi.push({ row: { order: orderName, date: cell(row, "date"), total: num(row, "cogs") ?? 0, parts: rowParts, status: unknown ? "unknown" : "blank" }, at, order });
      return;
    }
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
    const prev = latest.get(key);
    if (!prev || at > prev.at || (at === prev.at && order > prev.order)) latest.set(key, { at, order, a });
  });

  // Linhas com vários produtos: calcula o único em falta (repete, porque um valor novo pode resolver outra linha).
  const derived = new Map<string, { at: number; order: number; cogs: number }>();
  const costOf = (k: string) => latest.get(k)?.a.cogs ?? known[k] ?? derived.get(k)?.cogs;
  for (let pass = 0; pass < 3; pass++) {
    let found = false;
    for (const m of multi) {
      const parts = m.row.parts;
      if (m.row.status === "unknown" || !m.row.total || parts.some((p) => p.key === null)) continue;
      const missing = parts.filter((p) => costOf(p.key!) === undefined);
      if (missing.length !== 1) continue;
      const others = parts.filter((p) => p !== missing[0]).reduce((sum, p) => sum + costOf(p.key!)! * p.units, 0);
      const value = Math.round(((m.row.total - others) / missing[0].units) * 100) / 100;
      if (value <= 0) continue;
      const prev = derived.get(missing[0].key!);
      if (!prev || m.at > prev.at || (m.at === prev.at && m.order > prev.order)) derived.set(missing[0].key!, { at: m.at, order: m.order, cogs: value });
      found = true;
    }
    if (!found) break;
  }
  const applied = [...latest.values()].map((x) => x.a);
  for (const [key, d] of derived) if (!latest.has(key)) applied.push({ key, cogs: d.cogs, extra: {} });

  // Detalhe das linhas com vários produtos (para a tabela de encomendas).
  const multiRows = multi.map(({ row }) => {
    const parts = row.parts.map((p) => {
      const fromSheet = p.key ? latest.get(p.key)?.a.cogs ?? known[p.key] : undefined;
      const d = p.key && fromSheet === undefined ? derived.get(p.key)?.cogs : undefined;
      return { ...p, cost: fromSheet ?? d, derived: d !== undefined };
    });
    const status: MultiRow["status"] = row.status === "unknown" ? "unknown" : parts.some((p) => p.cost === undefined) ? "blank" : parts.some((p) => p.derived) ? "derived" : "ok";
    return { ...row, parts, status };
  });
  return { applied, unmatched: [...unmatched], lines, multiRows };
}

export type Tab = { name: string; data: string[][] };

/** Nome de coluna para comparar (mantém letras chinesas). */
export const colKey = (h: string) => lower(h).replace(/\s+/g, " ");

export const cellText = (c: unknown) =>
  c === null || c === undefined ? "" : c instanceof Date ? c.toISOString().slice(0, 16).replace("T", " ") : String(c);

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
    // Abas com menos colunas (ex.: o fornecedor cortou as do fim) também contam, desde que
    // as colunas que têm sejam as mesmas da primeira aba.
    const own = part.header.map(colKey).filter(Boolean).length;
    if (found < Math.max(2, Math.ceil(Math.min(names.filter(Boolean).length, own) * 0.8))) continue;
    used++;
    for (const r of part.rows) rows.push(names.map((n) => (at.has(n) ? r[at.get(n)!] ?? "" : "")));
  }
  return { header, rows, used };
}

/** Junta os custos lidos aos que já existem e devolve as cotações que mudaram. */
export function mergeCosts(
  cogsIn: Record<string, number>,
  costsIn: Record<string, ExtraCosts>,
  applied: Applied[],
  titles: Map<string, string>,
) {
  const cogs = { ...cogsIn };
  const costs = { ...costsIn };
  const changes: QuoteChange[] = [];
  for (const a of applied) {
    if (a.cogs !== undefined && cogs[a.key] !== a.cogs) {
      changes.push({ key: a.key, title: titles.get(a.key) ?? a.key, from: cogs[a.key] ?? null, to: a.cogs });
      cogs[a.key] = a.cogs;
    }
    if (Object.keys(a.extra).length) costs[a.key] = { ...(costs[a.key] ?? {}), ...a.extra };
  }
  return { cogs, costs, changes };
}

/** Linhas de uma sheet com link a partir das abas lidas. */
export function linkedRows(sheet: CostSheet, tabs: Tab[]) {
  if (sheet.allTabs === false) {
    const tab = tabs.find((t) => t.name === sheet.tabName) ?? tabs[0];
    return { ...splitHeader(tab?.data ?? []), used: 1 };
  }
  return mergeTabs(tabs);
}

/** Produtos da loja (site + CSV), para ligar às linhas das sheets. */
export function itemsOf(products: FeedProduct[], site: { data: { products: { handle: string; title: string }[] } | null } | null) {
  const map = new Map<string, Item>();
  for (const p of products) map.set(p.itemGroupId || p.id, { key: p.itemGroupId || p.id, title: p.title });
  for (const p of site?.data?.products ?? []) map.set(p.handle, { key: p.handle, title: p.title });
  return [...map.values()];
}

/** Volta a aplicar uma sheet (com as abas novas, se tiver link). Não grava nada: devolve tudo atualizado. */
export function recheckWith(
  sheet: CostSheet,
  tabs: Tab[] | null,
  products: FeedProduct[],
  items: Item[],
  cogsIn: Record<string, number>,
  costsIn: Record<string, ExtraCosts>,
  orderItems: OrderItems = {},
) {
  let { header, rows } = sheet;
  let mapping = sheet.mapping;
  let name = sheet.name;
  if (tabs) {
    let used: number;
    ({ header, rows, used } = linkedRows(sheet, tabs));
    name = name.replace(/· \d+ abas$/, `· ${used} abas`);
    // As colunas escolhidas seguem o nome, caso a ordem tenha mudado.
    const at = new Map(header.map((h, i) => [colKey(h), i] as const));
    mapping = Object.fromEntries(
      Object.entries(sheet.mapping).map(([f, i]) => [f, i === null ? null : at.get(colKey(sheet.header[i] ?? "")) ?? (i < header.length ? i : null)]),
    ) as Mapping;
  }
  // Sheets guardadas antes de a coluna do custo ser reconhecida (ex.: "价格"): tenta de novo.
  if (mapping.cogs === null) {
    const g = guessMapping(header);
    const taken = new Set(Object.values(mapping).filter((i): i is number => i !== null));
    if (g.cogs !== null && !taken.has(g.cogs)) {
      mapping = { ...mapping, cogs: g.cogs };
      if (mapping.shipping === null && g.shipping !== null && !taken.has(g.shipping)) mapping.shipping = g.shipping;
    }
  }
  const r = evaluate({ rows, mapping, header }, matcher(items, products), cogsIn, orderItems);
  const { cogs, costs, changes } = mergeCosts(cogsIn, costsIn, r.applied, new Map(items.map((i) => [i.key, i.title])));
  const next: CostSheet = {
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
  return { sheet: next, cogs, costs, changes };
}

/** Link de exportação (xlsx, todas as abas) de uma Google Sheet partilhada; null se o link não for válido. */
export function sheetExportUrl(raw: string | null) {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" || url.hostname !== "docs.google.com") return null;
    const id = url.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)?.[1];
    if (!id) return null;
    return `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`;
  } catch {
    return null;
  }
}

const sameTitle = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Produtos diferentes na loja com o mesmo nome (ex.: o mesmo casaco publicado duas vezes) partilham o custo:
 * os que não têm Custo do COG ficam com o de outro com o mesmo nome.
 */
export function shareByTitle<T>(values: Record<string, T>, items: { key: string; title: string }[]): Record<string, T> {
  const groups = new Map<string, string[]>();
  for (const i of items) {
    const t = sameTitle(i.title);
    if (t) groups.set(t, [...(groups.get(t) ?? []), i.key]);
  }
  const out = { ...values };
  for (const keys of groups.values()) {
    if (keys.length < 2) continue;
    const donor = keys.find((k) => values[k] !== undefined);
    if (donor === undefined) continue;
    for (const k of keys) if (out[k] === undefined) out[k] = values[donor];
  }
  return out;
}

/** Chaves dos produtos com o mesmo nome que `key` (incluindo a própria). */
export function sameTitleKeys(key: string, items: { key: string; title: string }[]) {
  const t = sameTitle(items.find((i) => i.key === key)?.title ?? "");
  return t ? items.filter((i) => sameTitle(i.title) === t).map((i) => i.key) : [key];
}

// ---- Refunds do fornecedor dentro das sheets de custos ----
// Às vezes a sheet traz um bloco "refund": a célula "refund" e, por baixo, o nº da encomenda do fornecedor
// com o valor ao lado, até uma linha "TOTAL" ou vazia. Estas linhas não têm produto, por isso não mexem nos COGs;
// a soma de cada bloco vai para a Gestão de Contas como "Refund de fornecedor".

export const SUPPLIER_REFUNDS_KEY = "fv.v2.accounts.supplierRefunds";
export type RefundBlock = { id: string; date: string; refs: { ref: string; amount: number }[]; total: number };
export type SupplierRefundEntry = { id: string; who: string; description: string; amount: number; date: string; scope: string; done: boolean; doneAt?: string | null; status?: string };

const REFUND_HEAD = /^(refunds?|reembolsos?|退款)$/i;
const PLAIN_NUMBER = /^-?\d+(?:[.,]\d+)?$/;

export function refundBlocks(sheet: Pick<CostSheet, "rows" | "mapping">): RefundBlock[] {
  const { rows, mapping } = sheet;
  const cell = (r: string[], i: number | null) => (i === null ? "" : String(r[i] ?? "").trim());
  const blocks: RefundBlock[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (cell(rows[i], mapping.product)) continue;
    const c = rows[i].findIndex((x) => REFUND_HEAD.test(String(x ?? "").trim()));
    if (c < 0) continue;
    const refs: RefundBlock["refs"] = [];
    let j = i + 1;
    for (; j < rows.length; j++) {
      const r = rows[j];
      const ref = cell(r, c);
      if (cell(r, mapping.product) || !ref || /^total/i.test(ref) || REFUND_HEAD.test(ref)) break;
      const raw = [cell(r, c + 1), cell(r, c + 2)].find((x) => PLAIN_NUMBER.test(x));
      const amount = raw ? parseNumber(raw) : null;
      if (amount && amount > 0) refs.push({ ref, amount });
    }
    if (refs.length) {
      // Data: a da última encomenda acima do bloco.
      let date = "";
      for (let k = i - 1; k >= 0 && !date; k--) {
        const v = dateValue(cell(rows[k], mapping.date));
        if (v) date = new Date(v).toISOString().slice(0, 10);
      }
      const total = Math.round(refs.reduce((a, x) => a + x.amount, 0) * 100) / 100;
      blocks.push({ id: refs[0].ref, date, refs, total });
    }
    i = j - 1;
  }
  return blocks;
}

/**
 * Cria/atualiza na Gestão de Contas um "Refund de fornecedor" por bloco "refund" da sheet.
 * Já descontados no TOTAL da fatura do fornecedor, entram como recebidos. Os que forem apagados à mão não voltam.
 */
export function applySupplierRefunds(entries: SupplierRefundEntry[], sheet: CostSheet, storeId: string, today = new Date().toISOString().slice(0, 10)) {
  const blocks = refundBlocks(sheet);
  const seen = new Set(sheet.refundIds ?? []);
  const out = [...entries];
  let changed = false;
  for (const b of blocks) {
    const id = `sheet-${sheet.id}-${b.id}`;
    const n = b.refs.length;
    const description = `Refund de fornecedor · ${n} encomenda${n === 1 ? "" : "s"}: ${b.refs.slice(0, 6).map((r) => `${r.ref} (${r.amount.toFixed(2)})`).join(", ")}${n > 6 ? ` e mais ${n - 6}` : ""}`;
    const at = out.findIndex((e) => e.id === id);
    if (at >= 0) {
      if (out[at].amount !== b.total || out[at].description !== description) {
        out[at] = { ...out[at], amount: b.total, description };
        changed = true;
      }
    } else if (!seen.has(id)) {
      const date = b.date || today;
      out.push({ id, who: "Fornecedor", description, amount: b.total, date, scope: storeId, done: true, doneAt: date });
      changed = true;
    }
    seen.add(id);
  }
  const ids = [...seen];
  return { entries: out, changed, sheet: ids.length === (sheet.refundIds ?? []).length ? sheet : { ...sheet, refundIds: ids } };
}
