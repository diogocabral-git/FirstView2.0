"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/utils";
import { activeStoreId, readStore, readStoreFor, useMounted, useStoreTick } from "@/lib/store";
import { todayInLisbon, dayShort } from "@/lib/dates";
import { useStores } from "@/components/cases/store-overview";
import { Card, Stat } from "@/components/cases/shop-refunds";
import { goHash, subscribeHash } from "@/components/cases/case-tracker";
import { PeriodSelect, initialPeriod, periodDates, type Period } from "@/components/ui/range-picker";
import { fmtMoney } from "@/components/profit-sheet/format";
import { SHEETS_KEY, SUPPLIER_REFUNDS_KEY, orderColumn, refundBlocks, type CostSheet, type SupplierRefundEntry } from "@/lib/cost-sheets-core";

// Reembolsos de fornecedores: os blocos "refund" das sheets de custos (encomenda a encomenda)
// e os reembolsos registados à mão na Gestão de Contas.

type Row = { key: string; day: string; store: string; supplierOrder: string; shopOrder: string; product: string; orderDate: string; amount: number; manual?: boolean; note?: string };

const tooltipStyle = { background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)" };
const axisTick = { fill: "var(--muted-foreground)", fontSize: 12 };

/** Linhas de um bloco "refund", com a encomenda da loja e o produto (procurados nas linhas da própria sheet). */
function rowsOf(sheet: CostSheet, storeName: string): Row[] {
  const blocks = refundBlocks(sheet);
  if (!blocks.length) return [];
  const p = sheet.mapping.product;
  const shopCol = orderColumn(sheet.header ?? [], sheet.rows);
  const byCell = new Map<string, string[]>();
  for (const r of sheet.rows) {
    if (p === null || !String(r[p] ?? "").trim()) continue;
    for (const c of r) {
      const v = String(c ?? "").trim();
      if (v && !byCell.has(v)) byCell.set(v, r);
    }
  }
  const out: Row[] = [];
  for (const b of blocks) {
    b.refs.forEach((ref, i) => {
      const r = byCell.get(ref.ref);
      const date = r && sheet.mapping.date !== null ? String(r[sheet.mapping.date] ?? "").slice(0, 10).replace(/\//g, "-") : "";
      out.push({
        key: `${sheet.id}-${b.id}-${i}`,
        day: b.date,
        store: storeName,
        supplierOrder: ref.ref,
        shopOrder: r && shopCol !== null ? String(r[shopCol] ?? "") : "",
        product: r && p !== null ? String(r[p] ?? "") : "",
        orderDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
        amount: ref.amount,
      });
    });
  }
  return out;
}

export function SupplierRefundsPage() {
  const mounted = useMounted();
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return <Inner />;
}

function Inner() {
  const [today] = useState(todayInLisbon);
  const [period, setPeriod] = useState<Period>(() => initialPeriod(today));
  const span = periodDates(period.range, today, period.custom);
  const from = span.from;
  const to = span.to < today ? span.to : today;
  const tick = useStoreTick();
  const { stores } = useStores();
  const active = activeStoreId();
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  const openDay = hash.match(/^dia=(\d{4}-\d{2}-\d{2})$/)?.[1] ?? null;

  const all = useMemo(() => {
    const ids = active === "all" ? stores.map((s) => s.id) : [active];
    const name = (id: string) => stores.find((s) => s.id === id)?.name ?? "Loja";
    const rows: Row[] = [];
    for (const id of ids) for (const s of readStoreFor<CostSheet[]>(SHEETS_KEY, id, () => [])) rows.push(...rowsOf(s, name(id)));
    // Registados à mão na Gestão de Contas (os que vieram das sheets já estão acima).
    for (const e of readStore<SupplierRefundEntry[]>(SUPPLIER_REFUNDS_KEY, () => [])) {
      if (e.id.startsWith("sheet-") || !e.done || (active !== "all" && e.scope !== active && e.scope !== "business")) continue;
      rows.push({ key: e.id, day: e.doneAt || e.date, store: e.scope === "business" || !e.scope ? "Negócio" : name(e.scope), supplierOrder: "", shopOrder: "", product: "", orderDate: "", amount: e.amount, manual: true, note: [e.who, e.description].filter(Boolean).join(" · ") });
    }
    return rows.sort((a, b) => b.day.localeCompare(a.day) || b.supplierOrder.localeCompare(a.supplierOrder));
  }, [active, stores, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = all.filter((r) => r.day >= from && r.day <= to);
  const total = list.reduce((a, r) => a + r.amount, 0);
  const orders = list.filter((r) => !r.manual).length;
  const dayCount = new Set(list.map((r) => r.day)).size;
  const biggest = list.reduce<Row | null>((m, r) => (!m || r.amount > m.amount ? r : m), null);

  const days: { key: string; label: string; value: number; count: number }[] = [];
  for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10);
    const items = list.filter((r) => r.day === k);
    days.push({ key: k, label: String(Number(k.slice(8))), value: Math.round(items.reduce((a, r) => a + r.amount, 0) * 100) / 100, count: items.length });
  }
  const showStore = active === "all";
  const byDay = [...list.reduce((m, r) => {
    const d = m.get(r.day) ?? { day: r.day, count: 0, total: 0 };
    d.count++;
    d.total += r.amount;
    return m.set(r.day, d);
  }, new Map<string, { day: string; count: number; total: number }>()).values()].sort((a, b) => b.day.localeCompare(a.day));

  if (openDay) return <DayView day={openDay} rows={all} showStore={showStore} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Reembolsos de Fornecedores</h1>
          <p className="text-muted-foreground">Valores que os fornecedores devolveram, por dia e por encomenda. Vêm dos blocos &quot;refund&quot; das sheets de custos e da Gestão de Contas.</p>
        </div>
        <PeriodSelect value={period} today={today} onChange={setPeriod} />
      </div>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Total reembolsado" value={fmtMoney(total)} sub={`${dayShort(from)} a ${dayShort(to)}`} />
        <Stat label="Encomendas reembolsadas" value={String(orders)} sub={orders ? `média de ${fmtMoney(total / Math.max(1, list.length))} cada` : "sem encomendas"} />
        <Stat label="Dias com reembolso" value={String(dayCount)} sub="dias em que o fornecedor descontou" />
        <Stat label="Maior reembolso" value={biggest ? fmtMoney(biggest.amount) : "—"} sub={biggest ? biggest.shopOrder || biggest.supplierOrder || biggest.note || "" : "—"} />
      </section>

      <Card title="Reembolsado por dia">
        {list.length ? (
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={days} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} interval="preserveStartEnd" minTickGap={8} />
                <YAxis tickLine={false} axisLine={false} width={64} tick={axisTick} tickFormatter={(v: number) => fmtMoney(v)} />
                <Tooltip
                  cursor={{ fill: "var(--muted)" }}
                  contentStyle={tooltipStyle}
                  labelFormatter={(_, p) => (p?.[0]?.payload ? dayShort(p[0].payload.key) : "")}
                  formatter={(v, _n, p) => [`${fmtMoney(Number(v))} · ${p.payload.count} encomenda${p.payload.count === 1 ? "" : "s"}`, "Reembolsado"]}
                />
                <Bar dataKey="value" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} className="cursor-pointer" onClick={(d) => { const k = (d as { payload?: { key?: string; count?: number } }).payload; if (k?.key && k.count) goHash(`dia=${k.key}`); }} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : <p className="py-12 text-center text-sm text-muted-foreground">{all.length ? "Sem reembolsos de fornecedor neste período." : "Ainda não há reembolsos de fornecedor."}</p>}
      </Card>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <span className="font-medium">Dias com reembolso ({byDay.length})</span>
          <span className="text-sm tabular-nums text-muted-foreground">{fmtMoney(total)}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b border-border">
                <th className="whitespace-nowrap px-4 py-3 font-medium">Dia do reembolso</th>
                <th className="whitespace-nowrap px-4 py-3 font-medium">Encomendas reembolsadas</th>
                <th className="whitespace-nowrap px-4 py-3 text-right font-medium">Reembolsado</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {byDay.map((d) => (
                <tr key={d.day} onClick={() => goHash(`dia=${d.day}`)} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/50">
                  <td className="whitespace-nowrap px-4 py-3 font-medium">{dayLong(d.day)}</td>
                  <td className="whitespace-nowrap px-4 py-3">{d.count} encomenda{d.count === 1 ? "" : "s"}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{fmtMoney(d.total)}</td>
                  <td className="px-3 py-3 text-muted-foreground"><ChevronRight className="size-4" /></td>
                </tr>
              ))}
              {!byDay.length && <tr><td colSpan={4} className="px-4 py-12 text-center text-muted-foreground">Sem reembolsos de fornecedor neste período.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

const dayLong = (iso: string) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-PT", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "Sem data");

function OrdersTable({ list, showStore, title }: { list: Row[]; showStore: boolean; title: string }) {
  return (
      <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <span className="font-medium">{title} ({list.length})</span>
        <span className="text-sm tabular-nums text-muted-foreground">{fmtMoney(list.reduce((a, r) => a + r.amount, 0))}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b border-border">
              {["Dia do reembolso", ...(showStore ? ["Loja"] : []), "Encomenda", "Encomenda do fornecedor", "Produto", "Data da encomenda", "Reembolsado"].map((h, i, a) => (
                <th key={h} className={cn("whitespace-nowrap px-4 py-3 font-medium", i === a.length - 1 && "text-right")}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.key} className="border-b border-border align-top last:border-0">
                <td className="whitespace-nowrap px-4 py-3">{r.day ? dayShort(r.day) : "—"}</td>
                {showStore && <td className="whitespace-nowrap px-4 py-3">{r.store}</td>}
                <td className="whitespace-nowrap px-4 py-3 font-medium">{r.shopOrder || "—"}</td>
                <td className="whitespace-nowrap px-4 py-3 tabular-nums">{r.supplierOrder || "—"}</td>
                <td className="max-w-md px-4 py-3 text-muted-foreground">{r.manual ? r.note || "Registado à mão" : r.product || "—"}</td>
                <td className="whitespace-nowrap px-4 py-3">{r.orderDate ? dayShort(r.orderDate) : "—"}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{fmtMoney(r.amount)}</td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={showStore ? 7 : 6} className="px-4 py-12 text-center text-muted-foreground">Sem reembolsos de fornecedor neste dia.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DayView({ day, rows, showStore }: { day: string; rows: Row[]; showStore: boolean }) {
  const list = rows.filter((r) => r.day === day);
  const total = list.reduce((a, r) => a + r.amount, 0);
  const orders = list.filter((r) => !r.manual).length;
  return (
    <div className="space-y-6">
      <div>
        <button onClick={() => goHash("")} className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Todos os dias
        </button>
        <h1 className="text-2xl font-semibold">Reembolsos de fornecedor<span className="text-muted-foreground"> · {dayLong(day)}</span></h1>
      </div>
      <section className="grid gap-4 sm:grid-cols-3">
        <Stat label="Total reembolsado" value={fmtMoney(total)} sub="neste dia" />
        <Stat label="Encomendas reembolsadas" value={String(orders)} sub={list.length ? `média de ${fmtMoney(total / list.length)} cada` : "—"} />
        <Stat label="Maior reembolso" value={list.length ? fmtMoney(Math.max(...list.map((r) => r.amount))) : "—"} sub={list.slice().sort((a, b) => b.amount - a.amount)[0]?.shopOrder || "—"} />
      </section>
      <OrdersTable list={list} showStore={showStore} title="Encomendas reembolsadas" />
    </div>
  );
}
