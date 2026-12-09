"use client";

import { useRouter } from "next/navigation";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import { dayShort } from "@/lib/dates";
import { caseConfigs, type CaseRecord } from "@/lib/cases";
import { caseHref, curOf, fmtCur, fmtPercent } from "@/components/cases/case-tracker";
import { Card, HBars, Stat, group } from "@/components/cases/shop-refunds";

// Estatísticas dos chargebacks da loja ativa: valores em disputa, taxas, ganhos vs perdidos e motivos.

const config = caseConfigs.chargebacks;
const noCases = (): CaseRecord[] => [];
const tooltipStyle = { background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)" };
const axisTick = { fill: "var(--muted-foreground)", fontSize: 12 };
const WON = "#0aac23";
const LOST = "#eb6263";
const OPEN = "#8b8fa3";

export function ChargebackStats({ from, to }: { from: string; to: string }) {
  const router = useRouter();
  const [records] = useStore<CaseRecord[]>(config.storageKey, noCases);
  const list = records.filter((r) => r.date >= from && r.date <= to).sort((a, b) => b.date.localeCompare(a.date));
  const statusOf = (r: CaseRecord) => config.statuses.find((s) => s.key === r.status);
  const won = list.filter((r) => statusOf(r)?.won);
  const lost = list.filter((r) => statusOf(r)?.lost);
  const open = list.filter((r) => statusOf(r)?.open !== false);
  const closed = won.length + lost.length;
  const fee = (r: CaseRecord) => Number(r.fee) || 0;
  const sum = (xs: CaseRecord[], f: (r: CaseRecord) => number) => xs.reduce((a, r) => a + f(r), 0);

  const cur = (() => {
    const counts = new Map<string, number>();
    for (const r of list.length ? list : records) counts.set(curOf(config, r), (counts.get(curOf(config, r)) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "GBP";
  })();
  const money = (n: number) => fmtCur(n, cur);

  const disputed = sum(list, (r) => r.amount);
  const fees = sum(list, fee);
  const lostValue = sum(lost, (r) => r.amount + fee(r));
  const wonValue = sum(won, (r) => r.amount);

  const days: { key: string; label: string; value: number; count: number }[] = [];
  for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10);
    const items = list.filter((r) => r.date === k);
    days.push({ key: k, label: String(Number(k.slice(8))), value: Math.round(sum(items, (r) => r.amount) * 100) / 100, count: items.length });
  }

  const byReason = group(list.map((r) => ({ label: String(r.reason || "Sem motivo"), value: r.amount, key: r.id })));
  const byStatus = group(list.map((r) => ({ label: statusOf(r)?.label ?? String(r.status), value: r.amount, key: r.id })));
  const byPlatform = group(list.map((r) => ({ label: String(r.platform || "Sem plataforma"), value: r.amount, key: r.id })));

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Chargebacks" value={String(list.length)} sub={`${open.length} em aberto · ${closed} concluído${closed === 1 ? "" : "s"}`} />
        <Stat label="Valor em disputa" value={money(disputed)} sub={fees ? `+ ${money(fees)} em taxas` : "sem taxas registadas"} />
        <Stat label="Taxa de vitória" value={closed ? fmtPercent(Math.round((won.length / closed) * 1000) / 10) : "—"} sub={`${won.length} ganho${won.length === 1 ? "" : "s"} · ${lost.length} perdido${lost.length === 1 ? "" : "s"}`} />
        <Stat label="Valor perdido" value={money(lostValue)} sub={`${money(wonValue)} recuperado nos ganhos`} />
      </section>

      <section className="grid gap-4 xl:grid-cols-3">
        <Card title="Chargebacks por dia" className="xl:col-span-2">
          {list.length ? (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={days} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} interval="preserveStartEnd" minTickGap={8} />
                  <YAxis tickLine={false} axisLine={false} width={56} tick={axisTick} tickFormatter={(v: number) => money(v)} />
                  <Tooltip
                    cursor={{ fill: "var(--muted)" }}
                    contentStyle={tooltipStyle}
                    labelFormatter={(_, p) => (p?.[0]?.payload ? dayShort(p[0].payload.key) : "")}
                    formatter={(v, _n, p) => [`${money(Number(v))} · ${p.payload.count} chargeback${p.payload.count === 1 ? "" : "s"}`, "Em disputa"]}
                  />
                  <Bar dataKey="value" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <Empty />}
        </Card>

        <Card title="Ganhos vs perdidos">
          {list.length ? (
            <div className="space-y-4">
              <div className="flex h-3 gap-0.5 overflow-hidden rounded-full">
                {[[won.length, WON], [lost.length, LOST], [open.length, OPEN]].map(([n, c]) => Number(n) > 0 && <div key={String(c)} style={{ width: `${(Number(n) / list.length) * 100}%`, background: String(c) }} />)}
              </div>
              <Legend color={WON} label="Ganhos" value={String(won.length)} sub={`${money(wonValue)} recuperado`} />
              <Legend color={LOST} label="Perdidos" value={String(lost.length)} sub={`${money(lostValue)} perdido, com taxas`} />
              <Legend color={OPEN} label="Em aberto" value={String(open.length)} sub={`${money(sum(open, (r) => r.amount))} em disputa`} />
            </div>
          ) : <Empty />}
        </Card>

        <Card title="Por motivo" className="xl:col-span-2">
          {byReason.length ? <HBars data={byReason} money={money} noun="chargeback" /> : <Empty />}
        </Card>

        <Card title="Por estado">
          {byStatus.length ? <HBars data={byStatus} money={money} noun="chargeback" /> : <Empty />}
        </Card>

        {byPlatform.length > 1 && (
          <Card title="Por plataforma" className="xl:col-span-3">
            <HBars data={byPlatform} money={money} noun="chargeback" />
          </Card>
        )}
      </section>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="border-b border-border px-5 py-3 font-medium">Chargebacks ({list.length})</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b border-border">
                {["Aberto", "Encomenda", "Cliente", "Motivo", "Estado", "Em disputa", "Taxa"].map((h, i) => (
                  <th key={h} className={cn("whitespace-nowrap px-4 py-3 font-medium", i >= 5 && "text-right")}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const st = statusOf(r);
                return (
                  <tr key={r.id} onClick={() => router.push(`${caseHref(config)}#${encodeURIComponent(r.id)}`)} className="cursor-pointer whitespace-nowrap border-b border-border last:border-0 hover:bg-muted/40">
                    <td className="px-4 py-3">{dayShort(r.date)}</td>
                    <td className="px-4 py-3 font-medium">{String(r.order ?? "")}</td>
                    <td className="px-4 py-3">{String(r.customer ?? "") || "—"}</td>
                    <td className="px-4 py-3">{String(r.reason ?? "") || "—"}</td>
                    <td className="px-4 py-3">
                      <span className={cn("rounded-md px-2 py-0.5 text-xs font-medium", st?.won ? "bg-emerald-500/15 text-emerald-400" : st?.lost ? "bg-red-500/15 text-red-400" : "bg-muted text-muted-foreground")}>{st?.label ?? r.status}</span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(r.amount)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{fee(r) ? money(fee(r)) : "—"}</td>
                  </tr>
                );
              })}
              {!list.length && <tr><td colSpan={7} className="px-4 py-12 text-center text-muted-foreground">Não houve chargebacks neste período.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

const Empty = () => <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">Sem chargebacks neste período.</div>;

function Legend({ color, label, value, sub }: { color: string; label: string; value: string; sub: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-1.5 size-2.5 shrink-0 rounded-sm" style={{ background: color }} />
      <div className="flex-1">
        <div className="flex justify-between gap-2 text-sm"><span>{label}</span><span className="font-medium tabular-nums">{value}</span></div>
        <div className="text-xs text-muted-foreground">{sub}</div>
      </div>
    </div>
  );
}
