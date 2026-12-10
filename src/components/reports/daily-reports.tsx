"use client";

import { useRef, useState } from "react";
import { TopProducts } from "@/components/reports/top-products";
import { ClipboardCopy, Download } from "lucide-react";
import { PeriodSelect, periodDates, type Period } from "@/components/ui/range-picker";
import { toBlob, toPng } from "html-to-image";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { useMounted, useStore, useStoreTick, readStore } from "@/lib/store";
import { addDays, asDate, dayShort, MONTHS_LONG, todayInLisbon, WEEKDAYS_LONG, weekdayShort } from "@/lib/dates";
import { computeDay, cvrOf, defaultFeeSettings, FEES_KEY, isTracked, blankMonth, monthStorageKey, type DayInput, type FeeSettings } from "@/lib/profit-sheet";
import { fmtInt, fmtMoney, fmtPct } from "@/components/profit-sheet/format";

// O Daily Report é só a folha do dia, gerada a partir do que foi preenchido na Profit Sheet.

function profitSheetDay(date: string): DayInput | undefined {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7)) - 1;
  return readStore(monthStorageKey(y, m), () => blankMonth(y, m)).find((d) => d.date === date);
}

type Tone = "pos" | "mid" | "neg" | undefined;
const roasTone = (roas: number | null, profit: number): Tone =>
  roas === null ? (profit >= 0 ? "pos" : "neg") : roas < 1.7 ? "neg" : roas <= 2 ? "mid" : "pos";

export function DailyReports() {
  const mounted = useMounted();
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return <DailyReportsInner />;
}

