"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { MONTHS_LONG, MONTHS_SHORT, dayShort, monthKey } from "@/lib/dates";

type YM = { y: number; m: number };
export type DayRange = { from: string; to: string } | null;

const pad = (n: number) => String(n).padStart(2, "0");
const WEEK = ["S", "T", "Q", "Q", "S", "S", "D"];

/** Como o seletor de mês da Profit Sheet, com os dias do mês por baixo:
 *  um clique escolhe um dia, um segundo clique fecha o intervalo. */
export function PeriodPicker({ value, range, today, onChange }: { value: YM; range: DayRange; today: string; onChange: (ym: YM, range: DayRange) => void }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<YM>(value);
  const [start, setStart] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const label = !range
    ? `${MONTHS_LONG[value.m]} ${value.y}`
    : range.from === range.to
      ? dayShort(range.from)
      : `${dayShort(range.from)} – ${dayShort(range.to)}`;

  const days = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate();
  const offset = (new Date(Date.UTC(view.y, view.m, 1)).getUTCDay() + 6) % 7; // segunda primeiro
  const iso = (d: number) => `${monthKey(view.y, view.m)}-${pad(d)}`;
  const inRange = (d: string) => (start ? d === start : !!range && d >= range.from && d <= range.to);

  function pickDay(d: string) {
    if (!start) {
      setStart(d);
      onChange(view, { from: d, to: d });
      return;
    }
    const [from, to] = d < start ? [d, start] : [start, d];
    setStart(null);
    onChange(view, { from, to });
    setOpen(false);
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => {
          setView(value);
          setStart(null);
          setOpen((o) => !o);
        }}
        className="flex items-center gap-2 px-4 py-1.5 text-sm font-medium hover:bg-muted"
      >
        <CalendarDays className="size-4" />
        {label}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-72 space-y-3 rounded-xl border border-border bg-card p-3 shadow-xl">
          <div className="flex items-center justify-between">
            <button aria-label="Ano anterior" onClick={() => setView((v) => ({ ...v, y: v.y - 1 }))} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              <ChevronLeft className="size-4" />
            </button>
            <span className="text-sm font-semibold">{view.y}</span>
            <button aria-label="Ano seguinte" onClick={() => setView((v) => ({ ...v, y: v.y + 1 }))} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              <ChevronRight className="size-4" />
            </button>
          </div>
          <div className="grid grid-cols-6 gap-1">
            {MONTHS_SHORT.map((name, m) => (
              <button
                key={name}
                onClick={() => {
                  setView({ y: view.y, m });
                  setStart(null);
                  onChange({ y: view.y, m }, null);
                }}
                className={cn(
                  "rounded-lg py-1.5 text-xs capitalize",
                  view.m === m ? (!range && value.y === view.y && value.m === m ? "bg-primary font-medium text-primary-foreground" : "bg-muted font-medium") : "hover:bg-muted",
                )}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="border-t border-border pt-3">
            <div className="grid grid-cols-7 gap-1 text-center text-xs">
              {WEEK.map((w, i) => <span key={i} className="py-1 text-muted-foreground">{w}</span>)}
              {Array.from({ length: offset }, (_, i) => <span key={`e${i}`} />)}
              {Array.from({ length: days }, (_, i) => {
                const d = iso(i + 1);
                return (
                  <button
                    key={d}
                    onClick={() => pickDay(d)}
                    className={cn(
                      "rounded-md py-1.5 tabular-nums",
                      inRange(d) ? "bg-primary font-medium text-primary-foreground" : "hover:bg-muted",
                      d === today && !inRange(d) && "ring-1 ring-primary/60",
                    )}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{start ? "Escolhe o último dia (ou o mesmo para um só dia)." : "Escolhe um dia, ou dois para um intervalo."}</p>
          </div>
          <div className="flex justify-between border-t border-border pt-2 text-sm">
            <button
              onClick={() => {
                onChange(view, null);
                setOpen(false);
              }}
              className="rounded-md px-2 py-1 text-primary hover:bg-muted"
            >
              Mês inteiro
            </button>
            <button
              onClick={() => {
                const t = { y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) - 1 };
                onChange(t, { from: today, to: today });
                setOpen(false);
              }}
              className="rounded-md px-2 py-1 text-primary hover:bg-muted"
            >
              Hoje
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
