import { cn } from "@/lib/utils";
import { breakEvenRoas, type Totals } from "@/lib/profit-sheet";
import { fmtDelta, fmtMoney, fmtPct, fmtX } from "./format";

type Props = { current: Totals; previous: Totals; daysInMonth: number };

const pctChange = (a: number | null, b: number | null) => (a === null || b === null || b === 0 ? null : ((a - b) / Math.abs(b)) * 100);

function Delta({ value, goodWhenUp = true }: { value: number | null; goodWhenUp?: boolean }) {
  const text = fmtDelta(value);
  if (!text || value === null) return null;
  const good = goodWhenUp ? value >= 0 : value <= 0;
  return (
    <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium", good ? "bg-emerald-500/15 text-emerald-400" : "bg-red-500/15 text-red-400")}>
      {text}
    </span>
  );
}

/** Performance pelo ROAS: abaixo de 1,7 mau; 1,7–2,0 perto do break-even; acima de 2,0 bom. */
export function roasLevel(roas: number | null) {
  if (roas === null) return null;
  if (roas < 1.7) return { text: "Mau", value: "text-red-400", tile: "bg-red-500/10", badge: "bg-red-500/15 text-red-400" };
  if (roas <= 2) return { text: "Perto do break-even", value: "text-amber-400", tile: "bg-amber-500/10", badge: "bg-amber-500/15 text-amber-400" };
  return { text: "Bom", value: "text-emerald-400", tile: "bg-emerald-500/10", badge: "bg-emerald-500/15 text-emerald-400" };
}

function Tile(props: {
  label: string; value: string; delta: number | null; goodWhenUp?: boolean; footLabel: string; footValue: string;
  level?: ReturnType<typeof roasLevel>; badge?: boolean; footLevel?: ReturnType<typeof roasLevel>;
}) {
  const lv = props.level;
  return (
    <div className={cn("flex flex-col justify-between gap-4 p-5", lv?.tile)}>
      <div>
        <p className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
          {props.label}
          {lv && props.badge && <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium", lv.badge)}>{lv.text}</span>}
        </p>
        <div className="mt-1 flex flex-wrap items-baseline gap-2">
          <span className={cn("text-2xl font-semibold tabular-nums", lv?.value)}>{props.value}</span>
          <Delta value={props.delta} goodWhenUp={props.goodWhenUp} />
        </div>
      </div>
      <div className="flex items-center justify-between border-t border-border pt-3 text-sm">
        <span className="text-muted-foreground">{props.footLabel}</span>
        <span className={cn("font-medium tabular-nums", props.footLevel?.value)}>{props.footValue}</span>
      </div>
    </div>
  );
}

export function ProfitSummary({ current: c, previous: p, daysInMonth }: Props) {
  const level = c.days ? roasLevel(c.roas) : null;
  return (
    <section className="grid divide-y divide-border overflow-hidden rounded-xl border border-border bg-card sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-5 lg:divide-x">
      <Tile level={level} footLevel={level} label="Lucro" value={fmtMoney(c.profit)} delta={pctChange(c.profit, p.profit)} footLabel="Margem" footValue={fmtPct(c.margin)} />
      <Tile label="Receita líquida" value={fmtMoney(c.netRev)} delta={pctChange(c.netRev, p.netRev)} footLabel="Dias registados" footValue={`${c.days} / ${daysInMonth}`} />
      <Tile label="Custo dos produtos" value={fmtMoney(c.cogs)} delta={pctChange(c.cogs, p.cogs)} goodWhenUp={false} footLabel="Da receita" footValue={fmtPct(c.cogPct)} />
      <Tile label="Gasto em anúncios" value={fmtMoney(c.adSpend)} delta={pctChange(c.adSpend, p.adSpend)} goodWhenUp={false} footLabel="Da receita" footValue={fmtPct(c.netRev ? (c.adSpend / c.netRev) * 100 : null)} />
      <Tile level={level} badge label="ROAS" value={fmtX(c.roas)} delta={pctChange(c.roas, p.roas)} footLabel="Break-even" footValue={fmtX(breakEvenRoas(c))} />
    </section>
  );
}
