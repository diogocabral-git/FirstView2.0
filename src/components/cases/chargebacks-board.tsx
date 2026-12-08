"use client";

// Página dos Chargebacks: "Visão geral" (números, por motivo, por plataforma, por dia) e
// "Chargebacks" (pipeline por estado, filtros e uma tabela por estado). Cada linha abre o caso.

import { useMemo, useState } from "react";
import { ArrowDownUp, Info, Search, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { addDays, dayShort } from "@/lib/dates";
import { daysBetween, evidenceProgress, nextStep } from "@/lib/chargebacks";
import type { CaseConfig, CaseRecord } from "@/lib/cases";

type Stage = CaseConfig["statuses"][number];
type Props = {
  config: CaseConfig;
  records: CaseRecord[];
  today: string;
  span: { from: string; to: string };
  periodLabel: string;
  gross: number;
  money: (n: number) => string;
  onOpen: (id: string) => void;
  onStatus: (r: CaseRecord, next: string) => void;
  onNew: () => void;
  guide?: React.ReactNode;
};

/** Cor de cada estado (barra do pipeline, título da tabela e célula do estado). */
const STAGE: Record<string, { bar: string; text: string; cell: string }> = {
  needs_response: { bar: "bg-red-400", text: "text-red-400", cell: "bg-red-500/15 text-red-300" },
  gathering: { bar: "bg-amber-400", text: "text-amber-400", cell: "bg-amber-500/15 text-amber-300" },
  submitted: { bar: "bg-sky-400", text: "text-sky-400", cell: "bg-sky-500/15 text-sky-300" },
  under_review: { bar: "bg-violet-400", text: "text-violet-300", cell: "bg-violet-500/15 text-violet-300" },
  won: { bar: "bg-emerald-400", text: "text-emerald-400", cell: "bg-emerald-500/15 text-emerald-300" },
  lost: { bar: "bg-red-500", text: "text-red-400", cell: "bg-red-500/15 text-red-300" },
  accepted: { bar: "bg-zinc-400", text: "text-zinc-300", cell: "bg-zinc-500/15 text-zinc-300" },
};
const stageStyle = (k: string) => STAGE[k] ?? STAGE.submitted;
const STAGE_HELP: Record<string, string> = {
  needs_response: "Chargeback aberto no Shopify e ainda ninguém pegou nele.",
  gathering: "Alguém está a juntar provas (emails, tracking, fotos…).",
  submitted: "Provas enviadas no Shopify, à espera que o Shopify as passe ao banco.",
  under_review: "O banco está a analisar as provas. Não há nada a fazer até à decisão.",
};
const SOON_DAYS = 3;

export function ChargebacksBoard(props: Props) {
  const [tab, setTab] = useState<"overview" | "list">("list");
  return (
    <div className="space-y-5">
      <div className="flex gap-6 border-b border-border text-sm">
        {([["overview", "Visão geral"], ["list", "Chargebacks"]] as const).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={cn("-mb-px border-b-2 pb-2.5 font-medium", tab === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {label}
          </button>
        ))}
      </div>
      {tab === "overview" ? <Overview {...props} /> : <List {...props} />}
    </div>
  );
}

/* ---------------- Lista ---------------- */

function List({ config, records, today, span, money, onOpen, onStatus, onNew, guide }: Props) {
  const [scope, setScope] = useState<"active" | "resolved">("active");
  const [chip, setChip] = useState<string>("all");
  const [sort, setSort] = useState<"due" | "opened" | "amount">("due");
  const [query, setQuery] = useState("");
  const stages = config.statuses.filter((s) => (scope === "active" ? s.open : !s.open));
  const statusOf = (k: string) => config.statuses.find((s) => s.key === k) ?? config.statuses[0];
  const dueOf = (r: CaseRecord) => (typeof r.dueDate === "string" && r.dueDate ? r.dueDate : "");
  const soon = (r: CaseRecord) => statusOf(String(r.status)).open && !!dueOf(r) && dueOf(r) <= addDays(today, SOON_DAYS);

  // Ativos: todos os casos em aberto, seja qual for o período. Resolvidos: só os do período.
  const inScope = records.filter((r) => (scope === "active" ? statusOf(String(r.status)).open : !statusOf(String(r.status)).open && r.date >= span.from && r.date <= span.to));
  const q = query.trim().toLowerCase();
  const searched = inScope.filter((r) => !q || [r.order, r.customer, r.product, r.reason, r.email].some((v) => String(v ?? "").toLowerCase().includes(q)));
  const shown = searched.filter((r) => chip === "all" || (chip === "soon" ? soon(r) : r.status === chip));
  const sorter = (a: CaseRecord, b: CaseRecord) =>
    sort === "amount" ? b.amount - a.amount : sort === "opened" ? b.date.localeCompare(a.date) : (dueOf(a) || "9999").localeCompare(dueOf(b) || "9999") || b.date.localeCompare(a.date);
  const total = inScope.reduce((a, r) => a + r.amount, 0);

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">Pipeline de chargebacks</h2>
            <p className="text-sm text-muted-foreground">
              {inScope.length} {scope === "active" ? "ativos" : "resolvidos no período"} · {money(total)}
            </p>
          </div>
          <div className="flex rounded-lg border border-border bg-background p-0.5 text-sm">
            {([["active", "Ativos"], ["resolved", "Resolvidos"]] as const).map(([k, label]) => (
              <button key={k} onClick={() => { setScope(k); setChip("all"); }} className={cn("rounded-md px-3 py-1.5", scope === k ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground")}>{label}</button>
            ))}
          </div>
        </div>
        <div className="mt-5 flex h-2 gap-1">
          {stages.map((s) => {
            const amt = inScope.filter((r) => r.status === s.key).reduce((a, r) => a + r.amount, 0);
            return <div key={s.key} title={s.label} className={cn("h-full rounded-full", amt ? stageStyle(s.key).bar : "bg-muted")} style={{ flexGrow: total ? Math.max(amt / total, 0.04) : 1, flexBasis: 0 }} />;
          })}
        </div>
        <div className="mt-4 grid gap-4" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
          {stages.map((s) => {
            const items = inScope.filter((r) => r.status === s.key);
            return (
              <button key={s.key} onClick={() => setChip(s.key)} className="text-left">
                <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <span className={cn("size-1.5 rounded-full", stageStyle(s.key).bar)} /> {s.label}
                  {STAGE_HELP[s.key] && <span title={STAGE_HELP[s.key]}><Info className="size-3.5" /></span>}
                </p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{items.length} <span className="text-sm font-normal text-muted-foreground">{money(items.reduce((a, r) => a + r.amount, 0))}</span></p>
              </button>
            );
          })}
        </div>
      </section>

      {guide}

      <section className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2 text-sm">
        <div className="flex flex-wrap gap-1 rounded-lg bg-background p-0.5">
          {[
            { key: "all", label: "Todos", n: searched.length },
            ...(scope === "active" ? [{ key: "soon", label: "Prazo próximo", n: searched.filter(soon).length }] : []),
            ...stages.map((s) => ({ key: s.key, label: s.label, n: searched.filter((r) => r.status === s.key).length })),
          ].map((c) => (
            <button key={c.key} onClick={() => setChip(c.key)} className={cn("rounded-md px-2.5 py-1.5", chip === c.key ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground")}>
              {c.label} <span className={cn("ml-1 tabular-nums", c.key === "soon" && c.n ? "text-amber-400" : "text-muted-foreground")}>{c.n}</span>
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 px-2 text-muted-foreground">
          <ArrowDownUp className="size-4" /> Ordenar:
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="bg-transparent font-medium text-foreground outline-none">
            <option value="due" className="bg-card">Prazo</option>
            <option value="opened" className="bg-card">Mais recentes</option>
            <option value="amount" className="bg-card">Valor</option>
          </select>
        </label>
        <label className="ml-auto flex items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5">
          <Search className="size-4 text-muted-foreground" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Encomenda, cliente ou produto" className="w-48 bg-transparent outline-none sm:w-56" />
        </label>
      </section>

      {shown.length === 0 && (
        <div className="rounded-xl border border-border bg-card px-4 py-12 text-center text-sm text-muted-foreground">
          {inScope.length === 0 ? (scope === "active" ? "Não há chargebacks em aberto. " : "Não há chargebacks resolvidos neste período. ") : "Nenhum chargeback com este filtro. "}
          <button onClick={onNew} className="text-primary hover:underline">Adicionar</button>
        </div>
      )}

      {stages.map((s) => {
        const items = shown.filter((r) => r.status === s.key).sort(sorter);
        if (!items.length) return null;
        return (
          <section key={s.key} className="space-y-2">
            <h3 className={cn("text-lg font-medium", stageStyle(s.key).text)}>{s.label} <span className="text-foreground">{items.length}</span></h3>
            <StageTable config={config} stage={s} items={items} today={today} money={money} onOpen={onOpen} onStatus={onStatus} />
          </section>
        );
      })}
      {shown.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {shown.length} chargeback{shown.length === 1 ? "" : "s"} · {money(shown.reduce((a, r) => a + r.amount, 0))} {scope === "active" ? "em risco" : ""} · ordenado por {sort === "due" ? "prazo" : sort === "opened" ? "data de abertura" : "valor"}
        </p>
      )}
    </div>
  );
}

function StageTable({ config, stage, items, today, money, onOpen, onStatus }: { config: CaseConfig; stage: Stage; items: CaseRecord[]; today: string; money: (n: number) => string; onOpen: (id: string) => void; onStatus: (r: CaseRecord, next: string) => void }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-[1100px] text-sm">
        <thead className="text-muted-foreground">
          <tr className="border-b border-border">
            <th className="px-4 py-2.5 text-left font-medium">Plataforma</th>
            <th className="px-4 py-2.5 text-left font-medium">Encomenda</th>
            <th className="px-4 py-2.5 text-right font-medium">Valor</th>
            <th className="px-4 py-2.5 text-left font-medium">Motivo</th>
            <th className="px-4 py-2.5 text-left font-medium">Aberto</th>
            <th className="px-4 py-2.5 text-left font-medium">{stage.open ? "Prazo" : "Fechado"}</th>
            <th className="px-4 py-2.5 text-left font-medium">Estado</th>
            <th className="px-4 py-2.5 text-left font-medium">Provas</th>
            {stage.open && <th className="px-4 py-2.5 text-left font-medium">Próximo passo</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((r) => {
            const ev = evidenceProgress(r);
            const step = nextStep(r, today);
            const due = typeof r.dueDate === "string" && r.dueDate ? r.dueDate : "";
            const left = due ? daysBetween(today, due) : null;
            const closed = typeof r.finalizedOn === "string" && r.finalizedOn ? r.finalizedOn : null;
            return (
              <tr key={r.id} onClick={() => onOpen(r.id)} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/40">
                <td className="whitespace-nowrap px-4 py-3">
                  <span className="inline-flex items-center gap-2">
                    <span className={cn("grid size-5 place-items-center rounded text-[10px] font-bold", r.platform === "PayPal" ? "bg-sky-500/20 text-sky-300" : "bg-emerald-500/20 text-emerald-300")}>{String(r.platform ?? "S").charAt(0)}</span>
                    {String(r.platform ?? "—").replace(" Payments", "")}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <p className="whitespace-nowrap font-semibold">
                    {String(r.order ?? "—")}
                    {r.type === "Pedido de informação" && <span className="ml-2 rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium text-sky-300">Inquiry</span>}
                  </p>
                  {r.customer ? <p className="text-xs text-muted-foreground">{String(r.customer)}</p> : null}
                </td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(r.amount)}</td>
                <td className="px-4 py-3">{String(r.reason ?? "—")}</td>
                <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{dayShort(r.date)}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  {!stage.open ? (
                    <span className="text-muted-foreground">{closed ? dayShort(closed) : "—"}</span>
                  ) : left === null || (r.status !== "needs_response" && r.status !== "gathering") ? (
                    <span className="text-muted-foreground/60">—</span>
                  ) : (
                    <span className={cn("font-semibold", left < 0 ? "text-red-400" : left <= SOON_DAYS ? "text-amber-300" : "")}>
                      {left < 0 ? `passou há ${-left} d` : left === 0 ? "hoje" : `${left} dia${left === 1 ? "" : "s"}`}
                    </span>
                  )}
                </td>
                <td className="min-w-[200px] px-2 py-2" onClick={(e) => e.stopPropagation()}>
                  <select value={String(r.status)} onChange={(e) => onStatus(r, e.target.value)} className={cn("w-full rounded-md border-0 px-2 py-1.5 text-sm font-medium outline-none", stageStyle(String(r.status)).cell)}>
                    {config.statuses.map((s) => <option key={s.key} value={s.key} className="bg-card text-foreground">{s.label}</option>)}
                  </select>
                </td>
                <td className="px-4 py-3">
                  <span className="flex items-center gap-2" title={`${ev.done} de ${ev.total} provas para este motivo`}>
                    <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                      <span className={cn("block h-full rounded-full", ev.done === ev.total ? "bg-emerald-400" : "bg-primary")} style={{ width: `${ev.total ? (ev.done / ev.total) * 100 : 0}%` }} />
                    </span>
                    <span className="tabular-nums text-muted-foreground">{ev.done}/{ev.total}</span>
                  </span>
                </td>
                {stage.open && (
                  <td title={step?.text} className={cn("whitespace-nowrap px-4 py-3 text-xs font-medium", step?.tone === "bad" ? "text-red-400" : step?.tone === "good" ? "text-emerald-400" : step?.tone === "warning" ? "text-amber-300" : "text-sky-300")}>
                    {step?.short ?? "—"}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- Visão geral ---------------- */

function Overview({ config, records, today, span, periodLabel, gross, money }: Props) {
  const statusOf = (k: string) => config.statuses.find((s) => s.key === k) ?? config.statuses[0];
  const isWon = (r: CaseRecord) => !!statusOf(String(r.status)).won;
  const isLost = (r: CaseRecord) => !!statusOf(String(r.status)).lost;
  const isOpen = (r: CaseRecord) => statusOf(String(r.status)).open;
  const open = records.filter(isOpen);
  const soon = open.filter((r) => typeof r.dueDate === "string" && r.dueDate && r.dueDate <= addDays(today, SOON_DAYS));
  const won = records.filter(isWon);
  const lost = records.filter(isLost);
  const decided = won.length + lost.length;
  const winRate = decided ? Math.round((won.length / decided) * 100) : null;
  const lostValue = lost.reduce((a, r) => a + r.amount, 0);
  const period = records.filter((r) => r.date >= span.from && r.date <= span.to);
  const periodValue = period.reduce((a, r) => a + r.amount, 0);
  const rate = gross ? (periodValue / gross) * 100 : null;
  const sum = (list: CaseRecord[]) => list.reduce((a, r) => a + r.amount, 0);

  const reasonOptions = config.fields.find((f) => f.key === "reason")?.options ?? [];
  const byReason = reasonOptions
    .map((o) => {
      const items = period.filter((r) => r.reason === o);
      return { label: o, total: sum(items), won: sum(items.filter(isWon)), lost: sum(items.filter(isLost)), open: sum(items.filter(isOpen)), n: items.length };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.total - a.total);
  const noReason = reasonOptions.filter((o) => o !== "Outro" && !byReason.some((x) => x.label === o));

  const platforms = [...new Set(period.map((r) => String(r.platform ?? "Outro")))];
  const byPlatform = platforms
    .map((p) => {
      const items = period.filter((r) => String(r.platform ?? "Outro") === p);
      const w = items.filter(isWon).length;
      const d = w + items.filter(isLost).length;
      return { p, items, value: sum(items), w, d };
    })
    .sort((a, b) => b.value - a.value);
  const pWon = period.filter(isWon).length;
  const pDecided = pWon + period.filter(isLost).length;

  return (
    <div className="space-y-5">
      <section className="grid divide-y divide-border overflow-hidden rounded-xl border border-border bg-card sm:grid-cols-5 sm:divide-x sm:divide-y-0">
        <Kpi label="Em aberto" value={String(open.length)} sub={`${money(sum(open))} em risco`} />
        <Kpi label="Prazo próximo" value={String(soon.length)} sub={soon.length ? `nos próximos ${SOON_DAYS} dias` : "nada a terminar"} tone={soon.length ? "warning" : undefined} />
        <Kpi label="Taxa de chargeback" value={rate === null ? "—" : `${rate.toLocaleString("pt-PT", { maximumFractionDigits: 2 })}%`} sub={rate === null ? "precisa da receita da Profit Sheet" : `do valor vendido · limite ~1%`} tone={rate !== null && rate >= 0.9 ? "bad" : undefined} />
        <Kpi label="Taxa de vitória" value={winRate === null ? "—" : `${winRate}%`} sub={`${won.length} ganho${won.length === 1 ? "" : "s"} · ${lost.length} perdido${lost.length === 1 ? "" : "s"}`} />
        <Kpi label="Perdido" value={money(lostValue)} sub="perdidos e aceites" tone={lostValue ? "bad" : undefined} />
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-xl border border-border bg-card p-5">
          <Head title="Por motivo" badge={periodLabel} help="Valor em disputa por motivo, no período. Verde: ganho; vermelho: perdido; azul: ainda em aberto." />
          <p className="mt-3"><span className="text-3xl font-semibold">{money(periodValue)}</span> <span className="text-sm text-muted-foreground">em disputa · {period.length} chargeback{period.length === 1 ? "" : "s"}</span></p>
          <div className="mt-2 flex gap-4 text-xs text-muted-foreground">
            <Legend cls="bg-emerald-400" label={`Ganho ${money(sum(period.filter(isWon)))}`} />
            <Legend cls="bg-red-400" label={`Perdido ${money(sum(period.filter(isLost)))}`} />
            <Legend cls="bg-sky-400/70" label={`Em aberto ${money(sum(period.filter(isOpen)))}`} />
          </div>
          <ul className="mt-5 space-y-4">
            {byReason.length === 0 && <li className="text-sm text-muted-foreground">Sem chargebacks neste período.</li>}
            {byReason.map((x) => (
              <li key={x.label}>
                <div className="flex justify-between text-sm">
                  <span className="font-medium">{x.label}</span>
                  <span className="tabular-nums"><span className="font-semibold">{money(x.total)}</span> <span className="text-muted-foreground">· {periodValue ? Math.round((x.total / periodValue) * 100) : 0}%</span></span>
                </div>
                <div className="mt-1.5 flex h-2.5 overflow-hidden rounded bg-muted">
                  <div className="bg-emerald-400" style={{ width: `${(x.won / (periodValue || 1)) * 100}%` }} />
                  <div className="bg-red-400" style={{ width: `${(x.lost / (periodValue || 1)) * 100}%` }} />
                  <div className="bg-sky-400/70" style={{ width: `${(x.open / (periodValue || 1)) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
          {noReason.length > 0 && byReason.length > 0 && <p className="mt-5 border-t border-border pt-3 text-xs text-muted-foreground">Sem chargebacks por: {noReason.join(", ")}</p>}
        </section>

        <section className="flex flex-col rounded-xl border border-border bg-card p-5">
          <Head title="Por plataforma" badge={periodLabel} help="Chargebacks do período por plataforma de pagamento. Cada quadrado é um chargeback (verde ganho, vermelho perdido, azul em aberto)." />
          <p className="mt-3"><span className="text-3xl font-semibold">{pWon} de {pDecided}</span> <span className="text-sm text-muted-foreground">decididos ganhos · {pDecided ? Math.round((pWon / pDecided) * 100) : 0}%</span></p>
          <table className="mt-4 w-full text-sm">
            <thead className="text-muted-foreground">
              <tr className="border-b border-border"><th className="py-2 text-left font-medium">Plataforma</th><th className="py-2 text-left font-medium">Chargebacks</th><th className="py-2 text-right font-medium">Valor</th><th className="py-2 text-right font-medium">Vitória</th></tr>
            </thead>
            <tbody>
              {byPlatform.map((x) => (
                <tr key={x.p} className="border-b border-border last:border-0">
                  <td className="py-2.5 font-medium">{x.p}</td>
                  <td className="py-2.5">
                    <span className="flex items-center gap-1">
                      <span className="mr-1 tabular-nums">{x.items.length}</span>
                      {x.items.slice(0, 10).map((r) => <span key={r.id} title={String(r.order ?? "")} className={cn("size-3.5 rounded-sm", isWon(r) ? "bg-emerald-400" : isLost(r) ? "bg-red-400" : "bg-sky-400/70")} />)}
                      {x.items.length > 10 && <span className="text-xs text-muted-foreground">+{x.items.length - 10}</span>}
                    </span>
                  </td>
                  <td className="py-2.5 text-right tabular-nums">{money(x.value)}</td>
                  <td className="py-2.5 text-right tabular-nums">{x.d ? `${Math.round((x.w / x.d) * 100)}%` : "—"} <span className="text-muted-foreground">{x.w}/{x.d}</span></td>
                </tr>
              ))}
              {byPlatform.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-muted-foreground">Sem chargebacks neste período.</td></tr>}
            </tbody>
          </table>
          <div className="mt-auto flex justify-between border-t border-border pt-3 text-sm font-semibold">
            <span>Total</span><span className="tabular-nums">{period.length} · {money(periodValue)}</span>
          </div>
        </section>
      </div>

      <ByDay records={records} span={span} periodLabel={periodLabel} money={money} statusOf={statusOf} tiles={[
        { label: "Em risco agora", aside: `${open.length} em aberto`, value: money(sum(open)) },
        { label: "Taxa de chargeback", aside: "limite ~1%", value: rate === null ? "—" : `${rate.toLocaleString("pt-PT", { maximumFractionDigits: 2 })}%` },
        { label: "Taxa de vitória", aside: `${won.length} ganhos · ${lost.length} perdidos`, value: winRate === null ? "—" : `${winRate}%` },
        { label: "Perdido", aside: "", value: money(lostValue) },
      ]} />
    </div>
  );
}

function ByDay({ records, span, periodLabel, money, statusOf, tiles }: { records: CaseRecord[]; span: { from: string; to: string }; periodLabel: string; money: (n: number) => string; statusOf: (k: string) => Stage; tiles: { label: string; aside: string; value: string }[] }) {
  const [mode, setMode] = useState<"opened" | "open" | "lost">("opened");
  const list = records.filter((r) => r.date >= span.from && r.date <= span.to).filter((r) => (mode === "opened" ? true : mode === "open" ? statusOf(String(r.status)).open : !!statusOf(String(r.status)).lost));
  const buckets = useMemo(() => {
    const days = daysBetween(span.from, span.to) + 1;
    // Períodos longos: um ponto por mês; curtos: um por dia.
    const byMonth = days > 62;
    const keys: string[] = [];
    if (byMonth) {
      for (let d = span.from.slice(0, 7); d <= span.to.slice(0, 7); ) {
        keys.push(d);
        const [y, m] = d.split("-").map(Number);
        d = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
      }
    } else for (let i = 0; i < days; i++) keys.push(addDays(span.from, i));
    return { byMonth, keys };
  }, [span.from, span.to]);
  const counts = buckets.keys.map((k) => list.filter((r) => (buckets.byMonth ? r.date.slice(0, 7) === k : r.date === k)));
  const max = Math.max(1, ...counts.map((c) => c.length));
  const labelOf = (k: string) => (buckets.byMonth ? dayShort(`${k}-01`).split(" ")[1] : dayShort(k));
  const step = Math.ceil(buckets.keys.length / 12);

  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">{mode === "opened" ? "Abertos" : mode === "open" ? "Ainda em disputa" : "Perdidos"} · {periodLabel}</p>
          <p className="mt-1"><span className="text-3xl font-semibold">{list.length}</span> <span className="text-muted-foreground">chargebacks abertos neste período{list.length ? ` · ${money(list.reduce((a, r) => a + r.amount, 0))}` : ""}</span></p>
        </div>
        <div className="flex rounded-lg border border-border bg-background p-0.5 text-sm">
          {([["opened", "Abertos"], ["open", "Em disputa"], ["lost", "Perdidos"]] as const).map(([k, label]) => (
            <button key={k} onClick={() => setMode(k)} className={cn("rounded-md px-3 py-1.5", mode === k ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground")}>{label}</button>
          ))}
        </div>
      </div>
      <div className="mt-5 grid gap-5 lg:grid-cols-[240px_1fr]">
        <div className="space-y-3">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-lg border border-border p-3">
              <p className="flex justify-between text-sm"><span>{t.label}</span><span className="text-muted-foreground">{t.aside}</span></p>
              <p className="mt-1 text-xl font-semibold">{t.value}</p>
            </div>
          ))}
        </div>
        <div className="flex min-h-[260px] items-end gap-1 border-b border-border pb-1">
          {counts.map((c, i) => (
            <div key={buckets.keys[i]} className="flex h-full flex-1 flex-col items-center justify-end" title={`${labelOf(buckets.keys[i])}: ${c.length}`}>
              {c.length > 0 && <span className="mb-1 text-xs text-muted-foreground">{c.length}</span>}
              <div className={cn("w-full max-w-[90px] rounded-t", mode === "lost" ? "bg-red-400/70" : "bg-primary/50")} style={{ height: `${(c.length / max) * 85}%`, minHeight: c.length ? 4 : 1 }} />
              <span className={cn("mt-1.5 h-4 text-[11px] text-muted-foreground", i % step !== 0 && "invisible")}>{labelOf(buckets.keys[i])}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "warning" | "bad" }) {
  return (
    <div className="p-5">
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">{tone && <ShieldAlert className={cn("size-3.5", tone === "bad" ? "text-red-400" : "text-amber-400")} />}{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums", tone === "bad" && "text-red-400", tone === "warning" && "text-amber-300")}>{value}</p>
      <p className="mt-2 border-t border-border pt-2 text-xs text-muted-foreground">{sub}</p>
    </div>
  );
}
function Head({ title, badge, help }: { title: string; badge: string; help: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h3 className="flex items-center gap-1.5 text-lg font-semibold">{title} <span title={help}><Info className="size-4 text-muted-foreground" /></span></h3>
      <span className="rounded-md bg-muted px-2.5 py-1 text-xs font-medium">{badge}</span>
    </div>
  );
}
const Legend = ({ cls, label }: { cls: string; label: string }) => <span className="flex items-center gap-1.5"><span className={cn("size-2 rounded-sm", cls)} />{label}</span>;
