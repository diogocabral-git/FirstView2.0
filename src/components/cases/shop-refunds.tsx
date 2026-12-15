"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowLeft, ChevronRight, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { activeStoreId, readStoreFor, writeStoreFor } from "@/lib/store";
import { isoDate, monthStorageKey, type DayInput } from "@/lib/profit-sheet";
import { SHOP_REFUNDS_KEY, isStale, shopRefundsWindow, type ShopRefundsCache } from "@/lib/shop-refunds-cache";
import { dayShort } from "@/lib/dates";
import { FEED_KEY, type FeedProduct } from "@/lib/product-feed";
import { fmtCur, fmtPercent, goHash, subscribeHash } from "@/components/cases/case-tracker";
import { SHEET_REFUNDS_KEY, type SheetRefund } from "@/lib/refund-sheets";
import { COLLECTIONS_KEY, SITE_KEY, groupProducts, noSite, type Collection, type SiteSync } from "@/components/product-feed/collections";
import type { RefundDetail } from "@/lib/shopify-sync";

// Reembolsos feitos aos clientes na Shopify: valores, motivos, produtos e coleções mais afetadas.

const tooltipStyle = { background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)" };
const axisTick = { fill: "var(--muted-foreground)", fontSize: 12 };
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
const orderKey = (o: string) => o.replace(/^#/, "").trim().toUpperCase();
const dayLong = (iso: string) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-PT", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "sem data");

type Res = { refunds: RefundDetail[]; currency: string | null; orders?: number | null; linked: boolean; error?: string };
export type Group = { label: string; value: number; count: number };

/** Motivo do reembolso, lido da nota escrita na Shopify. */
export function reasonOf(note: string) {
  const n = note.toLowerCase();
  if (!n) return "Sem nota";
  if (/chargeblast|chargeback|alert|disputa|dispute/.test(n)) return "Alerta de chargeback";
  if (/entrega|envio|shipping|delivery|atraso|demor|tracking|transit/.test(n)) return "Tempo de entrega";
  if (/n[ãa]o (recebeu|chegou)|not (received|arrived)|perdid|lost/.test(n)) return "Não recebido";
  if (/qualidade|quality|defeit|danific|partid|damag|broken|defect/.test(n)) return "Qualidade do produto";
  if (/tamanho|size|medida|fit/.test(n)) return "Tamanho";
  if (/errad|wrong|diferente|different|incorrect/.test(n)) return "Produto errado/diferente";
  if (/cancel/.test(n)) return "Cancelamento";
  if (/devolu|return/.test(n)) return "Devolução";
  return "Outro";
}

export function group(entries: { label: string; value: number; key: string }[]): Group[] {
  const m = new Map<string, Group & { keys: Set<string> }>();
  for (const e of entries) {
    const g = m.get(e.label) ?? { label: e.label, value: 0, count: 0, keys: new Set<string>() };
    g.value += e.value;
    g.keys.add(e.key);
    g.count = g.keys.size;
    m.set(e.label, g);
  }
  return [...m.values()].map(({ label, value, count }) => ({ label, value: Math.round(value * 100) / 100, count })).sort((a, b) => b.value - a.value || b.count - a.count);
}

export function ShopRefunds({ from, to }: { from: string; to: string }) {
  const storeId = activeStoreId();
  // Os reembolsos ficam guardados na plataforma (últimos 90 dias) e aparecem logo;
  // só se voltam a ler da Shopify quando têm mais de 24h ou ao carregar em "Atualizar".
  const [cache, setCache] = useState<{ store: string; value: ShopRefundsCache | null }>(() => ({ store: storeId, value: readStoreFor<ShopRefundsCache | null>(SHOP_REFUNDS_KEY, storeId, () => null) }));
  const cached = cache.store === storeId ? cache.value : readStoreFor<ShopRefundsCache | null>(SHOP_REFUNDS_KEY, storeId, () => null);
  const [reload, setReload] = useState(0);
  const refreshKey = `${storeId}|${reload}`;
  const [doneKey, setDoneKey] = useState("");
  const refreshing = (isStale(cached) || reload > 0) && doneKey !== refreshKey;
  const covered = !!cached && cached.from <= from;
  const [state, setState] = useState<{ key: string; res: Res | null }>({ key: "", res: null });
  const key = `${storeId}|${from}|${to}|${reload}`;

  // Guardado: atualizar em segundo plano se tiver mais de 24h (ou se pedido).
  useEffect(() => {
    if (!isStale(cached) && reload === 0) return;
    let alive = true;
    const now = new Date();
    const win = shopRefundsWindow(isoDate(now.getFullYear(), now.getMonth(), now.getDate()));
    fetch("/api/shopify/refunds", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ store: storeId, ...win }) })
      .then(async (r) => (await r.json()) as Res)
      .then((res) => {
        if (!alive || res.error) return;
        const value: ShopRefundsCache = { fetchedAt: new Date().toISOString(), ...win, currency: res.currency, linked: res.linked, refunds: res.refunds ?? [] };
        writeStoreFor(SHOP_REFUNDS_KEY, storeId, value);
        setCache({ store: storeId, value });
      })
      .catch(() => {})
      .finally(() => alive && setDoneKey(refreshKey));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId, reload]);

  // Períodos mais antigos do que o guardado: lidos diretamente da Shopify.
  useEffect(() => {
    if (covered) return;
    let alive = true;
    fetch("/api/shopify/refunds", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ store: storeId, from, to }) })
      .then(async (r) => ({ ...(await r.json()) }) as Res)
      .catch(() => ({ refunds: [], currency: null, linked: true, error: "Não foi possível ler os reembolsos." }) as Res)
      .then((res) => alive && setState({ key, res }));
    return () => { alive = false; };
  }, [covered, key, storeId, from, to]);

  // Nº de encomendas do período, da Profit Sheet.
  const ordersInRange = useMemo(() => {
    let n = 0;
    let any = false;
    for (let ym = from.slice(0, 7); ym <= to.slice(0, 7); ) {
      const y = Number(ym.slice(0, 4));
      const m = Number(ym.slice(5, 7)) - 1;
      for (const d of readStoreFor<DayInput[]>(monthStorageKey(y, m), storeId, () => [])) if (d.date >= from && d.date <= to && d.orders != null) { n += d.orders; any = true; }
      ym = m === 11 ? `${y + 1}-01` : `${y}-${String(m + 2).padStart(2, "0")}`;
    }
    return any ? n : null;
  }, [storeId, from, to]);

  // Coleções de cada produto (pelo nome), como no Product Feed.
  const collectionsOf = useMemo(() => {
    const products = readStoreFor<FeedProduct[]>(FEED_KEY, storeId, () => []);
    const site = readStoreFor<SiteSync>(SITE_KEY, storeId, noSite);
    const own = readStoreFor<Collection[]>(COLLECTIONS_KEY, storeId, () => []);
    const keysByTitle = new Map<string, string[]>();
    const add = (k: string, t: string) => keysByTitle.set(norm(t), [...(keysByTitle.get(norm(t)) ?? []), k]);
    for (const i of groupProducts(products)) add(i.key, i.title);
    for (const p of site.data?.products ?? []) add(p.handle, p.title);
    const byKey = new Map<string, Set<string>>();
    for (const c of [...(site.data?.collections ?? []).map((c) => ({ name: c.title, productIds: c.products })), ...own]) {
      for (const k of c.productIds) byKey.set(k, (byKey.get(k) ?? new Set()).add(c.name));
    }
    return (title: string) => {
      const out = new Set<string>();
      for (const k of keysByTitle.get(norm(title)) ?? []) for (const c of byKey.get(k) ?? []) out.add(c);
      return [...out];
    };
  }, [storeId]);

  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  const openDay = hash.match(/^loja\/dia=(\d{4}-\d{2}-\d{2})$/)?.[1] ?? null;
  // Reembolsos registados pela equipa de CS (sheet), por encomenda.
  const csRows = useMemo(() => readStoreFor<SheetRefund[]>(SHEET_REFUNDS_KEY, storeId, () => []), [storeId]);
  const csByOrder = useMemo(() => {
    const m = new Map<string, SheetRefund>();
    for (const r of csRows) m.set(orderKey(r.order), r);
    return m;
  }, [csRows]);
  const csOf = (order: string) => csByOrder.get(orderKey(order)) ?? null;

  const res: Res | null = covered && cached
    ? { refunds: cached.refunds.filter((r) => r.date >= from && r.date <= to), currency: cached.currency, linked: cached.linked, orders: ordersInRange }
    : state.key === key ? state.res : null;
  if (!res) return <div className="flex h-60 items-center justify-center rounded-xl border border-border bg-card text-sm text-muted-foreground"><RefreshCw className="mr-2 size-4 animate-spin" /> A ler os reembolsos da Shopify…</div>;
  if (res.error) return <Notice>{res.error}</Notice>;
  if (!res.linked) return <Notice>Esta loja ainda não está ligada à Shopify. Liga-a na Profit Sheet para veres os reembolsos.</Notice>;

  const fetchedAt = covered && cached ? new Date(cached.fetchedAt) : null;
  const refreshButton = (
    <button onClick={() => setReload((n) => n + 1)} disabled={refreshing} title={fetchedAt ? `Atualizado a ${fetchedAt.toLocaleString("pt-PT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}; atualiza sozinho de 24 em 24 horas` : undefined} className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground disabled:opacity-70">
      <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
      {refreshing ? "A atualizar…" : fetchedAt ? `Atualizado ${fetchedAt.toLocaleString("pt-PT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "Atualizar"}
    </button>
  );
  const list = res.refunds;
  const money = (n: number) => fmtCur(n, res.currency ?? "GBP");
  const total = list.reduce((a, r) => a + r.amount, 0);
  const orders = new Set(list.map((r) => r.order)).size;
  const full = list.filter((r) => r.full);
  const pctOf = (r: RefundDetail) => (r.orderTotal > 0 ? Math.min(100, (r.amount / r.orderTotal) * 100) : 100);
  const partial = list.filter((r) => !r.full);
  const avgPartial = partial.length ? partial.reduce((a, r) => a + pctOf(r), 0) / partial.length : 0;
  const orderValue = [...new Map(list.map((r) => [r.order, r.orderTotal])).values()].reduce((a, v) => a + v, 0);

  const days: { key: string; label: string; value: number; count: number }[] = [];
  for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10);
    const items = list.filter((r) => r.date === k);
    days.push({ key: k, label: String(Number(k.slice(8))), value: Math.round(items.reduce((a, r) => a + r.amount, 0) * 100) / 100, count: items.length });
  }

  const byReason = group(list.map((r) => ({ label: reasonOf(r.note), value: r.amount, key: r.id })));
  const byType = group(list.map((r) => ({ label: r.full ? "Total" : "Parcial", value: r.amount, key: r.id })));
  const byProduct = group(list.flatMap((r) => r.lines.map((l) => ({ label: l.title, value: l.amount, key: r.id }))));
  const byCollection = group(list.flatMap((r) => r.lines.flatMap((l) => {
    const cols = collectionsOf(l.title);
    return (cols.length ? cols : ["Sem coleção"]).map((c) => ({ label: c, value: l.amount, key: r.id }));
  })));

  const byWho = group(list.map((r) => ({ label: csOf(r.order) ? "Equipa de CS (na sheet)" : "Fora da sheet de CS", value: r.amount, key: r.id })));
  const byDay = [...list.reduce((m, r) => {
    const d = m.get(r.date) ?? { day: r.date, orders: new Set<string>(), total: 0, cs: 0, out: 0 };
    d.orders.add(r.order);
    d.total += r.amount;
    if (csOf(r.order)) d.cs++;
    else d.out++;
    return m.set(r.date, d);
  }, new Map<string, { day: string; orders: Set<string>; total: number; cs: number; out: number }>()).values()]
    .map((d) => ({ ...d, orders: d.orders.size }))
    .sort((a, b) => b.day.localeCompare(a.day));
  const refundTable = (rows: RefundDetail[], title: string) => (
<section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <span className="font-medium">{title} ({rows.length})</span>
        {refreshButton}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b border-border">
              {["Dia", "Encomenda", "Dado por", "Produtos", "Motivo", "Nota", "Valor da encomenda", "Reembolsado", "%"].map((h, i) => (
                <th key={h} className={cn("whitespace-nowrap px-4 py-3 font-medium", i >= 6 && "text-right")}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border align-top last:border-0">
                <td className="whitespace-nowrap px-4 py-3">{dayShort(r.date)}</td>
                <td className="whitespace-nowrap px-4 py-3 font-medium">{r.order}</td>
                <td className="px-4 py-3">
                  {csOf(r.order) ? (
                    <span title={csOf(r.order)!.notes || undefined} className="whitespace-nowrap rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-xs text-emerald-300">Equipa de CS</span>
                  ) : (
                    <span className="whitespace-nowrap rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-xs text-amber-300">Fora da sheet</span>
                  )}
                </td>
                <td className="max-w-xs px-4 py-3">{[...new Set(r.lines.map((l) => (l.qty ? `${l.qty}× ${l.title}` : l.title)))].join(", ")}</td>
                <td className="whitespace-nowrap px-4 py-3">{reasonOf(r.note)}</td>
                <td className="max-w-xs px-4 py-3 text-muted-foreground">{r.note || "—"}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{money(r.orderTotal)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{money(r.amount)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{fmtPercent(Math.round(pctOf(r) * 10) / 10)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={9} className="px-4 py-12 text-center text-muted-foreground">Não houve reembolsos neste dia.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );

  if (openDay) {
    const rows = list.filter((r) => r.date === openDay);
    const dayTotal = rows.reduce((a, r) => a + r.amount, 0);
    const out = rows.filter((r) => !csOf(r.order));
    return (
      <div className="space-y-6">
        <div>
          <button onClick={() => goHash("loja")} className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Todos os dias
          </button>
          <h2 className="text-xl font-semibold">Reembolsos de {dayLong(openDay)}</h2>
        </div>
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Total reembolsado" value={money(dayTotal)} sub="neste dia" />
          <Stat label="Encomendas reembolsadas" value={String(new Set(rows.map((r) => r.order)).size)} sub={`${rows.length} reembolso${rows.length === 1 ? "" : "s"}`} />
          <Stat label="Pela equipa de CS" value={String(rows.length - out.length)} sub={money(dayTotal - out.reduce((a, r) => a + r.amount, 0))} />
          <Stat label="Fora da sheet de CS" value={String(out.length)} sub={money(out.reduce((a, r) => a + r.amount, 0))} />
        </section>
        {refundTable(rows, "Reembolsos do dia")}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Total reembolsado" value={money(total)} sub={orderValue ? `${fmtPercent(Math.round((total / orderValue) * 1000) / 10)} do valor dessas encomendas` : "sem reembolsos"} />
        <Stat label="Reembolsos" value={String(list.length)} sub={res.orders != null
          ? `de ${res.orders} encomendas no período${res.orders ? ` · ${fmtPercent(Math.round((orders / res.orders) * 1000) / 10)}` : ""}`
          : `em ${orders} encomenda${orders === 1 ? "" : "s"}`} />
        <Stat label="Reembolso médio" value={list.length ? money(total / list.length) : "—"} sub={partial.length ? `parciais: ${fmtPercent(Math.round(avgPartial * 10) / 10)} da encomenda, em média` : "por reembolso"} />
        <Stat label="Totais vs parciais" value={`${full.length} · ${partial.length}`} sub={`${money(full.reduce((a, r) => a + r.amount, 0))} em totais · ${money(partial.reduce((a, r) => a + r.amount, 0))} em parciais`} />
      </section>

      <section className="grid gap-4 xl:grid-cols-3">
        <Card title="Reembolsado por dia" className="xl:col-span-2">
          {list.length ? (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={days} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} interval="preserveStartEnd" minTickGap={8} />
                  <YAxis tickLine={false} axisLine={false} width={56} tick={axisTick} tickFormatter={(v: number) => money(v)} />
                  <Tooltip
                    cursor={{ fill: "var(--muted)" }}
                    contentStyle={tooltipStyle}
                    labelFormatter={(_, p) => (p?.[0]?.payload ? dayShort(p[0].payload.key) : "")}
                    formatter={(v, _n, p) => [`${money(Number(v))} · ${p.payload.count} reembolso${p.payload.count === 1 ? "" : "s"}`, "Reembolsado"]}
                  />
                  <Bar dataKey="value" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <Empty />}
        </Card>

        <Card title="Por motivo">
          {byReason.length ? <HBars data={byReason} money={money} /> : <Empty />}
          {byReason.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Lido da nota do reembolso na Shopify.</p>}
        </Card>

        <Card title="Coleções mais afetadas" className="xl:col-span-2">
          {byCollection.length ? <HBars data={byCollection.slice(0, 10)} money={money} /> : <Empty />}
          {byCollection.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Um produto em várias coleções conta em cada uma. Reembolsos sem produtos são repartidos pelos produtos da encomenda.</p>}
        </Card>

        <Card title="Total vs parcial">
          {byType.length ? <HBars data={byType} money={money} /> : <Empty />}
        </Card>

        <Card title="Quem deu o reembolso" className="xl:col-span-3">
          {byWho.length ? <HBars data={byWho} money={money} /> : <Empty />}
          {byWho.length > 0 && <p className="mt-3 text-xs text-muted-foreground">&quot;Equipa de CS&quot;: a encomenda está na sheet de reembolsos da equipa. &quot;Fora da sheet&quot;: reembolso feito na Shopify sem registo na sheet (ex.: cancelamentos em massa).</p>}
        </Card>

        <Card title="Produtos mais reembolsados" className="xl:col-span-3">
          {byProduct.length ? <HBars data={byProduct.slice(0, 10)} money={money} /> : <Empty />}
        </Card>
      </section>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <span className="font-medium">Dias com reembolso ({byDay.length})</span>
          <div className="flex items-center gap-4">
            <span className="text-sm tabular-nums text-muted-foreground">{money(total)} · {list.length} reembolso{list.length === 1 ? "" : "s"}</span>
            {refreshButton}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b border-border">
                <th className="whitespace-nowrap px-4 py-3 font-medium">Dia</th>
                <th className="whitespace-nowrap px-4 py-3 font-medium">Encomendas reembolsadas</th>
                <th className="whitespace-nowrap px-4 py-3 text-right font-medium">Equipa de CS · fora da sheet</th>
                <th className="whitespace-nowrap px-4 py-3 text-right font-medium">Reembolsado</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {byDay.map((d) => (
                <tr key={d.day} onClick={() => goHash(`loja/dia=${d.day}`)} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/50">
                  <td className="whitespace-nowrap px-4 py-3 font-medium">{dayLong(d.day)}</td>
                  <td className="whitespace-nowrap px-4 py-3">{d.orders} encomenda{d.orders === 1 ? "" : "s"}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-muted-foreground">{d.cs} · <span className={d.out ? "text-amber-300" : undefined}>{d.out}</span></td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{money(d.total)}</td>
                  <td className="px-3 py-3 text-muted-foreground"><ChevronRight className="size-4" /></td>
                </tr>
              ))}
              {!byDay.length && <tr><td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">Não houve reembolsos neste período.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

const Notice = ({ children }: { children: React.ReactNode }) => <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">{children}</div>;
const Empty = () => <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">Sem reembolsos neste período.</div>;

export function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      <div className="mt-1 text-sm text-muted-foreground">{sub}</div>
    </div>
  );
}

export function Card({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("rounded-xl border border-border bg-card p-5", className)}>
      <div className="mb-4 font-medium">{title}</div>
      {children}
    </div>
  );
}

export function HBars({ data, money, noun = "reembolso" }: { data: Group[]; money: (n: number) => string; noun?: string }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <ul className="space-y-3">
      {data.map((d) => (
        <li key={d.label} title={`${d.label}: ${money(d.value)} em ${d.count} ${noun}${d.count === 1 ? "" : "s"}`}>
          <div className="mb-1 flex justify-between gap-2 text-sm">
            <span className="truncate">{d.label}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground"><span className="font-medium text-foreground">{money(d.value)}</span> · {d.count}</span>
          </div>
          <div className="h-2 rounded-full bg-muted">
            <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.max(2, (d.value / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
