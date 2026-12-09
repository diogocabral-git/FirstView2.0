import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import { getDashboard, getShopInfo, type Totals } from "../lib/analytics.server";
import { PERIODS, getRanges, isPeriodId, todayIn } from "../lib/periods";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const url = new URL(request.url);
  const p = url.searchParams.get("period");
  const period = isPeriodId(p) ? p : "7d";

  const shop = await getShopInfo(admin);
  const ranges = getRanges(period, todayIn(shop.ianaTimezone));
  return getDashboard(admin, shop, ranges);
};

// ---------- Formatação ----------

function fmtMoney(v: number, currency: string) {
  return new Intl.NumberFormat("pt-PT", { style: "currency", currency }).format(v);
}
const fmtInt = (v: number) => new Intl.NumberFormat("pt-PT").format(Math.round(v));
const fmtPct = (v: number | null) =>
  v === null
    ? "—"
    : new Intl.NumberFormat("pt-PT", {
        style: "percent",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(v);
const fmtDay = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
};
const fmtDayShort = (iso: string) => {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
};

function change(now: number | null, prev: number | null): number | null {
  if (now === null || prev === null || prev === 0) return null;
  return (now - prev) / Math.abs(prev);
}

// ---------- Componentes ----------

function Kpi({
  label,
  value,
  now,
  prev,
  invert = false,
}: {
  label: string;
  value: string;
  now: number | null;
  prev: number | null;
  invert?: boolean;
}) {
  const c = change(now, prev);
  const good = c === null ? null : invert ? c < 0 : c > 0;
  const tone = c === null || c === 0 ? "neutral" : good ? "success" : "critical";
  return (
    <s-box padding="base" background="base" borderRadius="base" border="base">
      <s-stack gap="small-200">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{value}</s-heading>
        <s-stack direction="inline" gap="small-200" alignItems="center">
          <s-badge tone={tone}>
            {c === null ? "—" : `${c > 0 ? "+" : ""}${fmtPct(c)}`}
          </s-badge>
          <s-text color="subdued">vs. período anterior</s-text>
        </s-stack>
      </s-stack>
    </s-box>
  );
}

function RevenueChart({
  days,
  currency,
}: {
  days: { day: string; totalSales: number; orders: number }[];
  currency: string;
}) {
  const W = 760;
  const H = 220;
  const pad = { top: 10, right: 8, bottom: 26, left: 8 };
  const max = Math.max(1, ...days.map((d) => d.totalSales));
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;
  const slot = innerW / Math.max(1, days.length);
  const bar = Math.max(2, Math.min(36, slot * 0.7));
  const labelEvery = Math.ceil(days.length / 10);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      aria-label="Revenue diária"
      style={{ display: "block" }}
    >
      <line
        x1={pad.left}
        x2={W - pad.right}
        y1={pad.top + innerH}
        y2={pad.top + innerH}
        stroke="#d4d4d4"
      />
      {days.map((d, i) => {
        const h = (d.totalSales / max) * innerH;
        const x = pad.left + i * slot + (slot - bar) / 2;
        const y = pad.top + innerH - h;
        return (
          <g key={d.day}>
            <rect x={x} y={y} width={bar} height={Math.max(h, 0)} rx={3} fill="#2c6ecb">
              <title>
                {`${fmtDay(d.day)}: ${fmtMoney(d.totalSales, currency)} · ${d.orders} encomendas`}
              </title>
            </rect>
            {i % labelEvery === 0 && (
              <text
                x={x + bar / 2}
                y={H - 8}
                textAnchor="middle"
                fontSize="11"
                fill="#616161"
              >
                {fmtDayShort(d.day)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ---------- Página ----------

export default function Index() {
  const data = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const loading = navigation.state === "loading";
  const { current: c, previous: p, ranges, currency } = data;
  const money = (v: number) => fmtMoney(v, currency);

  const rangeLabel =
    ranges.current.days === 1
      ? fmtDay(ranges.current.since)
      : `${fmtDay(ranges.current.since)} – ${fmtDay(ranges.current.until)}`;
  const prevLabel =
    ranges.previous.days === 1
      ? fmtDay(ranges.previous.since)
      : `${fmtDay(ranges.previous.since)} – ${fmtDay(ranges.previous.until)}`;

  const kpis: {
    label: string;
    value: (t: Totals) => string;
    num: (t: Totals) => number | null;
    invert?: boolean;
  }[] = [
    { label: "Revenue (vendas totais)", value: (t) => money(t.totalSales), num: (t) => t.totalSales },
    { label: "Encomendas", value: (t) => fmtInt(t.orders), num: (t) => t.orders },
    { label: "AOV (valor médio)", value: (t) => money(t.aov), num: (t) => t.aov },
    { label: "CVR (taxa de conversão)", value: (t) => fmtPct(t.cvr), num: (t) => t.cvr },
    { label: "Sessões", value: (t) => fmtInt(t.sessions), num: (t) => t.sessions },
    { label: "Add to cart", value: (t) => fmtPct(t.atcRate), num: (t) => t.atcRate },
    { label: "Chegaram ao checkout", value: (t) => fmtPct(t.checkoutRate), num: (t) => t.checkoutRate },
    { label: "Vendas líquidas", value: (t) => money(t.netSales), num: (t) => t.netSales },
    { label: "Descontos", value: (t) => money(Math.abs(t.discounts)), num: (t) => Math.abs(t.discounts), invert: true },
    { label: "Reembolsos e devoluções", value: (t) => money(Math.abs(t.refunds)), num: (t) => Math.abs(t.refunds), invert: true },
  ];

  return (
    <s-page heading={`${data.shopName} · Visão geral`} inlineSize="large">
      <s-section>
        <s-stack gap="base">
          <s-stack direction="inline" gap="small-200">
            {PERIODS.map((opt) => (
              <s-button
                key={opt.id}
                variant={opt.id === ranges.period ? "primary" : "secondary"}
                onClick={() => navigate(`/app?period=${opt.id}`)}
              >
                {opt.label}
              </s-button>
            ))}
          </s-stack>
          <s-text color="subdued">
            {rangeLabel} · comparado com {prevLabel} · fuso {data.timezone} ·
            só leitura{loading ? " · a atualizar…" : ""}
          </s-text>
        </s-stack>
      </s-section>

      {data.errors.length > 0 && (
        <s-banner tone="warning" heading="Alguns dados não carregaram">
          <s-unordered-list>
            {data.errors.map((e) => (
              <s-list-item key={e}>{e}</s-list-item>
            ))}
          </s-unordered-list>
        </s-banner>
      )}

      <s-section heading="Indicadores">
        <s-grid
          gridTemplateColumns="repeat(auto-fit, minmax(200px, 1fr))"
          gap="base"
        >
          {kpis.map((k) => (
            <Kpi
              key={k.label}
              label={k.label}
              value={k.value(c)}
              now={k.num(c)}
              prev={k.num(p)}
              invert={k.invert}
            />
          ))}
        </s-grid>
      </s-section>

      {data.days.length > 1 && (
        <s-section heading="Revenue diária">
          <RevenueChart days={data.days} currency={currency} />
        </s-section>
      )}

      <s-section heading="Por dia" padding="none">
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Dia</s-table-header>
            <s-table-header format="currency">Revenue</s-table-header>
            <s-table-header format="numeric">Encomendas</s-table-header>
            <s-table-header format="currency">AOV</s-table-header>
            <s-table-header format="numeric">Sessões</s-table-header>
            <s-table-header format="numeric">CVR</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {[...data.days].reverse().map((d) => (
              <s-table-row key={d.day}>
                <s-table-cell>{fmtDay(d.day)}</s-table-cell>
                <s-table-cell>{money(d.totalSales)}</s-table-cell>
                <s-table-cell>{fmtInt(d.orders)}</s-table-cell>
                <s-table-cell>{d.orders ? money(d.aov) : "—"}</s-table-cell>
                <s-table-cell>{fmtInt(d.sessions)}</s-table-cell>
                <s-table-cell>{fmtPct(d.cvr)}</s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>

      <s-section heading="Produtos mais vendidos" padding="none">
        {data.topProducts.length === 0 ? (
          <s-box padding="base">
            <s-text color="subdued">Sem vendas neste período.</s-text>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Produto</s-table-header>
              <s-table-header format="numeric">Unidades</s-table-header>
              <s-table-header format="currency">Revenue</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {data.topProducts.map((t) => (
                <s-table-row key={t.title}>
                  <s-table-cell>{t.title}</s-table-cell>
                  <s-table-cell>{fmtInt(t.units)}</s-table-cell>
                  <s-table-cell>{money(t.sales)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section slot="aside" heading="Como ler">
        <s-unordered-list>
          <s-list-item>Revenue = vendas totais da Shopify (inclui portes e impostos, já sem descontos e devoluções).</s-list-item>
          <s-list-item>AOV = valor médio por encomenda, como no Analytics da Shopify.</s-list-item>
          <s-list-item>CVR = sessões que terminaram o checkout ÷ sessões (só visitantes humanos).</s-list-item>
          <s-list-item>A comparação usa o mesmo número de dias imediatamente antes.</s-list-item>
          <s-list-item>A app só lê dados. Não altera nada na loja.</s-list-item>
        </s-unordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
