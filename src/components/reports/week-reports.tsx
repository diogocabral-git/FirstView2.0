"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMounted, useStoreTick } from "@/lib/store";
import { addDays, asDate, MONTHS_LONG, shiftMonth, todayInLisbon, weekStart, WEEKDAYS_SHORT } from "@/lib/dates";
import { getDays, getFeeSettings } from "@/lib/data";
import { computeDay, daysInMonth, isoDate, isTracked } from "@/lib/profit-sheet";
import { expensesBetween, statsBetween } from "@/lib/period-stats";
import { fmtInt, fmtMoney, fmtPct, fmtX } from "@/components/profit-sheet/format";

// Week Reports: escolhe-se o mês e a semana (seg–dom); a tabela mostra os dias dessa semana.

type Tone = "pos" | "mid" | "neg" | null;
const roasTone = (roas: number | null, profit: number): Tone =>
  roas === null ? (profit >= 0 ? "pos" : "neg") : roas < 1.7 ? "neg" : roas <= 2 ? "mid" : "pos";
const toneText = (t: Tone) => (t === "pos" ? "text-emerald-400" : t === "mid" ? "text-amber-400" : t === "neg" ? "text-red-400" : "");
const short = (iso: string) => `${asDate(iso).getUTCDate()}/${asDate(iso).getUTCMonth() + 1}`;
const pct = (a: number, b: number) => (b ? ((a - b) / Math.abs(b)) * 100 : null);

function weeksOfMonth(y: number, m: number) {
  const first = isoDate(y, m, 1);
  const last = isoDate(y, m, daysInMonth(y, m));
  const out: { from: string; to: string }[] = [];
  for (let mon = weekStart(first); mon <= last; mon = addDays(mon, 7)) out.push({ from: mon, to: addDays(mon, 6) });
  return out;
}

export function WeekReports() {
  const mounted = useMounted();
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return <WeekReportsInner />;
}

