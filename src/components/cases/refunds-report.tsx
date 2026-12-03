"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowLeft, BarChart3, ChevronLeft, ChevronRight, ListChecks } from "lucide-react";
import { cn } from "@/lib/utils";
import { useActiveStoreName, useMounted, useStore } from "@/lib/store";
import { dayShort, shiftMonth, todayInLisbon } from "@/lib/dates";
import { daysInMonth, isoDate } from "@/lib/profit-sheet";
import { caseConfigs, logKey, outcomeOf, refundPctOf, type CaseLog, type CaseRecord } from "@/lib/cases";
import { caseHref, curOf, fmtCur, fmtPercent, goHash, subscribeHash } from "@/components/cases/case-tracker";
import { RefundsStores } from "@/components/cases/store-overview";
import { PeriodPicker, type DayRange } from "@/components/ui/period-picker";

const config = caseConfigs.disputes;
const noCases = (): CaseRecord[] => [];
const noLog = (): CaseLog => ({});
const tooltipStyle = { background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)" };
const axisTick = { fill: "var(--muted-foreground)", fontSize: 12 };
// Resultado: verde para ganha, vermelho para perdida (sempre com o nome ao lado).
const WON = "#0aac23";
const LOST = "#eb6263";

export type Row = {
  r: CaseRecord;
  concludedAt: string;
  orderValue: number;
  pct: number;
  refunded: number;
  kept: number;
  outcome: "Ganha" | "Perdida";
  reason: string;
  platform: string;
};

/** Disputas concluídas com o valor reembolsado e a data em que ficaram concluídas. */
export function concludedRows(records: CaseRecord[], log: CaseLog): Row[] {
  const closed = records.filter((r) => !config.statuses.find((s) => s.key === r.status)?.open);
  return closed.map((r) => {
    // Data em que ficou concluída (do histórico); sem histórico, a data da disputa.
    const done = (log[r.id] ?? []).filter((e) => e.kind === "status" && /→ Concluída/.test(e.text)).sort((a, b) => b.at.localeCompare(a.at))[0];
    const pct = refundPctOf(config, r);
    const given = Number(r.refunded);
    const refunded = Number.isFinite(given) && given > 0 ? given : (r.amount * pct) / 100;
    return {
      r,
      concludedAt: done ? done.at.slice(0, 10) : r.date,
      orderValue: r.amount,
      pct,
      refunded,
      kept: Math.max(0, r.amount - refunded),
      outcome: (outcomeOf(config, r) ?? "Ganha") as Row["outcome"],
      reason: typeof r.reason === "string" && r.reason ? r.reason : "Sem tipo",
      platform: typeof r.platform === "string" && r.platform ? r.platform : "Sem canal",
    };
  });
}

/** Página de Reembolsos: o resumo das disputas concluídas da loja ativa, com gráficos. */
export function RefundsReport() {
  const mounted = useMounted();
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  if (hash !== "loja") return <RefundsStores />;
  return <Report />;
}

