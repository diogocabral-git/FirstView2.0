// Leitura de métricas da loja. TUDO aqui é só leitura:
// - a app só pede permissões read_* (ver shopify.app.toml);
// - readOnlyGraphql recusa qualquer "mutation" antes de chegar à Shopify.

import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import { eachDay, type DateRange, type PeriodRanges } from "./periods";

type Admin = AdminApiContext;

export async function readOnlyGraphql<T = unknown>(
  admin: Admin,
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const body = query.replace(/#graphql/g, "").replace(/#[^\n]*/g, "").trim();
  if (/^mutation\b/i.test(body) || /\bmutation\s*[({]/i.test(body)) {
    throw new Error("Esta app é só de leitura: mutations não são permitidas.");
  }
  const response = await admin.graphql(query, variables ? { variables } : undefined);
  const json = (await response.json()) as { data?: T; errors?: unknown };
  if (json.errors) {
    throw new Error(`Erro da API Shopify: ${JSON.stringify(json.errors)}`);
  }
  return json.data as T;
}

// ---------- ShopifyQL ----------

type Row = Record<string, string | null>;

interface ShopifyqlResult {
  rows: Row[];
  error?: string;
}

const SHOPIFYQL_QUERY = `#graphql
  query FirstViewShopifyql($q: String!) {
    shopifyqlQuery(query: $q) {
      tableData {
        columns { name dataType }
        rows
      }
      parseErrors
    }
  }`;

async function shopifyql(admin: Admin, q: string): Promise<ShopifyqlResult> {
  try {
    const data = await readOnlyGraphql<{
      shopifyqlQuery: {
        tableData: { rows: Row[] } | null;
        parseErrors: string[];
      } | null;
    }>(admin, SHOPIFYQL_QUERY, { q });
    const res = data.shopifyqlQuery;
    if (!res) return { rows: [], error: "Sem resposta do ShopifyQL." };
    if (res.parseErrors?.length) return { rows: [], error: res.parseErrors.join("; ") };
    return { rows: res.tableData?.rows ?? [] };
  } catch (e) {
    return { rows: [], error: e instanceof Error ? e.message : String(e) };
  }
}

const num = (v: string | null | undefined) => {
  const n = Number.parseFloat(v ?? "");
  return Number.isFinite(n) ? n : 0;
};

const during = (r: DateRange) => `SINCE ${r.since} UNTIL ${r.until}`;

// ---------- Métricas ----------

const SALES_FIELDS =
  "total_sales, net_sales, gross_sales, discounts, sales_reversals, orders, average_order_value";
const SESSION_FIELDS =
  "sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout";

export interface Totals {
  totalSales: number;
  netSales: number;
  grossSales: number;
  discounts: number; // valor negativo na Shopify
  refunds: number; // sales_reversals (valor negativo)
  orders: number;
  aov: number;
  sessions: number;
  cartSessions: number;
  checkoutSessions: number;
  convertedSessions: number;
  cvr: number | null; // 0..1
  atcRate: number | null;
  checkoutRate: number | null;
}

export interface DayRow {
  day: string;
  totalSales: number;
  orders: number;
  aov: number;
  sessions: number;
  cvr: number | null;
}

export interface TopProduct {
  title: string;
  units: number;
  sales: number;
}

export interface Dashboard {
  shopName: string;
  currency: string;
  timezone: string;
  ranges: PeriodRanges;
  current: Totals;
  previous: Totals;
  days: DayRow[];
  topProducts: TopProduct[];
  errors: string[];
}

function ratio(a: number, b: number): number | null {
  return b > 0 ? a / b : null;
}

function buildTotals(sales: Row | undefined, sessions: Row | undefined): Totals {
  const orders = num(sales?.orders);
  const s = num(sessions?.sessions);
  const cart = num(sessions?.sessions_with_cart_additions);
  const checkout = num(sessions?.sessions_that_reached_checkout);
  const converted = num(sessions?.sessions_that_completed_checkout);
  return {
    totalSales: num(sales?.total_sales),
    netSales: num(sales?.net_sales),
    grossSales: num(sales?.gross_sales),
    discounts: num(sales?.discounts),
    refunds: num(sales?.sales_reversals),
    orders,
    aov: num(sales?.average_order_value),
    sessions: s,
    cartSessions: cart,
    checkoutSessions: checkout,
    convertedSessions: converted,
    cvr: ratio(converted, s),
    atcRate: ratio(cart, s),
    checkoutRate: ratio(checkout, s),
  };
}

/** Sessões só de humanos (como no Analytics da Shopify); se o filtro falhar, tenta sem ele. */
async function sessionsQuery(admin: Admin, tail: string): Promise<ShopifyqlResult> {
  const human = await shopifyql(
    admin,
    `FROM sessions SHOW ${SESSION_FIELDS} WHERE human_or_bot_session = 'human' ${tail}`,
  );
  if (!human.error) return human;
  return shopifyql(admin, `FROM sessions SHOW ${SESSION_FIELDS} ${tail}`);
}

export async function getShopInfo(admin: Admin) {
  const data = await readOnlyGraphql<{
    shop: { name: string; currencyCode: string; ianaTimezone: string };
  }>(admin, `#graphql
    query FirstViewShop { shop { name currencyCode ianaTimezone } }`);
  return data.shop;
}

export async function getDashboard(
  admin: Admin,
  shop: { name: string; currencyCode: string; ianaTimezone: string },
  ranges: PeriodRanges,
): Promise<Dashboard> {
  const { current, previous } = ranges;

  const [
    salesNow,
    salesPrev,
    sessNow,
    sessPrev,
    salesDaily,
    sessDaily,
    products,
  ] = await Promise.all([
    shopifyql(admin, `FROM sales SHOW ${SALES_FIELDS} ${during(current)}`),
    shopifyql(admin, `FROM sales SHOW ${SALES_FIELDS} ${during(previous)}`),
    sessionsQuery(admin, during(current)),
    sessionsQuery(admin, during(previous)),
    shopifyql(
      admin,
      `FROM sales SHOW total_sales, orders, average_order_value TIMESERIES day ${during(current)} ORDER BY day ASC`,
    ),
    sessionsQuery(admin, `TIMESERIES day ${during(current)} ORDER BY day ASC`),
    shopifyql(
      admin,
      `FROM sales SHOW net_items_sold, total_sales GROUP BY product_title ${during(current)} ORDER BY total_sales DESC LIMIT 10`,
    ),
  ]);

  const errors = [
    ["Vendas", salesNow.error],
    ["Vendas (período anterior)", salesPrev.error],
    ["Sessões", sessNow.error],
    ["Sessões (período anterior)", sessPrev.error],
    ["Vendas por dia", salesDaily.error],
    ["Sessões por dia", sessDaily.error],
    ["Top produtos", products.error],
  ]
    .filter(([, e]) => e)
    .map(([what, e]) => `${what}: ${e}`);

  const dayKey = (r: Row) => (r.day ?? "").slice(0, 10);
  const salesByDay = new Map(salesDaily.rows.map((r) => [dayKey(r), r]));
  const sessByDay = new Map(sessDaily.rows.map((r) => [dayKey(r), r]));

  const days: DayRow[] = eachDay(current).map((day) => {
    const s = salesByDay.get(day);
    const x = sessByDay.get(day);
    const sessions = num(x?.sessions);
    return {
      day,
      totalSales: num(s?.total_sales),
      orders: num(s?.orders),
      aov: num(s?.average_order_value),
      sessions,
      cvr: ratio(num(x?.sessions_that_completed_checkout), sessions),
    };
  });

  return {
    shopName: shop.name,
    currency: shop.currencyCode,
    timezone: shop.ianaTimezone,
    ranges,
    current: buildTotals(salesNow.rows[0], sessNow.rows[0]),
    previous: buildTotals(salesPrev.rows[0], sessPrev.rows[0]),
    days,
    topProducts: products.rows.map((r) => ({
      title: r.product_title ?? "(sem nome)",
      units: num(r.net_items_sold),
      sales: num(r.total_sales),
    })),
    errors,
  };
}