function WeekReportsInner() {
  const [today] = useState(todayInLisbon);
  const tick = useStoreTick();
  const [ym, setYm] = useState({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) - 1 });
  const weeks = useMemo(() => weeksOfMonth(ym.y, ym.m), [ym]);
  const [weekFrom, setWeekFrom] = useState(() => weekStart(today));
  const week = weeks.find((w) => w.from === weekFrom) ?? weeks.find((w) => w.from <= today && today <= w.to) ?? weeks[0];

  function goMonth(delta: number) {
    const p = shiftMonth(ym.y, ym.m, delta);
    setYm(p);
    const ws = weeksOfMonth(p.y, p.m);
    setWeekFrom((ws.find((w) => w.from <= today && today <= w.to) ?? ws[0]).from);
  }

  const data = useMemo(() => {
    void tick;
    const fees = getFeeSettings();
    const days = getDays(week.from, week.to).map((d) => {
      const tracked = isTracked(d);
      const r = computeDay(d, fees);
      const expenses = d.date <= today ? expensesBetween(d.date, d.date) : 0;
      return { d, tracked, r, expenses };
    });
    const stats = statsBetween(week.from, week.to, today);
    const prev = statsBetween(addDays(week.from, -7), addDays(week.to, -7), today);
    return { days, stats, prev };
  }, [week, today, tick]);

  const { stats: s, prev: p } = data;
  const t = s.totals;
  const tTone = t.days ? roasTone(t.roas, t.profit) : null;
  const profitDays = data.days.filter((x) => x.tracked && x.r.profit > 0).length;
  const tracked = data.days.filter((x) => x.tracked).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Week Reports</h1>
          <p className="text-muted-foreground">Resumo da semana, dia a dia, a partir da Profit Sheet e das despesas.</p>
        </div>
        <div className="flex items-center rounded-lg border border-border bg-card">
          <button aria-label="Mês anterior" onClick={() => goMonth(-1)} className="p-2 hover:bg-muted"><ChevronLeft className="size-4" /></button>
          <span className="w-40 text-center text-sm font-medium">{MONTHS_LONG[ym.m]} {ym.y}</span>
          <button aria-label="Mês seguinte" onClick={() => goMonth(1)} className="p-2 hover:bg-muted"><ChevronRight className="size-4" /></button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {weeks.map((w, i) => (
          <button
            key={w.from}
            onClick={() => setWeekFrom(w.from)}
            className={cn(
              "rounded-lg border px-4 py-2 text-left text-sm",
              w.from === week.from ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted",
            )}
          >
            <span className="block text-xs opacity-80">Semana {i + 1}</span>
            <span className="font-semibold">{short(w.from)} – {short(w.to)}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Stat label="Receita líquida" value={fmtMoney(t.netRev)} delta={pct(t.netRev, p.totals.netRev)} />
        <Stat label="Lucro" value={fmtMoney(t.profit)} delta={pct(t.profit, p.totals.profit)} tone={tTone} />
        <Stat label="Margem" value={fmtPct(t.margin)} tone={tTone} />
        <Stat label="Despesas" value={fmtMoney(s.expenses)} delta={pct(s.expenses, p.expenses)} goodWhenUp={false} />
        <Stat label="Lucro final" hint="Lucro menos despesas" value={fmtMoney(s.finalProfit)} delta={pct(s.finalProfit, p.finalProfit)} strong />
        <Stat label="ROAS" value={fmtX(t.roas)} tone={tTone} sub={`${profitDays} de ${tracked} dias com lucro`} />
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="text-muted-foreground">
            <tr className="border-b border-border">
              {["Dia", "Receita líq.", "Encomendas", "COGS", "Anúncios", "Taxas", "ROAS", "Lucro", "Margem", "Reembolsos", "Despesas", "Lucro final"].map((h, i) => (
                <th key={h} className={cn("px-4 py-3 font-medium", i === 0 ? "text-left" : "text-right")}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.days.map(({ d, tracked, r, expenses }) => {
              const tone = tracked ? roasTone(r.roas, r.profit) : null;
              const fees = r.metaAgency + r.googleAgency + r.txFee - r.cashback;
              const inMonth = d.date.slice(0, 7) === isoDate(ym.y, ym.m, 1).slice(0, 7);
              return (
                <tr key={d.date} className={cn("border-b border-border", d.date === today && "bg-primary/5", !inMonth && "opacity-60")}>
                  <td className="whitespace-nowrap px-4 py-3 font-medium">
                    {short(d.date)} <span className="font-normal text-muted-foreground">{WEEKDAYS_SHORT[asDate(d.date).getUTCDay()]}</span>
                  </td>
                  {!tracked ? (
                    <td colSpan={11} className="px-4 py-3 text-right text-muted-foreground">{d.date > today ? "—" : "Sem dados"}</td>
                  ) : (
                    <>
                      <Num v={fmtMoney(r.netRev)} />
                      <Num v={fmtInt(d.orders)} />
                      <Num v={fmtMoney(d.cogs)} />
                      <Num v={fmtMoney(r.adSpend)} />
                      <Num v={fmtMoney(fees)} />
                      <Num v={fmtX(r.roas)} className={toneText(tone)} />
                      <Num v={fmtMoney(r.profit)} className={toneText(tone)} />
                      <Num v={fmtPct(r.margin)} className={toneText(tone)} />
                      <Num v={fmtMoney(d.reversals ?? 0)} />
                      <Num v={fmtMoney(expenses)} />
                      <Num v={fmtMoney(r.profit - expenses)} className={cn("font-semibold", r.profit - expenses >= 0 ? "text-emerald-400" : "text-red-400")} />
                    </>
                  )}
                </tr>
              );
            })}
            <tr className="bg-[#262d55] font-semibold">
              <td className="border-l-4 border-l-primary px-4 py-3 text-white">Semana</td>
              {t.days === 0 ? (
                <td colSpan={11} className="px-4 py-3 text-right text-white/70">Sem dados</td>
              ) : (
                <>
                  <Num v={fmtMoney(t.netRev)} />
                  <Num v={fmtInt(t.orders)} />
                  <Num v={fmtMoney(t.cogs)} />
                  <Num v={fmtMoney(t.adSpend)} />
                  <Num v={fmtMoney(t.metaAgency + t.googleAgency + t.txFee - t.cashback)} />
                  <Num v={fmtX(t.roas)} className={toneText(tTone)} />
                  <Num v={fmtMoney(t.profit)} className={toneText(tTone)} />
                  <Num v={fmtPct(t.margin)} className={toneText(tTone)} />
                  <Num v={fmtMoney(t.reversals)} />
                  <Num v={fmtMoney(s.expenses)} />
                  <Num v={fmtMoney(s.finalProfit)} className={s.finalProfit >= 0 ? "text-emerald-400" : "text-red-400"} />
                </>
              )}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Num({ v, className }: { v: string; className?: string }) {
  const zero = /^-?0(,0+)?\s?[€%×]?$/.test(v.replace(/ /g, " ").trim());
  return <td className={cn("whitespace-nowrap px-4 py-3 text-right tabular-nums", className, zero && "font-normal text-muted-foreground")}>{v}</td>;
}

function Stat(props: { label: string; value: string; delta?: number | null; goodWhenUp?: boolean; sub?: string; hint?: string; strong?: boolean; tone?: Tone }) {
  const d = props.delta;
  const good = d === null || d === undefined ? null : (props.goodWhenUp ?? true) ? d >= 0 : d <= 0;
  return (
    <div
      className={cn(
        "rounded-xl border border-border bg-card p-4",
        props.strong && "border-primary/50",
        props.tone === "pos" && "bg-emerald-500/10",
        props.tone === "mid" && "bg-amber-500/10",
        props.tone === "neg" && "bg-red-500/10",
      )}
      title={props.hint}
    >
      <p className="text-sm text-muted-foreground">{props.label}</p>
      <p className={cn("mt-1 text-xl font-semibold tabular-nums", toneText(props.tone ?? null))}>{props.value}</p>
      {d !== null && d !== undefined && Number.isFinite(d) ? (
        <p className={cn("text-xs", good ? "text-emerald-400" : "text-red-400")}>
          {d > 0 ? "+" : ""}{d.toFixed(1).replace(".", ",")}% vs semana anterior
        </p>
      ) : (
        props.sub && <p className="text-xs text-muted-foreground">{props.sub}</p>
      )}
    </div>
  );
}
