"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { useActiveStoreName, useMounted } from "@/lib/store";
import { todayInLisbon } from "@/lib/dates";
import { caseConfigs, outcomeOf, refundPctOf, type CaseLog, type CaseRecord } from "@/lib/cases";
import { goHash, subscribeHash } from "@/components/cases/case-tracker";
import { RefundsStores } from "@/components/cases/store-overview";
import { RefundSheets } from "@/components/cases/refund-sheets";
import { ShopRefunds } from "@/components/cases/shop-refunds";
import { ChargebackStats } from "@/components/cases/chargeback-stats";
import { PeriodSelect, initialPeriod, periodDates, type Period } from "@/components/ui/range-picker";

const config = caseConfigs.disputes;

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
  if (!hash.startsWith("loja")) return <RefundsStores />;
  return <Report />;
}

function Report() {
  const [today] = useState(todayInLisbon);
  const storeName = useActiveStoreName();
  const [period, setPeriod] = useState<Period>(() => initialPeriod(today));
  const [source, setSource] = useState<"shopify" | "sheet" | "chargebacks">("shopify");
  const span = periodDates(period.range, today, period.custom);
  const to = span.to < today ? span.to : today;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/refunds" onClick={(e) => { e.preventDefault(); goHash(""); }} className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Lojas
          </Link>
          <h1 className="text-2xl font-semibold">Reembolsos<span className="text-muted-foreground"> · {storeName}</span></h1>
          <p className="text-muted-foreground">{source === "shopify" ? "Todos os reembolsos dados na Shopify; os que estão na sheet de CS aparecem identificados." : source === "sheet" ? "Reembolsos registados pela equipa de CS nas sheets, guardados na plataforma." : "Chargebacks abertos no período: valores em disputa, taxas, ganhos vs perdidos e motivos."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-border bg-card p-0.5 text-sm">
            {([["shopify", "Shopify (todos)"], ["sheet", "Sheet de CS"], ["chargebacks", "Chargebacks"]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setSource(k)} className={cn("rounded-md px-3 py-1.5 font-medium", source === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{l}</button>
            ))}
          </div>
          <PeriodSelect value={period} today={today} onChange={setPeriod} />
        </div>
      </div>

      {source === "shopify" ? <ShopRefunds from={span.from} to={to} /> : source === "sheet" ? <RefundSheets from={span.from} to={to} /> : <ChargebackStats from={span.from} to={to} />}
    </div>
  );
}
