"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMounted, useStore } from "@/lib/store";
import { shiftMonth, todayInLisbon, weekdayShort } from "@/lib/dates";
import { daysInMonth, isoDate } from "@/lib/profit-sheet";
import { useUsername } from "@/lib/supabase/use-username";
import { MonthPicker } from "@/components/ui/month-picker";
import { parseNumber } from "@/components/profit-sheet/format";

/** Registo de horas da equipa de apoio (partilhado por todas as lojas). */
export const WORK_HOURS_KEY = "fv.v2.workhours";

type Day = { minutes: number | null; amount: number | null; note?: string; by?: string; at?: string };
type WorkLog = { rate: number | null; days: Record<string, Day> };
const emptyLog = (): WorkLog => ({ rate: null, days: {} });

/** "2", "2:30", "2h30", "1,5" → minutos. Vazio → null; inválido → undefined. */
export function parseHours(text: string): number | null | undefined {
  const t = text.trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return null;
  const hm = t.match(/^(\d{1,2})(?:[:h](\d{1,2})?m?)?$/);
  if (hm) {
    const m = Number(hm[2] ?? 0);
    return m < 60 ? Number(hm[1]) * 60 + m : undefined;
  }
  const dec = Number(t.replace(",", "."));
  return Number.isFinite(dec) && dec >= 0 && dec <= 24 ? Math.round(dec * 60) : undefined;
}
export const fmtHours = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const money = (n: number) => n.toLocaleString("pt-PT", { style: "currency", currency: "EUR" });

export function WorkHours() {
  const mounted = useMounted();
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return <Inner />;
}