function DailyReportsInner() {
  useStoreTick(); // volta a desenhar quando a Profit Sheet muda
  const [today] = useState(todayInLisbon);
  const [fees] = useStore<FeeSettings>(FEES_KEY, () => defaultFeeSettings);
  const [period, setPeriod] = useState<Period>(() => ({ range: "7", custom: { from: today, to: today } }));
  const span = periodDates(period.range, today, period.custom);
  const last = span.to > today ? today : span.to;
  const [picked, setDate] = useState<string | null>(null);
  const date = picked && picked >= span.from && picked <= last ? picked : last;
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const psDay = profitSheetDay(date);
  const tracked = !!psDay && isTracked(psDay);
  const r = tracked ? computeDay(psDay, fees) : null;
  const days: string[] = [];
  for (let x = span.from; x <= last; x = addDays(x, 1)) days.push(x);

  async function copyImage() {
    if (!cardRef.current) return;
    try {
      const blob = await toBlob(cardRef.current, { pixelRatio: 2, backgroundColor: "#ffffff" });
      if (!blob) throw new Error("sem imagem");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopied("ok");
    } catch {
      setCopied("fail");
    }
    setTimeout(() => setCopied(null), 3000);
  }

  async function downloadImage() {
    if (!cardRef.current) return;
    const url = await toPng(cardRef.current, { pixelRatio: 2, backgroundColor: "#ffffff" });
    const a = document.createElement("a");
    a.href = url;
    a.download = `daily-report-${date}.png`;
    a.click();
  }


  const d = asDate(date);
  const v = (x: string) => (tracked ? x : "—");
  const tone = r ? roasTone(r.roas, r.profit) : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Daily Reports</h1>
          <p className="text-muted-foreground">A folha de cada dia, feita a partir do que preencheste na Profit Sheet.</p>
        </div>
        <PeriodSelect value={period} today={today} onChange={(p) => { setPeriod(p); setDate(null); }} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {days.map((day) => {
          const ps = profitSheetDay(day);
          const has = !!ps && isTracked(ps);
          return (
            <button
              key={day}
              onClick={() => setDate(day)}
              className={cn(
                "flex w-14 flex-col items-center rounded-lg border py-2 text-sm",
                day === date ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted",
              )}
            >
              <span className="text-xs">{weekdayShort(day)}</span>
              <span className="font-semibold">{Number(day.slice(8))}</span>
              <span className={cn("mt-1 size-1.5 rounded-full", has ? "bg-emerald-400" : "bg-red-400")} />
            </button>
          );
        })}
      </div>

      <div className="space-y-3">
        {!tracked && (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
            Este dia ainda não tem dados na{" "}
            <Link href="/profit-sheet" className="font-medium underline">Profit Sheet</Link>. Preenche lá e a folha aparece aqui.
          </p>
        )}

        <div ref={cardRef} className="space-y-4 rounded-xl bg-white p-6 text-sm text-zinc-900">
          <div>
            <p className="text-xs font-semibold tracking-wide text-indigo-600">BCBASE · DAILY REPORT</p>
            <p className="mt-1 text-lg font-bold">
              {WEEKDAYS_LONG[d.getUTCDay()]}, {d.getUTCDate()} de {MONTHS_LONG[d.getUTCMonth()].toLowerCase()} de {d.getUTCFullYear()}
            </p>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
          <Section title="Resultado">
            <Stat label="Lucro" value={v(fmtMoney(r?.profit))} tone={tone} big />
            <Stat label="Margem" value={v(fmtPct(r?.margin))} tone={tone} big />
            <Stat label="Custo total" value={v(fmtMoney(r?.totalCost))} big />
          </Section>
          <Section title="Métricas">
            <Stat label="ATC" value={v(fmtPct(psDay?.atc))} />
            <Stat label="CVR" value={v(fmtPct(psDay ? cvrOf(psDay) : null))} />
          </Section>
          </div>

          <Section title="Receita" wide>
            <Stat label="Receita bruta" value={v(fmtMoney(psDay?.gross))} />
            <Stat label="Descontos" value={v(fmtMoney(psDay?.discounts ?? 0))} />
            <Stat label="Reembolsos" value={v(fmtMoney(psDay?.reversals ?? 0))} />
            <Stat label="Receita líquida" value={v(fmtMoney(r?.netRev))} />
            <Stat label="Encomendas" value={v(fmtInt(psDay?.orders))} />
            <Stat label="AOV" value={v(fmtMoney(psDay?.aov))} />
          </Section>

          <div className="grid gap-4 lg:grid-cols-2">
          <Section title="Custos">
            <Stat label="COGS" value={v(fmtMoney(psDay?.cogs))} />
            <Stat label="COGS %" value={v(fmtPct(r?.cogPct))} />
            <Stat label="Taxas de transação" value={v(fmtMoney(r?.txFee))} />
          </Section>
          <Section title="Anúncios">
            <Stat label="Ads Meta" value={v(fmtMoney(r?.adsMeta))} />
            <Stat label="Ads Google" value={v(fmtMoney(r?.adsGoogle))} />
            <Stat label="Agências" value={v(fmtMoney(r ? r.metaAgency + r.googleAgency : null))} />
          </Section>
          </div>

          {psDay?.note && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase text-zinc-500">Nota</p>
              <p className="whitespace-pre-wrap">{psDay.note}</p>
            </div>
          )}
        </div>

        <div className="flex gap-2">
          <button onClick={copyImage} disabled={!tracked} className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-40">
            <ClipboardCopy className="size-4" />
            {copied === "ok" ? "Copiada! Cola no WhatsApp (Ctrl+V)" : copied === "fail" ? "O browser não deixou copiar" : "Copiar imagem"}
          </button>
          <button aria-label="Descarregar imagem" onClick={downloadImage} disabled={!tracked} className="rounded-lg border border-border bg-card px-3 py-2 hover:bg-muted disabled:opacity-40">
            <Download className="size-4" />
          </button>
        </div>
      </div>

      <TopProducts from={date} to={date} page="/daily-reports" label={`Dia ${dayShort(date)}`} />
    </div>
  );
}

function Section({ title, children, wide }: { title: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-semibold uppercase text-zinc-500">{title}</p>
      <div className={cn("grid grid-cols-3 gap-2", wide && "lg:grid-cols-6")}>{children}</div>
    </div>
  );
}

function Stat({ label, value, tone, big }: { label: string; value: string; tone?: Tone; big?: boolean }) {
  const zero = /^-?0(,0+)?\s?[€%]?$/.test(value.replace(/ /g, " ").trim());
  return (
    <div
      className={cn(
        "rounded-lg border border-zinc-200 p-2.5",
        tone === "pos" && "border-emerald-200 bg-emerald-50",
        tone === "mid" && "border-amber-200 bg-amber-50",
        tone === "neg" && "border-red-200 bg-red-50",
      )}
    >
      <p className="text-xs text-zinc-500">{label}</p>
      <p
        className={cn(
          "font-semibold tabular-nums",
          big && "text-base",
          zero && "font-normal text-zinc-400",
          tone === "pos" && "text-emerald-600",
          tone === "mid" && "text-amber-600",
          tone === "neg" && "text-red-600",
        )}
      >
        {value}
      </p>
    </div>
  );
}
