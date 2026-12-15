// Ligação SÓ DE LEITURA à Shopify (só no servidor).
// Lê, por dia: receita bruta, descontos, reembolsos, encomendas e sessões, e grava-os na Profit Sheet.
// Nunca altera nada na loja: só faz pedidos de leitura (queries), nunca mutations.

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { shareByTitle } from "./cost-sheets-core";

const API_VERSION = "2026-10";

export type ShopifyLinkRow = {
  owner_id: string;
  store_id: string;
  shop_domain: string;
  client_id: string | null;
  secret_enc: string;
  token_enc: string | null;
  token_expires_at: string | null;
  currency: string | null;
  timezone: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  auth_mode?: "credentials" | "oauth" | "token";
  refresh_enc?: string | null;
  refresh_expires_at?: string | null;
  pending?: boolean;
};

export const SCOPES = "read_orders,read_reports,read_shopify_payments_disputes";

/** Valores da Shopify de um dia (só os campos que a ligação preenche). */
export type ShopifyDay = { date: string; gross: number; discounts: number; reversals: number; orders: number; sessions: number | null; atc?: number | null; aov?: number | null; cogs?: number | null; cogsMissing?: string[]; cogsMissingOrders?: Record<string, string[]> };

// ---------- encriptação das credenciais ----------

function key() {
  const base = process.env.SHOPIFY_TOKEN_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) throw new Error("Falta configurar o servidor (SUPABASE_SERVICE_ROLE_KEY).");
  return createHash("sha256").update(`bcbase-shopify:${base}`).digest();
}

export function encrypt(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}

/** Assinatura HMAC (para o "state" da autorização por link). */
export function sign(text: string) {
  return createHmac("sha256", key()).update(text).digest("base64url");
}

