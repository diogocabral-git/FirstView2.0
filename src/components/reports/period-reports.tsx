"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { useMounted, useStoreTick } from "@/lib/store";
import { MONTHS_LONG, monthKey, shiftMonth, todayInLisbon } from "@/lib/dates";
import { daysInMonth, isoDate } from "@/lib/profit-sheet";
import { PeriodSelect, periodDates, type Period } from "@/components/ui/range-picker";
import { lastWeeks, statsBetween, type PeriodStats } from "@/lib/period-stats";
import { fmtMoney, fmtPct, fmtX } from "@/components/profit-sheet/format";

type Props = { period: "week" | "month" };

export function PeriodReports(props: Props) {
  const mounted = useMounted();
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return <PeriodReportsInner {...props} />;
}

/** Meses (do mais recente para o mais antigo) que tocam no intervalo. */
function monthsIn(from: string, to: string) {
  const out: { y: number; m: number }[] = [];
  let y = Number(to.slice(0, 4));
  let m = Number(to.slice(5, 7)) - 1;
  while (monthKey(y, m) >= from.slice(0, 7)) {
    out.push({ y, m });
    ({ y, m } = shiftMonth(y, m, -1));
  }
  return out;
}

const pct = (a: number, b: number) => (b ? ((a - b) / Math.abs(b)) * 100 : null);

function PeriodReportsInner({ period }: Props) {
  const [today] = useState(todayInLisbon);
  const tick = useStoreTick();
  // Por omissão: os últimos 12 meses. Cada mês fica cortado às datas escolhidas.
  const [range, setRange] = useState<Period>(() => {
    const p = shiftMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, -11);
    return { range: "custom", custom: { from: isoDate(p.y, p.m, 1), to: today } };
  });
  const span = periodDates(range.range, today, range.custom);
  const rows = useMemo(() => {
    void tick;
    const list =
      period === "week"
        ? lastWeeks(today, 12)
        : monthsIn(span.from, span.to).map(({ y, m }) => {
            const from = isoDate(y, m, 1) < span.from ? span.from : isoDate(y, m, 1);
            const last = isoDate(y, m, daysInMonth(y, m));
            return statsBetween(from, last > span.to ? span.to : last, today, "", monthKey(y, m));
          });
    return list.map((r) =>
      period === "month" ? { ...r, label: `${MONTHS_LONG[Number(r.key.slice(5, 7)) - 1]} ${r.key.slice(0, 4)}` } : r,
    );
  }, [period, today, tick, span.from, span.to]);

  const [selected, setSelected] = useState(0);
  const current = rows[selected];
  const previous = rows[selected + 1];
  const title = period === "week" ? "Week Reports" : "Monthly Reports";
  const unit = period === "week" ? "semana" : "mês";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-muted-foreground">
            Resumo por {unit}, calculado a partir da Profit Sheet e das despesas.
          </p>
        </div>
        {period === "month" && <PeriodSelect value={range} today={today} onChange={(p) => { setRange(p); setSelected(0); }} />}
      </div>

      {current && (
        <section className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {period === "week" ? "Semana selecionada" : "Mês selecionado"}: <b className="text-foreground">{current.label}</b>
            {current.from <= today && today <= current.to && <span> (em curso)</span>}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <Stat label="Receita líquida" value={fmtMoney(current.totals.netRev)} delta={previous && pct(current.totals.netRev, previous.totals.netRev)} />
            <Stat label="Lucro (Profit Sheet)" value={fmtMoney(current.totals.profit)} delta={previous && pct(current.totals.profit, previous.totals.profit)} />
            <Stat label="Despesas" value={fmtMoney(current.expenses)} delta={previous && pct(current.expenses, previous.expenses)} goodWhenUp={false} />
            <Stat label="Lucro final" hint="Lucro da Profit Sheet menos despesas, reembolsos e chargebacks, mais reembolsos de fornecedores" value={fmtMoney(current.finalProfit)} delta={previous && pct(current.finalProfit, previous.finalProfit)} strong />
            <Stat label="ROAS" value={fmtX(current.totals.roas)} sub={`break-even ${fmtX(current.breakEven)}`} />
          </div>
        </section>
      )}

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="text-muted-foreground">
            <tr className="border-b border-border">
              {[period === "week" ? "Semana" : "Mês", "Receita líq.", "COGS", "Anúncios", "Taxas", "ROAS", "Lucro", "Margem", "Reembolsos", "Despesas", "Lucro final"].map((h, i) => (
                <th key={h} className={cn("px-4 py-3 font-medium", i === 0 ? "text-left" : "text-right")}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r: PeriodStats, i) => {
              const t = r.totals;
              const fees = t.metaAgency + t.googleAgency + t.txFee - t.cashback;
              const empty = t.days === 0;
              return (
                <tr
                  key={r.key}
                  onClick={() => setSelected(i)}
                  className={cn("cursor-pointer border-b border-border last:border-0 hover:bg-muted/50", i === selected && "bg-primary/10")}
                >
                  <td className="whitespace-nowrap px-4 py-3 font-medium">{r.label}</td>
                  {empty ? (
                    <td colSpan={10} className="px-4 py-3 text-right text-muted-foreground">Sem dados</td>
                  ) : (
                    <>
                      <td className="px-4 py-3 text-right tabular-nums">{fmtMoney(t.netRev)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{fmtMoney(t.cogs)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{fmtMoney(t.adSpend)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{fmtMoney(fees)}</td>
                      <td className={cn("px-4 py-3 text-right tabular-nums", r.breakEven && t.roas !== null && (t.roas >= r.breakEven ? "text-emerald-400" : "text-red-400"))}>{fmtX(t.roas)}</td>
                      <td className={cn("px-4 py-3 text-right tabular-nums", t.profit >= 0 ? "text-emerald-400" : "text-red-400")}>{fmtMoney(t.profit)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{fmtPct(t.margin)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{fmtMoney(t.reversals)} <span className="text-muted-foreground">({fmtPct(r.refundRate)})</span></td>
                      <td className="px-4 py-3 text-right tabular-nums">{fmtMoney(r.expenses)}</td>
                      <td className={cn("px-4 py-3 text-right font-semibold tabular-nums", r.finalProfit >= 0 ? "text-emerald-400" : "text-red-400")}>{fmtMoney(r.finalProfit)}</td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Stat(props: { label: string; value: string; delta?: number | null | undefined; goodWhenUp?: boolean; sub?: string; hint?: string; strong?: boolean }) {
  const d = props.delta;
  const good = d === null || d === undefined ? null : (props.goodWhenUp ?? true) ? d >= 0 : d <= 0;
  return (
    <div className={cn("rounded-xl border border-border bg-card p-4", props.strong && "border-primary/50")} title={props.hint}>
      <p className="text-sm text-muted-foreground">{props.label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{props.value}</p>
      {d !== null && d !== undefined && Number.isFinite(d) ? (
        <p className={cn("text-xs", good ? "text-emerald-400" : "text-red-400")}>
          {d > 0 ? "+" : ""}{d.toFixed(1).replace(".", ",")}% vs anterior
        </p>
      ) : (
        props.sub && <p className="text-xs text-muted-foreground">{props.sub}</p>
      )}
    </div>
  );
}
