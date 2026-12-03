"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowLeft, Layers } from "lucide-react";
import { ALL_STORES, readStoreFor, setActiveStore, useActiveStoreName, useMounted } from "@/lib/store";
import { addDays, dayShort, todayInLisbon, weekStart, MONTHS_LONG } from "@/lib/dates";
import { blankMonth, defaultFeeSettings, FEES_KEY, isTracked, monthStorageKey, sumDays, type DayInput, type FeeSettings } from "@/lib/profit-sheet";
import { StoreCards, useStores, type CardData } from "@/components/cases/store-overview";
import { goHash, subscribeHash } from "@/components/cases/case-tracker";
import { fmtMoney, fmtPct, fmtX } from "./format";

const feesFallback = () => defaultFeeSettings;

type Period = "day" | "week" | "month";

/** Dias da loja entre duas datas (lê cada mês da loja, sem mudar a loja ativa). */
function storeDays(id: string, from: string, to: string) {
  const out: DayInput[] = [];
  for (let k = from.slice(0, 7); k <= to.slice(0, 7); ) {
    const y = Number(k.slice(0, 4));
    const m = Number(k.slice(5, 7)) - 1;
    for (const d of readStoreFor<DayInput[]>(monthStorageKey(y, m), id, () => blankMonth(y, m))) if (d.date >= from && d.date <= to) out.push(d);
    k = m === 11 ? `${y + 1}-01` : `${y}-${String(m + 2).padStart(2, "0")}`;
  }
  return out;
}

function periodOf(period: Period, today: string) {
  if (period === "day") {
    const d = addDays(today, -1);
    return { from: d, to: d, label: `Lucro · ontem (${dayShort(d)})` };
  }
  if (period === "week") return { from: weekStart(today), to: today, label: "Lucro · esta semana" };
  return { from: `${today.slice(0, 7)}-01`, to: today, label: `Lucro · ${MONTHS_LONG[Number(today.slice(5, 7)) - 1]}` };
}

/** Primeiro ecrã da Profit Sheet e dos Reports: um cartão por loja com os números do período. */
export function ProfitStores({ title = "Profit Sheet", subtitle = "Escolha uma loja para ver e preencher os números diários.", cta = "Abrir Profit Sheet", period = "month" }: { title?: string; subtitle?: string; cta?: string; period?: Period }) {
  const { tick, stores } = useStores();
  const [today] = useState(todayInLisbon);
  const cards = useMemo<CardData[]>(() => {
    void tick;
    const p = periodOf(period, today);
    return stores.map((store) => {
      const days = storeDays(store.id, p.from, p.to);
      const fees = readStoreFor<FeeSettings>(FEES_KEY, store.id, feesFallback);
      const t = sumDays(days, fees);
      const missing = days.filter((d) => !isTracked(d)).length;
      return {
        store,
        domain: "",
        badge: missing ? `${missing} dia${missing === 1 ? "" : "s"} por preencher` : undefined,
        bigLabel: p.label,
        big: fmtMoney(t.profit),
        sub: `${fmtMoney(t.netRev)} de receita líquida`,
        cells: [
          { label: "Receita líquida", value: fmtMoney(t.netRev) },
          { label: "Gasto em anúncios", value: fmtMoney(t.adSpend) },
          { label: "ROAS", value: fmtX(t.roas) },
          { label: "Margem", value: fmtPct(t.margin), tone: t.margin === null ? undefined : t.margin < 0 ? "destructive" : "success" },
          { label: "Dias registados", value: `${t.days} / ${days.length}` },
        ],
      };
    });
  }, [tick, stores, today, period]);
  return (
    <StoreCards
      title={title}
      subtitle={subtitle}
      cta={cta}
      cards={cards}
      action={
        stores.length > 1 ? (
          <button
            onClick={() => {
              setActiveStore(ALL_STORES);
              goHash("loja");
            }}
            className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium hover:border-primary/60"
          >
            <Layers className="size-4" /> Todas as lojas
          </button>
        ) : undefined
      }
    />
  );
}

/** Envolve uma página de loja: primeiro os cartões, depois a página com "← Lojas" por cima. */
export function WithStorePicker({ base, title, subtitle, cta, period, children }: { base: string; title: string; subtitle: string; cta: string; period: Period; children: React.ReactNode }) {
  const mounted = useMounted();
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  const storeName = useActiveStoreName();
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  if (hash !== "loja") return <ProfitStores title={title} subtitle={subtitle} cta={cta} period={period} />;
  return (
    <div className="space-y-2">
      <Link href={base} onClick={(e) => { e.preventDefault(); goHash(""); }} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Lojas <span className="text-foreground">· {storeName}</span>
      </Link>
      {children}
    </div>
  );
}