export function decrypt(payload: string) {
  const [iv, tag, enc] = payload.split(".").map((p) => Buffer.from(p, "base64"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

// ---------- domínio da loja ----------

/** Aceita "loja", "loja.myshopify.com" ou o link do admin (admin.shopify.com/store/loja). */
export function normalizeShop(raw: string): string | null {
  const v = raw.trim().toLowerCase().replace(/^https?:\/\//, "");
  const admin = v.match(/^admin\.shopify\.com\/store\/([a-z0-9][a-z0-9-]*)/);
  const handle = admin ? admin[1] : v.split("/")[0].replace(/\.myshopify\.com$/, "");
  return /^[a-z0-9][a-z0-9-]{0,60}$/.test(handle) ? `${handle}.myshopify.com` : null;
}

// ---------- acesso à API ----------

export class ShopifyError extends Error {
  constructor(message: string, readonly code?: "not_permitted") {
    super(message);
  }
}

export type TokenResponse = { access_token: string; expires_in?: number; refresh_token?: string; refresh_token_expires_in?: number; scope?: string };

/** Pede um token à Shopify (código de autorização ou refresh). */
export async function requestToken(shop: string, params: Record<string, string>): Promise<{ ok: true; token: TokenResponse } | { ok: false; error: string }> {
  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<TokenResponse> & { error?: string; error_description?: string };
  if (!res.ok || !body.access_token) {
    const error = body.error_description || body.error || `erro ${res.status}`;
    console.error("shopify token", shop, res.status, error);
    return { ok: false, error };
  }
  return { ok: true, token: body as TokenResponse };
}

/** Colunas a gravar depois de receber um token. */
export function tokenColumns(t: TokenResponse) {
  const at = (s?: number) => (s ? new Date(Date.now() + s * 1000).toISOString() : null);
  return {
    token_enc: encrypt(t.access_token),
    token_expires_at: at(t.expires_in),
    ...(t.refresh_token ? { refresh_enc: encrypt(t.refresh_token), refresh_expires_at: at(t.refresh_token_expires_in) } : {}),
  };
}

/** Token para a API: o token antigo (shpat_…) ou um token de 24 h pedido com as credenciais da app. */
export async function accessToken(link: ShopifyLinkRow, db: SupabaseClient): Promise<string> {
  if (link.pending) throw new ShopifyError("Falta autorizar a app na Shopify (botão \"Autorizar na Shopify\").");
  const secret = decrypt(link.secret_enc);
  if (!link.client_id) return secret;
  // Autorização por link: token de 1 hora, renovado com o refresh token (válido 90 dias, renova-se a cada uso).
  if (link.auth_mode === "oauth") {
    if (link.token_enc && link.token_expires_at && new Date(link.token_expires_at).getTime() > Date.now() + 5 * 60_000) return decrypt(link.token_enc);
    if (!link.refresh_enc) throw new ShopifyError("Falta autorizar a app na Shopify outra vez.");
    const r = await requestToken(link.shop_domain, { client_id: link.client_id, client_secret: secret, grant_type: "refresh_token", refresh_token: decrypt(link.refresh_enc) });
    if (!r.ok) throw new ShopifyError(`A autorização da Shopify expirou (${r.error}). Volta a autorizar a app.`);
    await db.from("shopify_links").update(tokenColumns(r.token)).eq("owner_id", link.owner_id).eq("store_id", link.store_id);
    return r.token.access_token;
  }
  if (link.token_enc && link.token_expires_at && new Date(link.token_expires_at).getTime() > Date.now() + 5 * 60_000) {
    return decrypt(link.token_enc);
  }
  const res = await fetch(`https://${link.shop_domain}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: link.client_id, client_secret: secret }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !body.access_token) {
    const why = body.error_description || body.error || `erro ${res.status}`;
    console.error("shopify client_credentials", link.shop_domain, res.status, why);
    if (res.status === 401) throw new ShopifyError("Client ID ou Client secret errados.");
    // Loja fora da organização da app ou app ainda não instalada: autoriza-se por link (instala a app).
    throw new ShopifyError(`É preciso autorizar a app na loja (${why}).`, "not_permitted");
  }
  const expires = new Date(Date.now() + (body.expires_in ?? 86_399) * 1000).toISOString();
  await db.from("shopify_links").update({ token_enc: encrypt(body.access_token), token_expires_at: expires })
    .eq("owner_id", link.owner_id).eq("store_id", link.store_id);
  return body.access_token;
}

export type Gql = <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;

export function client(shop: string, token: string): Gql {
  return async <T,>(query: string, variables?: Record<string, unknown>) => {
    // Segurança: esta ligação só lê. Qualquer mutation é recusada antes de sair do servidor.
    if (/^\s*mutation\b/i.test(query)) throw new Error("Só são permitidas leituras.");
    const res = await fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(45_000),
    });
    if (res.status === 401) throw new ShopifyError("O token da Shopify já não é válido. Volta a ligar a loja.");
    if (res.status === 402 || res.status === 423) throw new ShopifyError("A loja Shopify está bloqueada ou sem plano ativo.");
    if (res.status === 404) throw new ShopifyError("Loja não encontrada. Confirma o endereço .myshopify.com.");
    const text = await res.text();
    let body: { data?: T; errors?: string | { message: string; extensions?: { code?: string } }[] } | null = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    if (!res.ok || !body) {
      const detail = typeof body?.errors === "string" ? body.errors : Array.isArray(body?.errors) ? body.errors.map((e) => e.message).join("; ") : text.slice(0, 200);
      console.error("shopify graphql", shop, res.status, detail);
      throw new ShopifyError(`A Shopify respondeu com erro ${res.status}${detail ? `: ${detail}` : ""}.`);
    }
    if (typeof body.errors === "string") throw new ShopifyError(body.errors);
    if (body.errors?.length && !body.data) {
      const msg = body.errors.map((e) => e.message).join("; ");
      if (body.errors.some((e) => e.extensions?.code === "ACCESS_DENIED") || /access denied|required access/i.test(msg)) {
        throw new ShopifyError(`Falta uma permissão na app da Shopify: ${msg}`);
      }
      throw new ShopifyError(msg);
    }
    return body.data as T;
  };
}

// ---------- leitura dos dados ----------

type QlResult = { shopifyqlQuery: { tableData: { columns: { name: string }[]; rows: Record<string, string | number | null>[] } | null; parseErrors: string[] } };

async function shopifyQl(gql: Gql, ql: string) {
  const data = await gql<QlResult>(`query($q: String!) { shopifyqlQuery(query: $q) { tableData { columns { name } rows } parseErrors } }`, { q: ql });
  const r = data.shopifyqlQuery;
  if (r.parseErrors?.length || !r.tableData) throw new ShopifyError(r.parseErrors?.join("; ") || "Relatório vazio.");
  return r.tableData.rows;
}

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const dayOf = (row: Record<string, unknown>) => String(row.day ?? "").slice(0, 10);

/** Vendas pelos relatórios da Shopify (os mesmos números do Analytics): precisa de read_reports. */
async function salesFromReports(gql: Gql, from: string, to: string) {
  const out = new Map<string, Omit<ShopifyDay, "sessions">>();
  let rows: Record<string, unknown>[];
  try {
    const range = `TIMESERIES day SINCE ${from} UNTIL ${to} ORDER BY day ASC`;
    // AOV lido da Shopify (average_order_value); se a versão não o tiver, calcula-se.
    rows = await shopifyQl(gql, `FROM sales SHOW gross_sales, discounts, returns, orders, average_order_value ${range}`)
      .catch(() => shopifyQl(gql, `FROM sales SHOW gross_sales, discounts, returns, orders ${range}`));
  } catch (e) {
    if (!(e instanceof ShopifyError) || !/orders/i.test(e.message)) throw e;
    // Versões em que "orders" não está nas vendas: contar à parte.
    rows = await shopifyQl(gql, `FROM sales SHOW gross_sales, discounts, returns TIMESERIES day SINCE ${from} UNTIL ${to} ORDER BY day ASC`);
    const counts = await shopifyQl(gql, `FROM orders SHOW orders TIMESERIES day SINCE ${from} UNTIL ${to} ORDER BY day ASC`).catch(() => []);
    const byDay = new Map(counts.map((c) => [dayOf(c), num(c.orders)]));
    rows = rows.map((r) => ({ ...r, orders: byDay.get(dayOf(r)) ?? 0 }));
  }
  const edits = await editsOfOldOrders(gql, from, to);
  for (const r of rows) {
    const date = dayOf(r);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const e = edits.get(date) ?? { gross: 0, reversals: 0 };
    out.set(date, {
      date,
      gross: round2(Math.max(0, num(r.gross_sales) - e.gross)),
      discounts: round2(Math.abs(num(r.discounts))),
      reversals: round2(Math.max(0, Math.abs(num(r.returns)) - e.reversals)),
      orders: Math.round(num(r.orders)),
      ...(r.average_order_value !== undefined && r.average_order_value !== null ? { aov: round2(num(r.average_order_value)) } : {}),
    });
  }
  return out;
}

/** Edições de encomendas de dias anteriores (ex.: trocar um produto): a Shopify regista no dia da edição
 * a venda nova como receita bruta e a antiga como devolução. Isso incha as duas colunas sem ser venda real,
 * por isso fica só a diferença. A receita líquida não muda. */
async function editsOfOldOrders(gql: Gql, from: string, to: string) {
  const out = new Map<string, { gross: number; reversals: number }>();
  const rows = await shopifyQl(gql, `FROM sales SHOW gross_sales, returns, orders GROUP BY day, order_name HAVING orders = 0 AND gross_sales > 0 SINCE ${from} UNTIL ${to} ORDER BY day ASC LIMIT 10000`).catch((e) => {
    console.error("shopify edits", e instanceof Error ? e.message : e);
    return [];
  });
  for (const r of rows) {
    const date = dayOf(r);
    const g = num(r.gross_sales);
    const ret = Math.abs(num(r.returns));
    if (g <= 0 || ret <= 0) continue; // só pares venda + devolução no mesmo dia
    // Retira o par e deixa só a diferença (na receita bruta ou nos reembolsos).
    const pair = Math.min(g, ret);
    const d = out.get(date) ?? { gross: 0, reversals: 0 };
    d.gross += pair;
    d.reversals += pair;
    out.set(date, d);
  }
  return out;
}

/** Plano B sem relatórios: soma as encomendas (read_orders). Reembolsos ficam no dia da encomenda. */
async function salesFromOrders(gql: Gql, from: string, to: string, timezone: string) {
  const out = new Map<string, Omit<ShopifyDay, "sessions">>();
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  type Page = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: {
    createdAt: string; test: boolean; cancelledAt: string | null;
    subtotalPriceSet: { shopMoney: { amount: string } } | null;
    totalDiscountsSet: { shopMoney: { amount: string } } | null;
    totalRefundedSet: { shopMoney: { amount: string } } | null;
  }[] } };
  let after: string | null = null;
  for (let page = 0; page < 200; page++) {
    const data: Page = await gql<Page>(`query($q: String!, $after: String) {
      orders(first: 250, after: $after, query: $q, sortKey: CREATED_AT) {
        pageInfo { hasNextPage endCursor }
        nodes { createdAt test cancelledAt
          subtotalPriceSet { shopMoney { amount } }
          totalDiscountsSet { shopMoney { amount } }
          totalRefundedSet { shopMoney { amount } } }
      } }`, { q: `created_at:>=${from} created_at:<=${to}T23:59:59`, after });
    for (const o of data.orders.nodes) {
      if (o.test) continue;
      const date = fmt.format(new Date(o.createdAt));
      if (date < from || date > to) continue;
      const d = out.get(date) ?? { date, gross: 0, discounts: 0, reversals: 0, orders: 0 };
      const disc = num(o.totalDiscountsSet?.shopMoney.amount);
      d.gross = round2(d.gross + num(o.subtotalPriceSet?.shopMoney.amount) + disc);
      d.discounts = round2(d.discounts + disc);
      d.reversals = round2(d.reversals + num(o.totalRefundedSet?.shopMoney.amount));
      d.orders += 1;
      out.set(date, d);
    }
    if (!data.orders.pageInfo.hasNextPage) break;
    after = data.orders.pageInfo.endCursor;
  }
  return out;
}

/** Sessões e ATC (% de sessões que adicionaram ao carrinho) de cada dia. */
async function sessionsFromReports(gql: Gql, from: string, to: string) {
  const range = `TIMESERIES day SINCE ${from} UNTIL ${to} ORDER BY day ASC`;
  let withCart = true;
  const rows = await shopifyQl(gql, `FROM sessions SHOW sessions, sessions_with_cart_additions ${range}`).catch(() => {
    withCart = false;
    return shopifyQl(gql, `FROM sessions SHOW sessions ${range}`);
  });
  return new Map(rows.map((r) => {
    const sessions = Math.round(num(r.sessions));
    const atc = withCart && sessions > 0 ? round2((num(r.sessions_with_cart_additions) / sessions) * 100) : null;
    return [dayOf(r), { sessions, atc }] as const;
  }));
}

function eachDay(from: string, to: string) {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** Câmbio para euros, por dia (taxas de referência do BCE, via frankfurter.dev).
 * Dias sem taxa (fins de semana, feriados) usam a do último dia útil antes. */
async function eurRates(currency: string, from: string, to: string): Promise<(date: string) => number> {
  const start = new Date(Date.parse(`${from}T12:00:00Z`) - 10 * 86_400_000).toISOString().slice(0, 10);
  const res = await fetch(`https://api.frankfurter.dev/v1/${start}..${to}?base=${encodeURIComponent(currency)}&symbols=EUR`, { signal: AbortSignal.timeout(15_000) });
  const body = (await res.json().catch(() => null)) as { rates?: Record<string, { EUR?: number }> } | null;
  const list = Object.entries(body?.rates ?? {})
    .map(([d, r]) => [d, r.EUR] as const)
    .filter((x): x is readonly [string, number] => typeof x[1] === "number" && x[1] > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  if (!res.ok || !list.length) throw new ShopifyError(`Não consegui obter o câmbio ${currency} → EUR. Nada foi gravado; tenta outra vez mais tarde.`);
  return (date: string) => {
    let rate = list[0][1];
    for (const [d, r] of list) if (d <= date) rate = r;
    return rate;
  };
}

// ---------- COGS por dia: encomendas × custos do Product Feed ----------

const feedKey = (storeId: string, k: string) => (storeId === "main" ? `fv.v2.feed.${k}` : `fv.v2.s.${storeId}.feed.${k}`);
const normTitle = (t: string) => t.toLowerCase().replace(/\s+/g, " ").replace(/[–—]/g, "-").trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type CogsDay = { cogs: number; units: number; missingUnits: number; missing: Set<string>; orders: Map<string, Set<string>> };
export type CogsResult = { byDay: Map<string, CogsDay>; missing: string[] };

type OrdersPage = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: {
  name?: string; createdAt: string; test: boolean; cancelledAt: string | null; edited?: boolean;
  lineItems: { nodes: { title: string; quantity: number; currentQuantity?: number | null; product?: { handle: string } | null }[] };
}[] } };

/**
 * Lê as encomendas de cada dia e soma o custo dos produtos vendidos (Custo do COG + envio + outros,
 * por unidade, como no Product Feed). Os produtos encontram-se pelo handle ou, sem ele, pelo nome.
 * Devolve null se a loja ainda não tiver custos no Product Feed.
 */
/** Reembolsos reais: dinheiro devolvido a clientes, no dia em que o reembolso foi feito (fuso da loja).
 * Conta as transações de reembolso concluídas e as ainda pendentes no banco; as falhadas não contam.
 * Edições e cancelamentos sem dinheiro devolvido não têm transação, por isso não contam. */
async function refundsByDay(gql: Gql, from: string, to: string, timezone: string) {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const since = new Date(Date.parse(`${from}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  type Page = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { test: boolean; refunds: { createdAt: string; transactions: { nodes: { kind: string; status: string; amountSet: { shopMoney: { amount: string } } | null }[] } }[] }[] } };
  const out = new Map<string, number>();
  let after: string | null = null;
  let retries = 0;
  for (let page = 0; page < 400; page++) {
    let data: Page;
    try {
      data = await gql<Page>(`query($q: String!, $after: String) {
        orders(first: 100, after: $after, query: $q, sortKey: UPDATED_AT) {
          pageInfo { hasNextPage endCursor }
          nodes { test refunds(first: 20) { createdAt transactions(first: 10) { nodes { kind status amountSet { shopMoney { amount } } } } } }
        } }`, { q: `updated_at:>=${since}`, after });
    } catch (e) {
      if (/throttl/i.test(e instanceof Error ? e.message : "") && retries++ < 20) {
        await sleep(2000);
        page--;
        continue;
      }
      throw e;
    }
    for (const o of data.orders.nodes) {
      if (o.test) continue;
      for (const r of o.refunds ?? []) {
        const amount = (r.transactions?.nodes ?? [])
          .filter((t) => t.kind === "REFUND" && (t.status === "SUCCESS" || t.status === "PENDING"))
          .reduce((sum, t) => sum + num(t.amountSet?.shopMoney.amount), 0);
        if (amount <= 0) continue;
        const date = fmt.format(new Date(r.createdAt));
        if (date < from || date > to) continue;
        out.set(date, round2((out.get(date) ?? 0) + amount));
      }
    }
    if (!data.orders.pageInfo.hasNextPage) break;
    after = data.orders.pageInfo.endCursor;
  }
  return out;
}

async function cogsFromOrders(gql: Gql, db: SupabaseClient, link: ShopifyLinkRow, from: string, to: string, timezone: string): Promise<CogsResult | null> {
  const { data } = await db.from("user_data").select("key, value").eq("user_id", link.owner_id)
    .in("key", ["cogs", "costs", "site"].map((k) => feedKey(link.store_id, k)));
  const get = (k: string) => (data ?? []).find((r) => r.key === feedKey(link.store_id, k))?.value;
  const site = get("site") as { data?: { products?: { handle: string; title: string }[] } } | undefined;
  // Produtos com o mesmo nome partilham o custo.
  const named = (site?.data?.products ?? []).map((p) => ({ key: p.handle, title: p.title }));
  const cogs = shareByTitle((get("cogs") ?? {}) as Record<string, number>, named);
  if (!Object.keys(cogs).length) return null;
  const extra = shareByTitle((get("costs") ?? {}) as Record<string, { shipping?: number; other?: number }>, named);
  const byTitle = new Map((site?.data?.products ?? []).map((p) => [normTitle(p.title), p.handle]));
  // Produtos que saíram do site (ex.: passados a rascunho) continuam com custo guardado pelo handle.
  // Sem acesso ao produto na encomenda, liga-se o nome da linha ao handle (o handle é o nome em minúsculas com hífenes).
  const handleKey = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’]/g, "").replace(/&/g, " and ").split(/[^a-z0-9]+/).filter((w) => w && w !== "and").join("-");
  const byHandleKey = new Map<string, string>();
  for (const h of Object.keys(cogs)) if (!byHandleKey.has(handleKey(h))) byHandleKey.set(handleKey(h), h);
  const handleFor = (title: string) => byTitle.get(normTitle(title)) ?? byHandleKey.get(handleKey(title));
  const unitCost = (handle: string | undefined) => {
    if (!handle || cogs[handle] === undefined) return null;
    const e = extra[handle] ?? {};
    return cogs[handle] + (e.shipping ?? 0) + (e.other ?? 0);
  };

  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const pad = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const q = `created_at:>=${pad(from, -1)} created_at:<=${pad(to, 1)}`;
  const byDay = new Map<string, CogsDay>();
  const missing = new Set<string>();
  let withProduct = true;
  let after: string | null = null;
  let retries = 0;

  for (let page = 0; page < 400; page++) {
    const query = `query($q: String!, $after: String) {
      orders(first: 25, after: $after, query: $q, sortKey: CREATED_AT) {
        pageInfo { hasNextPage endCursor }
        nodes { name createdAt test cancelledAt edited lineItems(first: 25) { nodes { title quantity currentQuantity ${withProduct ? "product { handle }" : ""} } } }
      } }`;
    let res: OrdersPage;
    try {
      res = await gql<OrdersPage>(query, { q, after });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (/throttl/i.test(msg) && retries++ < 20) {
        await sleep(2000);
        page--;
        continue;
      }
      // Sem acesso aos produtos (read_products): encontra-os só pelo nome.
      if (withProduct && /permiss|access/i.test(msg)) {
        withProduct = false;
        page--;
        continue;
      }
      throw e;
    }
    for (const o of res.orders.nodes) {
      if (o.test) continue;
      const date = fmt.format(new Date(o.createdAt));
      // Encomendas canceladas mantêm o COGS (o produto já foi pago ao fornecedor), exceto
      // as canceladas no próprio dia, que também saem do bruto.
      const cancelled = !!o.cancelledAt;
      if (cancelled && fmt.format(new Date(o.cancelledAt as string)) === date) continue;
      if (date < from || date > to) continue;
      const d = byDay.get(date) ?? { cogs: 0, units: 0, missingUnits: 0, missing: new Set<string>(), orders: new Map<string, Set<string>>() };
      for (const li of o.lineItems.nodes) {
        // Encomendas reembolsadas ou canceladas mantêm o COGS (quantidade original). Só nas editadas
        // se usa a quantidade atual, para não contar produtos tirados ou trocados na edição.
        const qty = o.edited && !cancelled ? li.currentQuantity ?? li.quantity : li.quantity;
        if (qty <= 0) continue;
        const handle = li.product?.handle ?? handleFor(li.title);
        const cost = unitCost(handle) ?? unitCost(handleFor(li.title));
        d.units += qty;
        if (cost === null) {
          d.missingUnits += qty;
          d.missing.add(li.title);
          if (o.name) d.orders.set(li.title, (d.orders.get(li.title) ?? new Set<string>()).add(o.name));
          missing.add(li.title);
        } else d.cogs = round2(d.cogs + cost * qty);
      }
      byDay.set(date, d);
    }
    if (!res.orders.pageInfo.hasNextPage) break;
    after = res.orders.pageInfo.endCursor;
  }
  return { byDay, missing: [...missing].sort() };
}

export type FetchResult = { days: ShopifyDay[]; source: "reports" | "orders"; sessions: boolean; currency: string | null; timezone: string; converted: string | null; cogs: { days: number; missing: string[] } | null };

/** Vai buscar os dias [from, to] (datas no fuso da loja). Só leitura. */
export async function fetchShopifyDays(link: ShopifyLinkRow, db: SupabaseClient, from: string, to: string): Promise<FetchResult> {
  const gql = client(link.shop_domain, await accessToken(link, db));
  const shop = await gql<{ shop: { ianaTimezone: string; currencyCode: string } }>(`{ shop { ianaTimezone currencyCode } }`);
  const timezone = shop.shop.ianaTimezone || "UTC";

  let source: FetchResult["source"] = "reports";
  let sales: Map<string, Omit<ShopifyDay, "sessions">>;
  try {
    sales = await salesFromReports(gql, from, to);
  } catch (e) {
    if (!(e instanceof ShopifyError)) throw e;
    source = "orders";
    sales = await salesFromOrders(gql, from, to, timezone);
  }
  const sessions = await sessionsFromReports(gql, from, to).catch(() => null);
  // Reembolsos = só o dinheiro devolvido a clientes (não edições de encomendas).
  const refunds = await refundsByDay(gql, from, to, timezone).catch((e) => {
    console.error("shopify refunds", link.shop_domain, e instanceof Error ? e.message : e);
    return null;
  });
  if (refunds) for (const date of eachDay(from, to)) {
    const d = sales.get(date);
    if (d) d.reversals = refunds.get(date) ?? 0;
    else if (refunds.has(date)) sales.set(date, { date, gross: 0, discounts: 0, reversals: refunds.get(date)!, orders: 0 });
  }

  const days = eachDay(from, to).map((date) => ({
    ...(sales.get(date) ?? { date, gross: 0, discounts: 0, reversals: 0, orders: 0 }),
    sessions: sessions ? (sessions.get(date)?.sessions ?? 0) : null,
    atc: sessions ? (sessions.get(date)?.atc ?? null) : null,
  }));
  // A Profit Sheet é sempre em euros: converte com o câmbio de cada dia.
  const currency = (shop.shop.currencyCode ?? "EUR").toUpperCase();
  let out = days;
  if (currency !== "EUR") {
    const rateOn = await eurRates(currency, from, to);
    out = days.map((d) => {
      const r = rateOn(d.date);
      return { ...d, gross: round2(d.gross * r), discounts: round2(d.discounts * r), reversals: round2(d.reversals * r), ...(typeof d.aov === "number" ? { aov: round2(d.aov * r) } : {}) };
    });
  }
  // COGS: custos do Product Feed (em euros, como lá aparecem) × produtos vendidos em cada dia.
  // Se falhar, o resto da sincronização continua e o COGS fica como estava.
  const cogs = await cogsFromOrders(gql, db, link, from, to, timezone).catch((e) => {
    console.error("shopify cogs", link.shop_domain, e instanceof Error ? e.message : e);
    return null;
  });
  if (cogs) out = out.map((d) => {
    const c = cogs.byDay.get(d.date);
    return { ...d, cogs: c?.cogs ?? 0, cogsMissing: c ? [...c.missing].sort() : [], cogsMissingOrders: c ? Object.fromEntries([...c.orders].map(([t, s]) => [t, [...s].sort()])) : {} };
  });
  return {
    days: out, source, sessions: sessions !== null, currency, timezone, converted: currency !== "EUR" ? currency : null,
    cogs: cogs ? { days: cogs.byDay.size, missing: cogs.missing } : null,
  };
}

/** Testa a ligação (sem gravar nada na Profit Sheet). */
export async function testShopify(link: ShopifyLinkRow, db: SupabaseClient) {
  const gql = client(link.shop_domain, await accessToken(link, db));
  const data = await gql<{ shop: { name: string; ianaTimezone: string; currencyCode: string } }>(`{ shop { name ianaTimezone currencyCode } }`);
  return data.shop;
}

// ---------- gravar na Profit Sheet ----------

const monthKey = (storeId: string, ym: string) => (storeId === "main" ? `fv.v2.ps.${ym}` : `fv.v2.s.${storeId}.ps.${ym}`);

function blankMonth(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  const len = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: len }, (_, i) => ({
    date: `${ym}-${String(i + 1).padStart(2, "0")}`,
    gross: null, discounts: null, reversals: null, orders: null, aov: null, cogs: null,
    adsMeta: null, adsGoogle: null, txFee: null, sessions: null, atc: null, checkout: null, cvr: null, note: "",
  }));
}

/** Valores de um dia a gravar (só os campos indicados mudam). */
export type DayPatch = { date: string; cogsMissing?: string[]; cogsMissingOrders?: Record<string, string[]> } & Partial<Record<"gross" | "discounts" | "reversals" | "orders" | "aov" | "sessions" | "atc" | "cogs", number>>;

/** Preenche só os campos indicados; COGS, anúncios, notas, etc. ficam como estão. */
export async function writeDays(db: SupabaseClient, ownerId: string, storeId: string, days: DayPatch[]) {
  const byMonth = new Map<string, DayPatch[]>();
  for (const d of days) {
    const ym = d.date.slice(0, 7);
    byMonth.set(ym, [...(byMonth.get(ym) ?? []), d]);
  }
  const keys = [...byMonth.keys()].map((ym) => monthKey(storeId, ym));
  const { data, error } = await db.from("user_data").select("key, value").eq("user_id", ownerId).in("key", keys);
  if (error) throw new Error(error.message);
  const current = new Map((data ?? []).map((r) => [r.key as string, r.value as Record<string, unknown>[]]));

  const rows = [...byMonth].map(([ym, list]) => {
    const k = monthKey(storeId, ym);
    const base = Array.isArray(current.get(k)) ? current.get(k)! : blankMonth(ym);
    const patch = new Map(list.map((d) => [d.date, d]));
    const value = base.map((day) => {
      const p = patch.get(String(day.date));
      return p ? { ...day, ...p } : day;
    });
    return { user_id: ownerId, key: k, value, updated_at: new Date().toISOString() };
  });
  if (rows.length) {
    const { error: upErr } = await db.from("user_data").upsert(rows, { onConflict: "user_id,key" });
    if (upErr) throw new Error(upErr.message);
  }
  return rows.length;
}

/** AOV como a Shopify: (bruta − descontos) ÷ encomendas. */
export const aovOf = (gross: number, discounts: number, orders: number) => (orders > 0 ? Math.round(((gross - discounts) / orders) * 100) / 100 : undefined);

export const toPatch = (d: ShopifyDay): DayPatch => {
  const aov = typeof d.aov === "number" ? (d.orders > 0 ? d.aov : undefined) : aovOf(d.gross, d.discounts, d.orders);
  return {
    date: d.date, gross: d.gross, discounts: d.discounts, reversals: d.reversals, orders: d.orders,
    ...(aov !== undefined ? { aov } : {}), ...(d.sessions !== null ? { sessions: d.sessions } : {}),
    ...(d.atc !== undefined && d.atc !== null ? { atc: d.atc } : {}),
    ...(d.cogs !== undefined && d.cogs !== null ? { cogs: d.cogs, cogsMissing: d.cogsMissing ?? [], cogsMissingOrders: d.cogsMissingOrders ?? {} } : {}),
  };
};

/** Busca + grava + regista o resultado na ligação. */
export async function syncLink(db: SupabaseClient, link: ShopifyLinkRow, from: string, to: string) {
  const save = (patch: Record<string, unknown>) =>
    db.from("shopify_links").update(patch).eq("owner_id", link.owner_id).eq("store_id", link.store_id);
  try {
    const result = await fetchShopifyDays(link, db, from, to);
    await writeDays(db, link.owner_id, link.store_id, result.days.map(toPatch));
    await save({ last_synced_at: new Date().toISOString(), last_error: null, currency: result.currency, timezone: result.timezone });
    return result;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await save({ last_error: msg.slice(0, 500) });
    throw e;
  }
}

/** Último dia completo (ontem) no fuso da loja: um dia só é preenchido depois de acabar. */
export function lastFullDay(timezone: string | null) {
  return new Date(Date.parse(`${todayIn(timezone)}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** Hoje no fuso da loja (YYYY-MM-DD). */
export function todayIn(timezone: string | null) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone || "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Produtos e quantidades de encomendas pelo número ("#GRACEWINDSOR1543"). Só leitura. */
export async function fetchOrderItems(link: ShopifyLinkRow, db: SupabaseClient, names: string[]) {
  const gql = client(link.shop_domain, await accessToken(link, db));
  const out: Record<string, { title: string; qty: number }[]> = {};
  type Page = { orders: { nodes: { name: string; lineItems: { nodes: { title: string; quantity: number; currentQuantity?: number | null }[] } }[] } };
  for (let i = 0; i < names.length; i += 25) {
    const batch = names.slice(i, i + 25);
    const q = batch.map((n) => `name:${JSON.stringify(n)}`).join(" OR ");
    let data: Page | null = null;
    for (let attempt = 0; attempt < 10 && !data; attempt++) {
      try {
        data = await gql<Page>(`query($q: String!) { orders(first: 25, query: $q) { nodes { name lineItems(first: 50) { nodes { title quantity currentQuantity } } } } }`, { q });
      } catch (e) {
        if (!/throttl/i.test(e instanceof Error ? e.message : "")) throw e;
        await sleep(2000);
      }
    }
    for (const o of data?.orders.nodes ?? []) {
      // Quantidades atuais (sem os itens tirados por edição da encomenda).
      out[o.name] = o.lineItems.nodes.map((li) => ({ title: li.title, qty: li.currentQuantity ?? li.quantity })).filter((li) => li.qty > 0);
    }
  }
  return out;
}

export type RefundLine = { title: string; qty: number; amount: number };
export type RefundDetail = {
  id: string;
  order: string;
  date: string;
  amount: number;
  orderTotal: number;
  full: boolean;
  note: string;
  restocked: boolean;
  lines: RefundLine[];
};

/**
 * Reembolsos feitos aos clientes entre `from` e `to` (dia da loja), com os produtos a que dizem respeito.
 * Só leitura. Conta transações REFUND com estado SUCCESS ou PENDING (como na Profit Sheet).
 * Um reembolso sem produtos (só valor) é repartido pelos produtos da encomenda, em proporção ao preço.
 */
export async function fetchRefundDetails(link: ShopifyLinkRow, db: SupabaseClient, from: string, to: string) {
  const gql = client(link.shop_domain, await accessToken(link, db));
  const shop = await gql<{ shop: { ianaTimezone: string; currencyCode: string } }>(`{ shop { ianaTimezone currencyCode } }`);
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: shop.shop.ianaTimezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const since = new Date(Date.parse(`${from}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  type Money = { shopMoney: { amount: string } } | null;
  const retry = async <T,>(run: () => Promise<T>) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await run();
      } catch (e) {
        if (!/throttl/i.test(e instanceof Error ? e.message : "") || attempt >= 30) throw e;
        await sleep(2000);
      }
    }
  };
  const refundedAmount = (r: { transactions: { nodes: { kind: string; status: string; amountSet: Money }[] } }) =>
    round2((r.transactions?.nodes ?? [])
      .filter((t) => t.kind === "REFUND" && (t.status === "SUCCESS" || t.status === "PENDING"))
      .reduce((sum, t) => sum + num(t.amountSet?.shopMoney.amount), 0));

  // 1) Encomendas com reembolsos no período (consulta leve, como na Profit Sheet).
  type Light = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { id: string; test: boolean; refunds: { createdAt: string; transactions: { nodes: { kind: string; status: string; amountSet: Money }[] } }[] }[] } };
  const ids: string[] = [];
  let after: string | null = null;
  for (let page = 0; page < 400; page++) {
    const data: Light = await retry(() => gql<Light>(`query($q: String!, $after: String) {
      orders(first: 100, after: $after, query: $q, sortKey: UPDATED_AT) {
        pageInfo { hasNextPage endCursor }
        nodes { id test refunds(first: 20) { createdAt transactions(first: 10) { nodes { kind status amountSet { shopMoney { amount } } } } } }
      } }`, { q: `updated_at:>=${since}`, after }));
    for (const o of data.orders.nodes) {
      if (o.test) continue;
      if ((o.refunds ?? []).some((r) => { const d = fmt.format(new Date(r.createdAt)); return d >= from && d <= to && refundedAmount(r) > 0; })) ids.push(o.id);
    }
    if (!data.orders.pageInfo.hasNextPage) break;
    after = data.orders.pageInfo.endCursor;
  }

  // 2) Detalhe dessas encomendas: produtos reembolsados e nota.
  type Full = { nodes: ({
    name: string; totalPriceSet: Money;
    lineItems: { nodes: { title: string; originalTotalSet: Money }[] };
    refunds: { id: string; createdAt: string; note: string | null;
      transactions: { nodes: { kind: string; status: string; amountSet: Money }[] };
      refundLineItems: { nodes: { quantity: number; restockType: string; subtotalSet: Money; lineItem: { title: string } }[] } }[];
  } | null)[] };
  const out: RefundDetail[] = [];
  for (let i = 0; i < ids.length; i += 10) {
    const batch = ids.slice(i, i + 10);
    const data = await retry(() => gql<Full>(`query($ids: [ID!]!) { nodes(ids: $ids) { ... on Order {
      name totalPriceSet { shopMoney { amount } }
      lineItems(first: 20) { nodes { title originalTotalSet { shopMoney { amount } } } }
      refunds(first: 10) { id createdAt note
        transactions(first: 5) { nodes { kind status amountSet { shopMoney { amount } } } }
        refundLineItems(first: 20) { nodes { quantity restockType subtotalSet { shopMoney { amount } } lineItem { title } } } } } } }`, { ids: batch }));
    for (const o of data.nodes) {
      if (!o) continue;
      const orderTotal = num(o.totalPriceSet?.shopMoney.amount);
      for (const r of o.refunds ?? []) {
        const amount = refundedAmount(r);
        if (amount <= 0) continue;
        const date = fmt.format(new Date(r.createdAt));
        if (date < from || date > to) continue;
        const items = r.refundLineItems?.nodes ?? [];
        // O valor reembolsado é repartido pelos produtos devolvidos; sem produtos, por todos os da encomenda (pelo preço).
        const parts = items.length
          ? items.map((li) => ({ title: li.lineItem.title, qty: li.quantity, w: num(li.subtotalSet?.shopMoney.amount) }))
          : o.lineItems.nodes.map((li) => ({ title: li.title, qty: 0, w: num(li.originalTotalSet?.shopMoney.amount) }));
        const base = parts.reduce((s, x) => s + x.w, 0);
        out.push({
          id: r.id, order: o.name, date, amount, orderTotal,
          full: orderTotal > 0 && amount >= orderTotal - 0.01,
          note: (r.note ?? "").trim(),
          restocked: items.some((li) => li.restockType && li.restockType !== "NO_RESTOCK"),
          lines: parts.map((x) => ({ title: x.title, qty: x.qty, amount: round2(base > 0 ? (x.w / base) * amount : amount / Math.max(1, parts.length)) })),
        });
      }
    }
  }
  out.sort((a, b) => b.date.localeCompare(a.date) || b.order.localeCompare(a.order));
  // Total de encomendas feitas no período (para comparar com o nº de reembolsos).
  const count = await retry(() => gql<{ ordersCount: { count: number } | null }>(
    `query($q: String!) { ordersCount(query: $q, limit: null) { count } }`, { q: `created_at:>=${from} created_at:<=${to}` })).catch(() => null);
  return { refunds: out, currency: (shop.shop.currencyCode ?? "EUR").toUpperCase(), orders: count?.ordersCount?.count ?? null };
}

export type ProductCountrySale = { title: string; country: string; sales: number; orders: number; units: number };

/** Vendas líquidas por produto e país de faturação num período (relatórios da Shopify, só leitura). */
export async function fetchProductSalesByCountry(link: ShopifyLinkRow, db: SupabaseClient, from: string, to: string) {
  const gql = client(link.shop_domain, await accessToken(link, db));
  const shop = await gql<{ shop: { currencyCode: string } }>(`{ shop { currencyCode } }`);
  let rows: Record<string, string | number | null>[] = [];
  for (let attempt = 0; ; attempt++) {
    try {
      rows = await shopifyQl(gql, `FROM sales SHOW net_sales, orders, net_items_sold GROUP BY product_title, billing_country SINCE ${from} UNTIL ${to} ORDER BY net_sales DESC LIMIT 5000`);
      break;
    } catch (e) {
      if (!/throttl/i.test(e instanceof Error ? e.message : "") || attempt >= 10) throw e;
      await sleep(2000);
    }
  }
  const sales: ProductCountrySale[] = rows
    .filter((r) => r.product_title)
    .map((r) => ({ title: String(r.product_title), country: String(r.billing_country || "Sem país"), sales: round2(num(r.net_sales)), orders: num(r.orders), units: num(r.net_items_sold) }))
    .filter((r) => r.sales > 0 || r.units > 0);
  return { sales, currency: (shop.shop.currencyCode ?? "EUR").toUpperCase() };
}

/** Moeda e plano Shopify da loja ligada (só leitura). */
export async function fetchShopInfo(link: ShopifyLinkRow, db: SupabaseClient) {
  const gql = client(link.shop_domain, await accessToken(link, db));
  type Info = { shop: { currencyCode: string; plan: { publicDisplayName?: string | null; shopifyPlus?: boolean } | null } };
  let data: Info;
  try {
    data = await gql<Info>(`{ shop { currencyCode plan { publicDisplayName shopifyPlus } } }`);
  } catch {
    // Versões antigas da API não têm publicDisplayName.
    data = await gql<Info>(`{ shop { currencyCode plan { shopifyPlus } } }`);
  }
  return { currency: (data.shop.currencyCode ?? "EUR").toUpperCase(), plan: data.shop.plan?.publicDisplayName ?? null, plus: !!data.shop.plan?.shopifyPlus };
}

export type TopProduct = { title: string; sales: number; units: number; orders: number };

/** Produtos mais vendidos num período (vendas líquidas, já em euros). Só leitura. */
export async function fetchTopProducts(link: ShopifyLinkRow, db: SupabaseClient, from: string, to: string) {
  const gql = client(link.shop_domain, await accessToken(link, db));
  const shop = await gql<{ shop: { currencyCode: string } }>(`{ shop { currencyCode } }`);
  const currency = (shop.shop.currencyCode ?? "EUR").toUpperCase();
  let rows: Record<string, string | number | null>[] = [];
  for (let attempt = 0; ; attempt++) {
    try {
      rows = await shopifyQl(gql, `FROM sales SHOW net_sales, net_items_sold, orders GROUP BY product_title SINCE ${from} UNTIL ${to} ORDER BY net_items_sold DESC LIMIT 100`);
      break;
    } catch (e) {
      if (!/throttl/i.test(e instanceof Error ? e.message : "") || attempt >= 10) throw e;
      await sleep(2000);
    }
  }
  const rate = currency === "EUR" ? 1 : (await eurRates(currency, from, to))(to);
  const products: TopProduct[] = rows
    .filter((r) => r.product_title && num(r.net_items_sold) > 0)
    .map((r) => ({ title: String(r.product_title), sales: round2(num(r.net_sales) * rate), units: num(r.net_items_sold), orders: num(r.orders) }));
  return { products, converted: currency !== "EUR" ? currency : null };
}
