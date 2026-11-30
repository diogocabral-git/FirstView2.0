"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { MONTHS_LONG, MONTHS_SHORT } from "@/lib/dates";

type YM = { y: number; m: number };

/** Botão com o mês; ao carregar abre os 12 meses do ano (com setas para mudar de ano). */
export function MonthPicker({ value, onChange, disabled, label }: { value: YM; onChange: (v: YM) => void; disabled?: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(value.y);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        disabled={disabled}
        onClick={() => {
          setYear(value.y);
          setOpen((o) => !o);
        }}
        className="flex items-center gap-2 px-4 py-1.5 text-sm font-medium hover:bg-muted disabled:hover:bg-transparent"
      >
        <CalendarDays className="size-4" />
        {label ?? `${MONTHS_LONG[value.m]} de ${value.y}`}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-72 rounded-xl border border-border bg-card p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <button aria-label="Ano anterior" onClick={() => setYear((y) => y - 1)} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              <ChevronLeft className="size-4" />
            </button>
            <span className="text-sm font-semibold">{year}</span>
            <button aria-label="Ano seguinte" onClick={() => setYear((y) => y + 1)} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              <ChevronRight className="size-4" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS_SHORT.map((name, m) => {
              const selected = year === value.y && m === value.m;
              return (
                <button
                  key={name}
                  onClick={() => {
                    onChange({ y: year, m });
                    setOpen(false);
                  }}
                  className={cn("rounded-lg py-2 text-sm capitalize", selected ? "bg-primary font-medium text-primary-foreground" : "hover:bg-muted")}
                >
                  {name}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
