"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Pencil, Plus, Undo2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { activeStoreId, useStore, useStoreTick, type Store } from "@/lib/store";
import { forStore } from "@/lib/expenses";
import { statsBetween } from "@/lib/period-stats";
import { getDays, getFeeSettings } from "@/lib/data";
import { sumDays } from "@/lib/profit-sheet";
import { MONTHS_SHORT } from "@/lib/dates";
import { formatCurrency } from "@/lib/utils";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtMoney } from "@/components/profit-sheet/format";
import { useStores } from "@/components/cases/store-overview";
import { listMembers } from "@/lib/team";

// Gestão de Contas: o dinheiro do negócio desde sempre (faturação, lucro real), as dívidas por pagar
// e os reembolsos que os fornecedores ainda devem. Dívidas e reembolsos valem para o negócio todo ou para uma loja.

export const DEBTS_KEY = "fv.v2.accounts.debts";
export const SUPPLIER_REFUNDS_KEY = "fv.v2.accounts.supplierRefunds";
export const CAPITAL_KEY = "fv.v2.accounts.capital";

type Entry = { id: string; who: string; description: string; amount: number; date: string; scope: string; done: boolean; doneAt?: string | null; status?: string };

/** Estados de uma dívida: "paid" conta como paga (sai do "por pagar"). */
const DEBT_STATUSES = [
  { key: "open", label: "Por pagar", cls: "border-amber-500/40 bg-amber-500/10 text-amber-300" },
  { key: "negotiating", label: "Em negociação", cls: "border-sky-500/40 bg-sky-500/10 text-sky-300" },
  { key: "installments", label: "A pagar em prestações", cls: "border-violet-500/40 bg-violet-500/10 text-violet-300" },
  { key: "postponed", label: "Adiada", cls: "border-border bg-muted text-muted-foreground" },
  { key: "paid", label: "Paga", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" },
];
const statusOf = (e: Entry) => e.status ?? (e.done ? "paid" : "open");

const uid = () => Math.random().toString(36).slice(2, 10);
const noEntries = (): Entry[] => [];
const dayPt = (iso: string) => iso.split("-").reverse().join("/");

/** Primeiro dia com dados na Profit Sheet (procura os meses gravados no browser). */
function firstDataDay(today: string) {
  let first = today.slice(0, 7);
  for (let i = 0; i < localStorage.length; i++) {
    const m = localStorage.key(i)?.match(/\.ps\.(\d{4}-\d{2})$/);
    if (m && m[1] < first) first = m[1];
  }
  return `${first}-01`;
}

export function Accounts({ today }: { today: string }) {
  const tick = useStoreTick();
  const { stores } = useStores();
  const [debtsAll, setDebts] = useStore<Entry[]>(DEBTS_KEY, noEntries);
  const [refundsAll, setRefunds] = useStore<Entry[]>(SUPPLIER_REFUNDS_KEY, noEntries);
  const [capitalAll, setCapital] = useStore<Entry[]>(CAPITAL_KEY, noEntries);
  const active = activeStoreId();
  const ids = stores.map((s) => s.id);
  const debts = forStore(debtsAll, active, ids);
  const refunds = forStore(refundsAll, active, ids);
  const capital = forStore(capitalAll, active, ids);
  // Pessoas para escolher no capital: quem já investiu + utilizadores da equipa.
  const [team, setTeam] = useState<string[]>([]);
  useEffect(() => {
    listMembers().then((m) => setTeam(m.map((x) => x.username))).catch(() => {});
  }, []);
  const people = [...new Set([...capitalAll.map((c) => c.who), ...team].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const byPerson = [...capital.reduce((m, c) => m.set(c.who, (m.get(c.who) ?? 0) + c.amount), new Map<string, number>())].sort((a, b) => b[1] - a[1]);

  const since = useMemo(() => firstDataDay(today), [today, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => statsBetween(since, today, today), [since, today, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reembolsos dados a clientes (Profit Sheet), mês a mês desde o início.
  const refundMonths = useMemo(() => {
    const fees = getFeeSettings();
    const out: { key: string; label: string; value: number; rate: number | null }[] = [];
    let y = Number(since.slice(0, 4));
    let m = Number(since.slice(5, 7)) - 1;
    while (`${y}-${String(m + 1).padStart(2, "0")}` <= today.slice(0, 7)) {
      const key = `${y}-${String(m + 1).padStart(2, "0")}`;
      const t = sumDays(getDays(`${key}-01`, `${key}-31`), fees);
      out.push({ key, label: `${MONTHS_SHORT[m].toUpperCase()} ${String(y).slice(2)}`, value: t.reversals, rate: t.gross ? (t.reversals / t.gross) * 100 : null });
      if (++m === 12) { m = 0; y++; }
    }
    return out;
  }, [since, today, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const refundsTotal = refundMonths.reduce((a, x) => a + x.value, 0);

  const sum = (l: Entry[]) => l.reduce((a, x) => a + x.amount, 0);
  const debtsOpen = sum(debts.filter((d) => !d.done));
  const debtsPaid = sum(debts.filter((d) => d.done));
  const refundsOpen = sum(refunds.filter((r) => !r.done));
  const refundsIn = sum(refunds.filter((r) => r.done));
  const invested = sum(capital);
  const cash = invested + all.finalProfit + refundsIn - debtsPaid;
  const future = cash + refundsOpen - debtsOpen;
  const overdue = debts.filter((d) => !d.done && d.date && d.date < today);

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">Desde {dayPt(since)} até hoje · {active === "all" ? "todas as lojas" : stores.find((s) => s.id === active)?.name ?? "esta loja"}</p>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card label="Faturação desde sempre" value={fmtMoney(all.totals.netRev)} sub={`${fmtMoney(all.totals.gross)} bruto · ${all.totals.orders} encomendas`} />
        <Card label="Lucro real desde sempre" value={fmtMoney(all.finalProfit)} tone={all.finalProfit >= 0 ? "good" : "bad"} sub={`lucro ${fmtMoney(all.totals.profit)} − ${fmtMoney(all.expenses)} de despesas`} />
        <Card label="Dinheiro em caixa (estimado)" value={fmtMoney(cash)} tone={cash >= 0 ? "good" : "bad"} sub={`${fmtMoney(invested)} de capital + lucro real + ${fmtMoney(refundsIn)} de fornecedores − ${fmtMoney(debtsPaid)} de dívidas pagas`} />
        <Card label="Posição depois de acertos" value={fmtMoney(future)} tone={future >= 0 ? "good" : "bad"} sub={`caixa + ${fmtMoney(refundsOpen)} a receber − ${fmtMoney(debtsOpen)} por pagar`} />
      </section>

      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">Reembolsos dados por mês</h2>
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground tabular-nums">{fmtMoney(refundsTotal)}</span> desde sempre
            {all.totals.gross ? ` · ${((refundsTotal / all.totals.gross) * 100).toFixed(1).replace(".", ",")}% da faturação bruta` : ""}
          </p>
        </div>
        <div className="mt-4 h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={refundMonths} margin={{ top: 16, right: 8, left: 8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
              <YAxis tickLine={false} axisLine={false} width={56} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(v: number) => formatCurrency(v, { compact: true })} />
              <Tooltip
                cursor={{ fill: "var(--muted)" }}
                contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)" }}
                formatter={(v, _n, item) => {
                  const rate = (item?.payload as { rate: number | null } | undefined)?.rate;
                  return [`${fmtMoney(Number(v))}${rate != null ? ` · ${rate.toFixed(1).replace(".", ",")}% do bruto` : ""}`, "Reembolsos"];
                }}
              />
              <Bar dataKey="value" fill="#f87171" radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} label={{ position: "top", fill: "var(--muted-foreground)", fontSize: 11, formatter: (v: unknown) => (Number(v) > 0 ? formatCurrency(Number(v), { compact: true }) : "") }} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-3">
        <EntryList
          title="Capital investido"
          total={invested}
          totalLabel="investidos"
          whoLabel="Quem investiu"
          dateLabel="Data"
          doneLabel=""
          undoLabel=""
          markLabel=""
          empty="Sem capital registado."
          warn={null}
          today={today}
          entries={capital}
          raw={capitalAll}
          setAll={setCapital}
          stores={stores}
          active={active}
          noDone
          people={people}
          summary={byPerson.length > 1 ? byPerson.map(([w, v]) => `${w} ${fmtMoney(v)}`).join(" · ") : null}
        />
        <EntryList
          title="Dívidas a futuro"
          total={debtsOpen}
          totalLabel="por pagar"
          whoLabel="A quem"
          dateLabel="Vence a"
          doneLabel="Paga"
          undoLabel="Voltar a pôr por pagar"
          markLabel="Marcar como paga"
          empty="Sem dívidas registadas."
          warn={overdue.length ? `${overdue.length} ${overdue.length === 1 ? "dívida vencida" : "dívidas vencidas"}` : null}
          today={today}
          entries={debts}
          raw={debtsAll}
          setAll={setDebts}
          stores={stores}
          active={active}
          overdueTone
          statuses={DEBT_STATUSES}
        />
        <EntryList
          title="Reembolsos de fornecedor"
          total={refundsOpen}
          totalLabel="a receber"
          whoLabel="Fornecedor"
          dateLabel="Data"
          doneLabel="Recebido"
          undoLabel="Voltar a pôr a receber"
          markLabel="Marcar como recebido"
          empty="Sem reembolsos de fornecedor registados."
          warn={null}
          today={today}
          entries={refunds}
          raw={refundsAll}
          setAll={setRefunds}
          stores={stores}
          active={active}
        />
      </section>
    </div>
  );
}

function Card({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "good" | "bad" }) {
  return (
    <div className={cn("rounded-xl border border-border bg-card p-5", tone === "good" && "border-t-2 border-t-emerald-500", tone === "bad" && "border-t-2 border-t-red-500")}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn("mt-2 text-3xl font-semibold tabular-nums", tone === "good" && "text-emerald-400", tone === "bad" && "text-red-400")}>{value}</p>
      <p className="mt-2 text-sm text-muted-foreground">{sub}</p>
    </div>
  );
}

const inputCls = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

function EntryList(props: {
  title: string; total: number; totalLabel: string; whoLabel: string; dateLabel: string; doneLabel: string; undoLabel: string; markLabel: string;
  empty: string; warn: string | null; today: string; entries: Entry[]; raw: Entry[]; setAll: (f: (p: Entry[]) => Entry[]) => void;
  stores: Store[]; active: string; overdueTone?: boolean; noDone?: boolean; people?: string[]; summary?: string | null; statuses?: typeof DEBT_STATUSES;
}) {
  const { entries, raw, setAll, today } = props;
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const open = entries.filter((e) => props.noDone || !e.done).sort((a, b) => (props.noDone ? (b.date || "").localeCompare(a.date || "") : (a.date || "9").localeCompare(b.date || "9")));
  const done = entries.filter((e) => !props.noDone && e.done).sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));
  const scopeName = (s: string) => (s === "business" || !s ? "Negócio" : props.stores.find((x) => x.id === s)?.name ?? "Loja");
  const defaultScope = props.active !== "all" && props.stores.some((s) => s.id === props.active) ? props.active : "business";
  const save = (v: Omit<Entry, "id" | "done">, id?: string) => {
    if (id) setAll((p) => p.map((x) => (x.id === id ? { ...x, ...v } : x)));
    else setAll((p) => [...p, { ...v, id: uid(), done: false }]);
    setAdding(false);
    setEditing(null);
  };
  const row = (e: Entry) =>
    editing === e.id ? (
      <li key={e.id}><EntryForm {...props} initial={raw.find((x) => x.id === e.id)} defaultScope={defaultScope} onSave={(v) => save(v, e.id)} onCancel={() => setEditing(null)} /></li>
    ) : (
      <li key={e.id} className={cn("group space-y-1.5 px-4 py-3", e.done && "opacity-60")}>
        <div className="flex items-start justify-between gap-3">
          <p className="flex min-w-0 flex-wrap items-center gap-2 font-medium">
            {e.who}
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">{scopeName(e.scope)}</span>
          </p>
          <span className="shrink-0 font-semibold tabular-nums">{fmtMoney(e.amount)}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-xs text-muted-foreground">
            {e.description ? `${e.description} · ` : ""}
            {props.noDone ? (e.date ? dayPt(e.date) : "sem data") : e.done ? `${props.doneLabel.toLowerCase()} ${e.doneAt ? dayPt(e.doneAt) : ""}` : e.date ? (
              <span className={cn(props.overdueTone && e.date < today && "text-red-400")}>{props.dateLabel.toLowerCase()} {dayPt(e.date)}{props.overdueTone && e.date < today ? " · vencida" : ""}</span>
            ) : "sem data"}
          </p>
        <div className="flex shrink-0 items-center gap-2">
          {props.statuses && (
            <select
              value={statusOf(e)}
              onChange={(ev) => {
                const st = ev.target.value;
                setAll((p) => p.map((x) => (x.id === e.id ? { ...x, status: st, done: st === "paid", doneAt: st === "paid" ? x.doneAt ?? today : null } : x)));
              }}
              className={cn("rounded-md border px-2 py-1 text-xs", props.statuses.find((s) => s.key === statusOf(e))?.cls)}
              aria-label="Estado"
            >
              {props.statuses.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          )}
          {!props.noDone && !props.statuses && <button title={e.done ? props.undoLabel : props.markLabel} aria-label={e.done ? props.undoLabel : props.markLabel} onClick={() => setAll((p) => p.map((x) => (x.id === e.id ? { ...x, done: !x.done, doneAt: x.done ? null : today } : x)))} className={cn("rounded-md border px-2 py-1 text-xs", e.done ? "border-border text-muted-foreground hover:bg-muted" : "border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10")}>
            {e.done ? <Undo2 className="size-3.5" /> : <span className="flex items-center gap-1"><Check className="size-3.5" /> {props.doneLabel}</span>}
          </button>}
          <button aria-label="Editar" onClick={() => setEditing(e.id)} className="text-muted-foreground hover:text-foreground"><Pencil className="size-3.5" /></button>
          <button aria-label="Apagar" onClick={() => setAll((p) => p.filter((x) => x.id !== e.id))} className="invisible text-muted-foreground hover:text-red-400 group-hover:visible"><X className="size-3.5" /></button>
        </div>
        </div>
      </li>
    );
  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border p-4">
        <div>
          <h2 className="font-semibold">{props.title}</h2>
          <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground tabular-nums">{fmtMoney(props.total)}</span> {props.totalLabel}{props.warn && <span className="text-red-400"> · {props.warn}</span>}</p>
          {props.summary && <p className="mt-0.5 text-xs text-muted-foreground">{props.summary}</p>}
        </div>
        <button onClick={() => setAdding(true)} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">
          <Plus className="size-4" /> Adicionar
        </button>
      </div>
      {adding && <EntryForm {...props} defaultScope={defaultScope} onSave={(v) => save(v)} onCancel={() => setAdding(false)} />}
      <ul className="divide-y divide-border text-sm">
        {open.map(row)}
        {open.length === 0 && !adding && <li className="px-4 py-8 text-center text-muted-foreground">{done.length ? "Nada em aberto." : props.empty}</li>}
      </ul>
      {done.length > 0 && (
        <div className="border-t border-border">
          <button onClick={() => setShowDone((s) => !s)} className="w-full px-4 py-2.5 text-left text-xs text-muted-foreground hover:text-foreground">
            {showDone ? "Esconder" : "Mostrar"} {done.length} {props.doneLabel.toLowerCase()}{done.length === 1 ? "" : "s"} · {fmtMoney(done.reduce((a, x) => a + x.amount, 0))}
          </button>
          {showDone && <ul className="divide-y divide-border border-t border-border text-sm">{done.map(row)}</ul>}
        </div>
      )}
    </div>
  );
}

function EntryForm({ whoLabel, dateLabel, stores, defaultScope, initial, onSave, onCancel, people }: {
  whoLabel: string; dateLabel: string; stores: Store[]; defaultScope: string; initial?: Entry; people?: string[];
  onSave: (v: Omit<Entry, "id" | "done">) => void; onCancel: () => void;
}) {
  const [who, setWho] = useState(initial?.who ?? "");
  const [typing, setTyping] = useState(!people?.length || (!!initial?.who && !people.includes(initial.who)));
  const [description, setDescription] = useState(initial?.description ?? "");
  const [amount, setAmount] = useState(initial ? String(initial.amount).replace(".", ",") : "");
  const [date, setDate] = useState(initial?.date ?? "");
  const [scope, setScope] = useState(initial?.scope || defaultScope);
  const value = Number(amount.replace(/\s/g, "").replace(",", "."));
  const valid = who.trim() && value > 0;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSave({ who: who.trim(), description: description.trim(), amount: value, date, scope, doneAt: initial?.doneAt ?? null });
      }}
      className="grid gap-2 border-b border-border p-4 sm:grid-cols-2"
    >
      {people && !typing ? (
        <select
          autoFocus
          value={who}
          onChange={(e) => {
            if (e.target.value === "__new") {
              setTyping(true);
              setWho("");
            } else setWho(e.target.value);
          }}
          className={inputCls}
          aria-label={whoLabel}
        >
          <option value="">{whoLabel}…</option>
          {people.map((p) => <option key={p} value={p}>{p}</option>)}
          <option value="__new">+ Outra pessoa</option>
        </select>
      ) : (
        <span className="flex gap-2">
          <input autoFocus placeholder={whoLabel} value={who} onChange={(e) => setWho(e.target.value)} className={inputCls} />
          {people?.length ? <button type="button" onClick={() => { setTyping(false); setWho(""); }} className="shrink-0 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted">Lista</button> : null}
        </span>
      )}
      <input placeholder="Valor €" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
      <input placeholder="Descrição (opcional)" value={description} onChange={(e) => setDescription(e.target.value)} className={cn(inputCls, "sm:col-span-2")} />
      <label className="flex items-center gap-2 text-sm text-muted-foreground"><span className="shrink-0">{dateLabel}</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} /></label>
      <select value={scope} onChange={(e) => setScope(e.target.value)} className={inputCls} aria-label="Para que loja">
        <option value="business">Todo o negócio</option>
        {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <div className="flex gap-2">
        <button disabled={!valid} className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50">Guardar</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </form>
  );
}
