"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { addDays } from "@/lib/dates";

// Seletor de datas usado em todo o site: Este mês, 7/30/90 dias ou uma data personalizada (um dia ou intervalo).

export type Range = "month" | "7" | "30" | "90" | "custom";
export type Custom = { from: string; to: string };
export const ranges: { key: Range; label: string }[] = [
  { key: "month", label: "Este mês" },
  { key: "7", label: "7 dias" },
  { key: "30", label: "30 dias" },
  { key: "90", label: "90 dias" },
];

const shortDate = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}/${iso.slice(2, 4)}`;
export const customLabel = (c: Custom) => (c.from === c.to ? shortDate(c.from) : `${shortDate(c.from)} – ${shortDate(c.to)}`);

/** Datas de um período nas páginas de registo: "Este mês" é o mês inteiro; 7/30/90 dias acabam hoje. */
export function periodDates(range: Range, today: string, custom: Custom): Custom {
  if (range === "custom") return custom;
  if (range === "month") {
    const y = Number(today.slice(0, 4));
    const m = Number(today.slice(5, 7));
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { from: `${today.slice(0, 7)}-01`, to: `${today.slice(0, 7)}-${String(last).padStart(2, "0")}` };
  }
  return { from: addDays(today, -(Number(range) - 1)), to: today };
}

/** Estado do seletor: período escolhido + datas personalizadas. */
export type Period = { range: Range; custom: Custom };
export const initialPeriod = (today: string): Period => ({ range: "month", custom: { from: `${today.slice(0, 7)}-01`, to: today } });

/** Seletor já ligado a um Period (para não repetir o onChange em cada página). */
export function PeriodSelect({ value, today, onChange, allowFuture }: { value: Period; today: string; onChange: (p: Period) => void; allowFuture?: boolean }) {
  return <RangePicker range={value.range} custom={value.custom} today={today} allowFuture={allowFuture} onChange={(r, c) => onChange({ range: r, custom: c ?? value.custom })} />;
}

export function RangePicker(props: { range: Range; custom: Custom; today: string; allowFuture?: boolean; onChange: (r: Range, c?: Custom) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Custom>(props.custom);
  const [single, setSingle] = useState(props.custom.from === props.custom.to);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const label = props.range === "custom" ? customLabel(props.custom) : ranges.find((r) => r.key === props.range)?.label;
  const valid = !!draft.from && (single || (!!draft.to && draft.from <= draft.to));


  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => {
          setDraft(props.custom);
          setSingle(props.custom.from === props.custom.to);
          setOpen((o) => !o);
        }}
        className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium hover:bg-muted"
      >
        <CalendarDays className="size-4 text-muted-foreground" />
        {label}
        <ChevronDown className="size-4 text-muted-foreground" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-72 rounded-xl border border-border bg-card p-1.5 shadow-xl">
          {ranges.map((r) => (
            <button
              key={r.key}
              onClick={() => {
                props.onChange(r.key);
                setOpen(false);
              }}
              className={cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-muted", props.range === r.key && "bg-muted")}
            >
              <Check className={cn("size-4 text-primary", props.range !== r.key && "invisible")} />
              {r.label}
            </button>
          ))}
          <div className="mt-1 space-y-2 border-t border-border p-2.5">
            <p className="flex items-center gap-2 text-sm font-medium">
              <Check className={cn("size-4 text-primary", props.range !== "custom" && "invisible")} />
              Data personalizada
            </p>
            <div className="flex rounded-md border border-border p-0.5 text-xs">
              {[["Um dia", true], ["Intervalo", false]].map(([l, v]) => (
                <button key={String(l)} onClick={() => setSingle(v as boolean)} className={cn("flex-1 rounded px-2 py-1", single === v ? "bg-muted font-medium" : "text-muted-foreground")}>
                  {l}
                </button>
              ))}
            </div>
            <MonthCalendar
              single={single}
              value={draft}
              max={props.allowFuture ? undefined : props.today}
              onChange={setDraft}
            />
            <p className="text-center text-xs text-muted-foreground">
              {single ? (draft.from ? shortDate(draft.from) : "Escolhe um dia") : draft.from && draft.to ? `${shortDate(draft.from)} – ${shortDate(draft.to)}` : draft.from ? `${shortDate(draft.from)} – escolhe o fim` : "Escolhe o início"}
            </p>
            <button
              disabled={!valid}
              onClick={() => {
                props.onChange("custom", single ? { from: draft.from, to: draft.from } : draft);
                setOpen(false);
              }}
              className="w-full rounded-md bg-primary py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-40"
            >
              Aplicar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const MONTHS_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WEEK_PT = ["S", "T", "Q", "Q", "S", "S", "D"];
const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Calendário de um mês, com setas e escolha do mês/ano. Um dia: um clique. Intervalo: início e fim. */
function MonthCalendar({ single, value, max, onChange }: { single: boolean; value: Custom; max?: string; onChange: (c: Custom) => void }) {
  const base = value.from || max || new Date().toISOString().slice(0, 10);
  const [view, setView] = useState({ y: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) - 1 });
  // Intervalo: true quando já há início e o próximo clique é o fim.
  const [picking, setPicking] = useState(false);
  const days = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(view.y, view.m, 1)).getUTCDay() + 6) % 7; // semana começa à segunda
  const move = (n: number) => setView((v) => ({ y: v.y + Math.floor((v.m + n) / 12), m: (((v.m + n) % 12) + 12) % 12 }));
  const thisYear = Number((max ?? new Date().toISOString()).slice(0, 4));
  const years = Array.from({ length: 6 }, (_, i) => thisYear - 4 + i).filter((y) => !max || y <= thisYear);

  const pick = (d: string) => {
    if (single) return onChange({ from: d, to: d });
    if (!picking) {
      onChange({ from: d, to: "" });
      setPicking(true);
    } else {
      onChange(d < value.from ? { from: d, to: value.from } : { from: value.from, to: d });
      setPicking(false);
    }
  };

  return (
    <div className="select-none">
      <div className="mb-1.5 flex items-center gap-1">
        <button type="button" aria-label="Mês anterior" onClick={() => move(-1)} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <ChevronLeft className="size-4" />
        </button>
        <select aria-label="Mês" value={view.m} onChange={(e) => setView((v) => ({ ...v, m: Number(e.target.value) }))} className="min-w-0 flex-1 rounded-md border border-border bg-background px-1.5 py-1 text-sm capitalize text-foreground">
          {MONTHS_PT.map((n, i) => (
            <option key={n} value={i}>{n}</option>
          ))}
        </select>
        <select aria-label="Ano" value={view.y} onChange={(e) => setView((v) => ({ ...v, y: Number(e.target.value) }))} className="rounded-md border border-border bg-background px-1.5 py-1 text-sm text-foreground">
          {(years.includes(view.y) ? years : [...years, view.y].sort()).map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
        <button type="button" aria-label="Mês seguinte" onClick={() => move(1)} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-y-0.5 text-center text-xs">
        {WEEK_PT.map((w, i) => (
          <span key={i} className="py-1 text-muted-foreground">{w}</span>
        ))}
        {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const d = iso(view.y, view.m, i + 1);
          const disabled = !!max && d > max;
          const end = value.to || value.from;
          const isEdge = d === value.from || d === value.to;
          const inRange = !!value.from && d > value.from && d < end;
          return (
            <button
              type="button"
              key={d}
              disabled={disabled}
              onClick={() => pick(d)}
              className={cn(
                "rounded-md py-1.5 tabular-nums",
                disabled ? "cursor-not-allowed text-muted-foreground/40" : "hover:bg-muted",
                inRange && "rounded-none bg-primary/15",
                isEdge && "bg-primary font-semibold text-primary-foreground hover:bg-primary",
              )}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}