function Inner() {
  const [today] = useState(todayInLisbon);
  const [log, setLog] = useStore<WorkLog>(WORK_HOURS_KEY, emptyLog);
  const username = useUsername();
  const [ym, setYm] = useState(() => ({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) - 1 }));
  const dates = Array.from({ length: daysInMonth(ym.y, ym.m) }, (_, i) => isoDate(ym.y, ym.m, i + 1));

  const amountOf = (d: Day | undefined) => (d?.amount != null ? d.amount : d?.minutes && log.rate ? (d.minutes / 60) * log.rate : 0);
  const totalMin = dates.reduce((a, d) => a + (log.days[d]?.minutes ?? 0), 0);
  const totalAmount = dates.reduce((a, d) => a + amountOf(log.days[d]), 0);
  const workedDays = dates.filter((d) => (log.days[d]?.minutes ?? 0) > 0).length;

  const save = (date: string, patch: Partial<Day>) =>
    setLog((prev) => {
      const base: Day = prev.days[date] ?? { minutes: null, amount: null };
      const next: Day = { ...base, ...patch, by: username ?? undefined, at: new Date().toISOString() };
      const days = { ...prev.days };
      if (next.minutes == null && next.amount == null && !next.note) delete days[date];
      else days[date] = next;
      return { ...prev, days };
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/disputes" className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Disputas e reclamações
          </Link>
          <h1 className="text-2xl font-semibold">Horas de trabalho</h1>
          <p className="text-muted-foreground">Registo diário das horas trabalhadas no apoio ao cliente.</p>
        </div>
        <div className="flex items-center rounded-lg border border-border bg-card">
          <button aria-label="Mês anterior" onClick={() => setYm(shiftMonth(ym.y, ym.m, -1))} className="p-2 text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4" /></button>
          <div className="border-x border-border"><MonthPicker value={ym} onChange={setYm} /></div>
          <button aria-label="Mês seguinte" onClick={() => setYm(shiftMonth(ym.y, ym.m, 1))} className="p-2 text-muted-foreground hover:text-foreground"><ChevronRight className="size-4" /></button>
        </div>
      </div>

      <section className="grid gap-4 sm:grid-cols-3">
        <Stat label="Horas no mês" value={fmtHours(totalMin)} sub={`${workedDays} dia${workedDays === 1 ? "" : "s"} com horas`} />
        <Stat label="Valor do mês" value={money(totalAmount)} sub={log.rate ? `${money(log.rate)} por hora` : "valores escritos à mão"} />
        <div className="rounded-xl border border-border bg-card p-5">
          <label htmlFor="rate" className="text-sm text-muted-foreground">Valor por hora (opcional)</label>
          <div className="mt-1 flex items-center gap-2">
            <input
              id="rate"
              key={String(log.rate)}
              defaultValue={log.rate != null ? log.rate.toFixed(2).replace(".", ",") : ""}
              placeholder="Ex.: 8,50"
              inputMode="decimal"
              onBlur={(e) => {
                const v = e.target.value.trim() ? parseNumber(e.target.value) : null;
                setLog((prev) => ({ ...prev, rate: v != null && Number.isFinite(v) && v > 0 ? v : null }));
              }}
              className="w-32 rounded-lg border border-border bg-background px-3 py-1.5 text-lg font-semibold outline-none focus:border-primary"
            />
            <span className="text-muted-foreground">€ / hora</span>
          </div>
          <div className="mt-1 text-sm text-muted-foreground">Calcula o valor dos dias sem valor escrito.</div>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-4 py-3 font-medium">Data</th>
              <th className="px-4 py-3 font-medium">Horas</th>
              <th className="px-4 py-3 font-medium">Valor</th>
              <th className="px-4 py-3 font-medium">Notas</th>
            </tr>
          </thead>
          <tbody>
            {dates.map((date) => {
              const d = log.days[date];
              const future = date > today;
              const weekend = ["sáb", "dom"].includes(weekdayShort(date));
              return (
                <tr key={date} className={cn("border-b border-border", date === today && "bg-primary/5", weekend && "bg-muted/20")}>
                  <td className="whitespace-nowrap px-4 py-2">
                    <span className="tabular-nums">{date.slice(8)}/{date.slice(5, 7)}/{date.slice(0, 4)}</span>
                    <span className="ml-2 text-muted-foreground">{weekdayShort(date)}</span>
                    {date === today && <span className="ml-2 text-xs text-primary">hoje</span>}
                  </td>
                  <td className="px-4 py-2">
                    <HoursInput value={d?.minutes ?? null} disabled={future} onSave={(minutes) => save(date, { minutes })} />
                  </td>
                  <td className="px-4 py-2">
                    <input
                      key={`${date}-${d?.amount ?? ""}`}
                      aria-label={`Valor ${date}`}
                      defaultValue={d?.amount != null ? d.amount.toFixed(2).replace(".", ",") : ""}
                      placeholder={d?.minutes && log.rate ? amountOf(d).toFixed(2).replace(".", ",") : "0,00"}
                      disabled={future}
                      inputMode="decimal"
                      onBlur={(e) => {
                        const raw = e.target.value.trim();
                        const v = raw ? parseNumber(raw) : null;
                        if (v !== null && !Number.isFinite(v)) return;
                        if (v !== (d?.amount ?? null)) save(date, { amount: v });
                      }}
                      className={cell}
                    />
                  </td>
                  <td className="px-4 py-2">
                    <input
                      key={`${date}-n-${d?.note ?? ""}`}
                      aria-label={`Notas ${date}`}
                      defaultValue={d?.note ?? ""}
                      disabled={future}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v !== (d?.note ?? "")) save(date, { note: v || undefined });
                      }}
                      className={cn(cell, "w-full min-w-40 text-left")}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="bg-muted/40 font-semibold">
              <td className="px-4 py-3">Total do mês</td>
              <td className="px-4 py-3 tabular-nums">{fmtHours(totalMin)}</td>
              <td className="px-4 py-3 tabular-nums">{money(totalAmount)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </section>
    </div>
  );
}

const cell = "w-28 rounded-md border border-transparent bg-transparent px-2 py-1 tabular-nums outline-none hover:border-border focus:border-primary focus:bg-background disabled:opacity-40";

function HoursInput({ value, disabled, onSave }: { value: number | null; disabled?: boolean; onSave: (min: number | null) => void }) {
  const [bad, setBad] = useState(false);
  return (
    <input
      key={String(value)}
      defaultValue={value != null ? fmtHours(value) : ""}
      placeholder="00:00"
      disabled={disabled}
      title="Ex.: 2, 2:30 ou 1,5"
      onBlur={(e) => {
        const v = parseHours(e.target.value);
        if (v === undefined) return setBad(true);
        setBad(false);
        e.target.value = v != null ? fmtHours(v) : "";
        if (v !== value) onSave(v);
      }}
      className={cn(cell, bad && "border-red-400")}
    />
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