function Report() {
  const [today] = useState(todayInLisbon);
  const router = useRouter();
  const storeName = useActiveStoreName();
  const [records] = useStore<CaseRecord[]>(config.storageKey, noCases);
  const [log] = useStore<CaseLog>(logKey(config), noLog);
  const [ym, setYm] = useState(() => ({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) - 1 }));
  const [range, setRange] = useState<DayRange>(null);
  const [view, setView] = useState<"summary" | "cases">("summary");
  const prefix = isoDate(ym.y, ym.m, 1).slice(0, 7);
  const inPeriod = (date: string) => (range ? date >= range.from && date <= range.to : date.startsWith(prefix));

  const rows = useMemo(() => concludedRows(records, log), [records, log]);

  const visible = rows.filter((x) => inPeriod(x.concludedAt)).sort((a, b) => b.concludedAt.localeCompare(a.concludedAt));
  const cur = (() => {
    const counts = new Map<string, number>();
    for (const x of visible.length ? visible : rows) counts.set(curOf(config, x.r), (counts.get(curOf(config, x.r)) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "GBP";
  })();
  const money = (n: number) => fmtCur(n, cur);

  const totalRefunded = visible.reduce((a, x) => a + x.refunded, 0);
  const totalOrders = visible.reduce((a, x) => a + x.orderValue, 0);
  const totalKept = visible.reduce((a, x) => a + x.kept, 0);
  const won = visible.filter((x) => x.outcome === "Ganha").length;
  const lost = visible.length - won;
  const avgPct = visible.length ? visible.reduce((a, x) => a + x.pct, 0) / visible.length : 0;

  // Reembolsado por dia do período escolhido.
  const days = (() => {
    const from = range?.from ?? isoDate(ym.y, ym.m, 1);
    const to = range?.to ?? isoDate(ym.y, ym.m, daysInMonth(ym.y, ym.m));
    const out: { key: string; label: string; value: number; count: number }[] = [];
    for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
      const key = d.toISOString().slice(0, 10);
      const items = visible.filter((x) => x.concludedAt === key);
      out.push({ key, label: String(Number(key.slice(8))), value: items.reduce((a, x) => a + x.refunded, 0), count: items.length });
    }
    return out;
  })();

  const groupBy = (pick: (x: Row) => string) =>
    [...visible.reduce((m, x) => {
      const k = pick(x);
      const g = m.get(k) ?? { label: k, value: 0, count: 0 };
      g.value += x.refunded;
      g.count += 1;
      return m.set(k, g);
    }, new Map<string, { label: string; value: number; count: number }>()).values()].sort((a, b) => b.value - a.value || b.count - a.count);
  const byReason = groupBy((x) => x.reason);
  const byPlatform = groupBy((x) => x.platform);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/refunds" onClick={(e) => { e.preventDefault(); goHash(""); }} className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Lojas
          </Link>
          <h1 className="text-2xl font-semibold">Reembolsos<span className="text-muted-foreground"> · {storeName}</span></h1>
          <p className="text-muted-foreground">Resumo das disputas concluídas: quanto foi reembolsado, porquê e por onde.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setView(view === "cases" ? "summary" : "cases")}
            className={cn("flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium", view === "cases" ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:border-primary/60")}
          >
            {view === "cases" ? <><BarChart3 className="size-4" /> Ver resumo</> : <><ListChecks className="size-4" /> Casos concluídos ({visible.length})</>}
          </button>
        <div className="flex items-center rounded-lg border border-border bg-card">
          <button aria-label="Mês anterior" onClick={() => { setYm(shiftMonth(ym.y, ym.m, -1)); setRange(null); }} className="p-2 text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4" /></button>
          <div className="border-x border-border">
            <PeriodPicker value={ym} range={range} today={today} onChange={(v, r) => { setYm(v); setRange(r); }} />
          </div>
          <button aria-label="Mês seguinte" onClick={() => { setYm(shiftMonth(ym.y, ym.m, 1)); setRange(null); }} className="p-2 text-muted-foreground hover:text-foreground"><ChevronRight className="size-4" /></button>
        </div>
        </div>
      </div>

      {view === "summary" && (<>
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Total reembolsado" value={money(totalRefunded)} sub={totalOrders ? `${fmtPercent(Math.round((totalRefunded / totalOrders) * 1000) / 10)} do valor das encomendas` : "sem disputas concluídas"} />
        <Stat label="Disputas concluídas" value={String(visible.length)} sub={`${won} ganha${won === 1 ? "" : "s"} · ${lost} perdida${lost === 1 ? "" : "s"}`} />
        <Stat label="% média de reembolso" value={visible.length ? fmtPercent(Math.round(avgPct * 10) / 10) : "—"} sub="oferecida por disputa" />
        <Stat label="Valor salvo" value={money(totalKept)} sub={`de ${money(totalOrders)} em encomendas`} />
      </section>

      <section className="grid gap-4 xl:grid-cols-3">
        <Card title="Reembolsado por dia" className="xl:col-span-2">
          {visible.length ? (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={days} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} interval="preserveStartEnd" minTickGap={8} />
                  <YAxis tickLine={false} axisLine={false} width={56} tick={axisTick} tickFormatter={(v: number) => fmtCur(v, cur)} />
                  <Tooltip
                    cursor={{ fill: "var(--muted)" }}
                    contentStyle={tooltipStyle}
                    labelFormatter={(_, p) => (p?.[0]?.payload ? dayShort(p[0].payload.key) : "")}
                    formatter={(v, _n, p) => [`${money(Number(v))} · ${p.payload.count} disputa${p.payload.count === 1 ? "" : "s"}`, "Reembolsado"]}
                  />
                  <Bar dataKey="value" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <Empty />}
        </Card>

        <Card title="Ganhas vs perdidas">
          {visible.length ? (
            <div className="space-y-4">
              <div className="flex h-3 gap-0.5 overflow-hidden rounded-full">
                {won > 0 && <div style={{ width: `${(won / visible.length) * 100}%`, background: WON }} title={`Ganhas: ${won}`} />}
                {lost > 0 && <div style={{ width: `${(lost / visible.length) * 100}%`, background: LOST }} title={`Perdidas: ${lost}`} />}
              </div>
              <Legend color={WON} label="Ganhas" value={`${won} · ${fmtPercent(Math.round((won / visible.length) * 1000) / 10)}`} sub={`${money(visible.filter((x) => x.outcome === "Ganha").reduce((a, x) => a + x.refunded, 0))} reembolsado`} />
              <Legend color={LOST} label="Perdidas" value={`${lost} · ${fmtPercent(Math.round((lost / visible.length) * 1000) / 10)}`} sub={`${money(visible.filter((x) => x.outcome === "Perdida").reduce((a, x) => a + x.refunded, 0))} reembolsado`} />
              <p className="text-xs text-muted-foreground">Perdida = reembolso de {config.outcome?.lostAtPct ?? 70}% ou mais.</p>
            </div>
          ) : <Empty />}
        </Card>

        <Card title="Reembolsado por tipo" className="xl:col-span-2">
          {byReason.length ? <HBars data={byReason} money={money} /> : <Empty />}
        </Card>

        <Card title="Por canal">
          {byPlatform.length ? <HBars data={byPlatform} money={money} /> : <Empty />}
        </Card>
      </section>
      </>)}

      {view === "cases" && (
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="border-b border-border px-5 py-3 font-medium">Disputas concluídas</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b border-border">
                {["Concluída", "Encomenda", "Cliente", "Tipo", "Canal", "Valor da encomenda", "% reembolso", "Reembolsado", "Fica para a loja", "Resultado"].map((h, i) => (
                  <th key={h} className={cn("whitespace-nowrap px-4 py-3 font-medium", i >= 5 && i <= 8 && "text-right")}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((x) => (
                <tr key={x.r.id} onClick={() => router.push(`${caseHref(config)}#${encodeURIComponent(x.r.id)}`)} className="cursor-pointer whitespace-nowrap border-b border-border last:border-0 hover:bg-muted/40">
                  <td className="px-4 py-3 whitespace-nowrap">{dayShort(x.concludedAt)}</td>
                  <td className="px-4 py-3 font-medium">{String(x.r.order ?? "")}</td>
                  <td className="px-4 py-3">{String(x.r.customer ?? "") || "—"}</td>
                  <td className="px-4 py-3">{x.reason}</td>
                  <td className="px-4 py-3">{x.platform}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{money(x.orderValue)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{fmtPercent(x.pct)}</td>
                  <td className="px-4 py-3 text-right font-medium tabular-nums">{money(x.refunded)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{money(x.kept)}</td>
                  <td className="px-4 py-3">
                    <span className={cn("rounded-md px-2 py-0.5 text-xs font-medium", x.outcome === "Ganha" ? "bg-emerald-500/15 text-emerald-400" : "bg-red-500/15 text-red-400")}>{x.outcome}</span>
                  </td>
                </tr>
              ))}
              {!visible.length && (
                <tr><td colSpan={10} className="px-4 py-12 text-center text-muted-foreground">Ainda não há disputas concluídas neste período.</td></tr>
              )}
            </tbody>
            {visible.length > 1 && (
              <tfoot>
                <tr className="border-t border-border font-medium">
                  <td className="px-4 py-3" colSpan={5}>Total</td>
                  <td className="px-4 py-3 text-right tabular-nums">{money(totalOrders)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{fmtPercent(Math.round(avgPct * 10) / 10)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{money(totalRefunded)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{money(totalKept)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
      )}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      <div className="mt-1 text-sm text-muted-foreground">{sub}</div>
    </div>
  );
}

function Card({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("rounded-xl border border-border bg-card p-5", className)}>
      <div className="mb-4 font-medium">{title}</div>
      {children}
    </div>
  );
}

const Empty = () => <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">Sem disputas concluídas neste período.</div>;

function Legend({ color, label, value, sub }: { color: string; label: string; value: string; sub: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-1.5 size-2.5 shrink-0 rounded-sm" style={{ background: color }} />
      <div className="flex-1">
        <div className="flex justify-between gap-2 text-sm"><span>{label}</span><span className="font-medium tabular-nums">{value}</span></div>
        <div className="text-xs text-muted-foreground">{sub}</div>
      </div>
    </div>
  );
}

/** Barras horizontais com o nome e o valor escritos (um só tom: mostra quantidade). */
function HBars({ data, money }: { data: { label: string; value: number; count: number }[]; money: (n: number) => string }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <ul className="space-y-3">
      {data.map((d) => (
        <li key={d.label} title={`${d.label}: ${money(d.value)} em ${d.count} disputa${d.count === 1 ? "" : "s"}`}>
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
