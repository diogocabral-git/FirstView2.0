"use client";

import { useMemo, useState } from "react";
import { Briefcase, Pencil, Plus, Repeat, Sparkles, User, Users, X } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn, formatCurrency } from "@/lib/utils";
import { activeStoreId, useMounted, useStore, type Store } from "@/lib/store";
import { useStores } from "@/components/cases/store-overview";
import { addDays, MONTHS_LONG, MONTHS_SHORT, shiftMonth, todayInLisbon } from "@/lib/dates";
import { PeriodSelect, customLabel, initialPeriod, periodDates, type Period } from "@/components/ui/range-picker";
import {
  CURRENCY_SYMBOL, EXPENSE_CURRENCIES, EXPENSES_KEY, expenseCategories, forStore, toEuros, initialExpenses, initialSubscriptions, monthExpenses, subscriptionChargeInMonth, SUBSCRIPTIONS_KEY,
  type Expense, type ExpenseCategory, type Subscription,
} from "@/lib/expenses";

const icons: Record<ExpenseCategory, React.ElementType> = { operations: Briefcase, team: Users, personal: User, extra: Sparkles };
const money = (v: number) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(v);
const uid = () => Math.random().toString(36).slice(2, 10);

export function ExpensesPage() {
  const mounted = useMounted();
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return <ExpensesInner />;
}

/** Meses (ano, mês) que tocam no intervalo. */
function monthsBetween(from: string, to: string) {
  const out: { y: number; m: number }[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7)) - 1;
  const end = to.slice(0, 7);
  while (`${y}-${String(m + 1).padStart(2, "0")}` <= end) {
    out.push({ y, m });
    m++;
    if (m === 12) { m = 0; y++; }
  }
  return out;
}

function ExpensesInner() {
  const [today] = useState(todayInLisbon);
  const [period, setPeriod] = useState<Period>(() => initialPeriod(today));
  const span = periodDates(period.range, today, period.custom);
  const ym = { y: Number(span.to.slice(0, 4)), m: Number(span.to.slice(5, 7)) - 1 };
  const expFallback = useMemo(() => initialExpenses, []);
  const subFallback = useMemo(() => initialSubscriptions, []);
  const [allExpenses, setExpenses] = useStore<Expense[]>(EXPENSES_KEY, expFallback);
  const [allSubs, setSubs] = useStore<Subscription[]>(SUBSCRIPTIONS_KEY, subFallback);
  const { stores } = useStores();
  const active = activeStoreId();
  const ids = stores.map((s) => s.id);
  // O que conta para a loja ativa (despesas do negócio repartidas pelas lojas).
  const expenses = forStore(allExpenses, active, ids);
  const subs = forStore(allSubs, active, ids);
  const scopeLabel = (scope: string) => (scope === "business" || !scope ? "Negócio" : stores.find((x) => x.id === scope)?.name ?? "Loja");
  const split = (scope: string) => active !== "all" && (scope === "business" || !scope) && stores.length > 1;
  const defaultScope = active !== "all" && ids.includes(active) ? active : "business";
  const [adding, setAdding] = useState<ExpenseCategory | null>(null);
  const [addingSub, setAddingSub] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const rawExpense = (id: string) => allExpenses.find((x) => x.id === id);
  const rawSub = (id: string) => allSubs.find((x) => x.id === id);

  const inSpan = (d: string) => d >= span.from && d <= span.to;
  const monthItems = expenses.filter((e) => inSpan(e.date));
  // Subscrições: contam em cada mês do período (cobrança do mês inteiro).
  const chargeIn = (sub: Subscription, from: string, to: string) => monthsBetween(from, to).reduce((a, { y, m }) => a + subscriptionChargeInMonth(sub, y, m), 0);
  const subCharge = (sub: Subscription) => chargeIn(sub, span.from, span.to);
  // Todas as subscrições: as que contam no período primeiro, depois as que ainda não começaram, por fim as terminadas.
  const subRank = (s: Subscription) => (subCharge(s) > 0 ? 0 : s.startDate > span.to ? 1 : s.endDate && s.endDate < span.from ? 3 : 2);
  const activeSubs = [...subs].sort((a, b) => subRank(a) - subRank(b) || a.name.localeCompare(b.name));
  const [ending, setEnding] = useState<{ id: string; month: string } | null>(null);
  const monthName = (iso: string) => `${MONTHS_LONG[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
  const lastDayOf = (ym: string) => {
    const [y, m] = ym.split("-").map(Number);
    return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  };
  const subsInPeriod = subs.reduce((a, s) => a + subCharge(s), 0);
  const totalsFor = (from: string, to: string) => {
    const byCategory: Record<ExpenseCategory, number> = { operations: 0, team: 0, personal: 0, extra: 0 };
    for (const e of expenses) if (e.date >= from && e.date <= to) byCategory[e.category] += e.amount;
    for (const sub of subs) byCategory[sub.category] += chargeIn(sub, from, to);
    return { byCategory, total: Object.values(byCategory).reduce((a, b) => a + b, 0) };
  };
  const { byCategory, total } = totalsFor(span.from, span.to);
  const spanLen = Math.round((Date.parse(`${span.to}T12:00:00Z`) - Date.parse(`${span.from}T12:00:00Z`)) / 864e5) + 1;
  const prevPeriodTotal = totalsFor(addDays(span.from, -spanLen), addDays(span.from, -1)).total;
  const runningSubs = subs.filter((s) => !s.endDate || s.endDate >= today);
  const monthlySubs = runningSubs.reduce((a, s) => a + (s.cycle === "monthly" ? s.amount : s.amount / 12), 0);

  const history = Array.from({ length: 12 }, (_, i) => {
    const { y, m } = shiftMonth(ym.y, ym.m, i - 11);
    return { label: MONTHS_SHORT[m].toUpperCase(), total: monthExpenses(expenses, subs, y, m).total };
  });
  const withData = history.filter((h) => h.total > 0);
  const priciest = withData.reduce((a, b) => (b.total > a.total ? b : a), { label: "—", total: 0 });
  const avg = withData.length ? withData.reduce((a, b) => a + b.total, 0) / withData.length : 0;
  const change = prevPeriodTotal ? ((total - prevPeriodTotal) / prevPeriodTotal) * 100 : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Despesas</h1>
          <p className="text-muted-foreground">O que sai, por categoria e por loja. Entra no cálculo do lucro.</p>
        </div>
        <PeriodSelect value={period} today={today} onChange={setPeriod} allowFuture />
      </div>

      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Despesas · {period.range === "month" ? `${MONTHS_LONG[ym.m]} ${ym.y}` : customLabel(span)} · {money(total)}</p>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {expenseCategories.map((c) => {
          const Icon = icons[c.key];
          const items = monthItems.filter((e) => e.category === c.key);
          const subItems = subs.filter((s) => s.category === c.key && subCharge(s) > 0);
          const value = byCategory[c.key];
          const share = total ? Math.round((value / total) * 100) : 0;
          return (
            <div key={c.key} className="flex flex-col rounded-xl border border-border bg-card">
              <div className="flex items-center justify-between gap-2 border-b border-border p-4">
                <div className="flex items-center gap-3">
                  <span className="flex size-9 items-center justify-center rounded-lg bg-muted"><Icon className="size-4 text-primary" /></span>
                  <div>
                    <p className="font-medium">{c.label}</p>
                    <p className="text-xs text-muted-foreground">{items.length + subItems.length} despesas</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="font-semibold tabular-nums">{money(value)}</p>
                  <p className="text-xs text-muted-foreground">{share}% do mês</p>
                </div>
              </div>
              <ul className="flex-1 divide-y divide-border text-sm">
                {subItems.map((s) => (
                  <li key={s.id} className="flex items-center justify-between px-4 py-2.5">
                    <span className="flex items-center gap-2">{s.name} <Repeat className="size-3 text-muted-foreground" aria-label="Subscrição" /><ScopeTag label={scopeLabel(s.scope)} split={split(s.scope)} /></span>
                    <span className="tabular-nums">{money(subCharge(s))}</span>
                  </li>
                ))}
                {items.map((e) => editing === e.id && rawExpense(e.id) ? (
                  <li key={e.id}>
                    <ExpenseForm
                      stores={stores}
                      defaultScope={defaultScope}
                      defaultDate={e.date}
                      initial={rawExpense(e.id)}
                      onCancel={() => setEditing(null)}
                      onSave={(v, category) => {
                        setExpenses((prev) => prev.map((x) => (x.id === e.id ? { ...x, ...v, category: category ?? x.category } : x)));
                        setEditing(null);
                      }}
                    />
                  </li>
                ) : (
                  <li key={e.id} className="group flex items-center justify-between px-4 py-2.5">
                    <span className="flex items-center gap-2">{e.description}<ScopeTag label={scopeLabel(e.scope)} split={split(e.scope)} /></span>
                    <span className="flex items-center gap-2 tabular-nums">
                      <Original x={e} />
                      {money(e.amount)}
                      <button aria-label="Editar despesa" onClick={() => setEditing(e.id)} className="invisible text-muted-foreground hover:text-foreground group-hover:visible">
                        <Pencil className="size-3.5" />
                      </button>
                      <button aria-label="Apagar despesa" onClick={() => setExpenses((prev) => prev.filter((x) => x.id !== e.id))} className="invisible text-muted-foreground hover:text-red-400 group-hover:visible">
                        <X className="size-3.5" />
                      </button>
                    </span>
                  </li>
                ))}
                {items.length + subItems.length === 0 && (
                  <li className="px-4 py-8 text-center text-muted-foreground">Nada em {c.label.toLowerCase()} este mês</li>
                )}
              </ul>
              {adding === c.key ? (
                <ExpenseForm
                  stores={stores}
                  defaultScope={defaultScope}
                  defaultDate={inSpan(today) ? today : span.from}
                  onCancel={() => setAdding(null)}
                  onSave={(e) => {
                    setExpenses((prev) => [...prev, { ...e, id: uid(), category: c.key }]);
                    setAdding(null);
                  }}
                />
              ) : (
                <button onClick={() => setAdding(c.key)} className="flex items-center justify-center gap-1.5 border-t border-border py-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
                  <Plus className="size-3.5" /> {c.join}
                </button>
              )}
            </div>
          );
        })}
      </section>

      <AllExpenses
        expenses={monthItems}
        subs={subs}
        months={monthsBetween(span.from, span.to)}
        scopeLabel={scopeLabel}
        split={split}
        label={period.range === "month" ? `${MONTHS_LONG[ym.m]} ${ym.y}` : customLabel(span)}
      />

      <section className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border p-4">
            <h2 className="font-semibold">Subscrições</h2>
            <button onClick={() => setAddingSub(true)} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">
              <Plus className="size-4" /> Subscrição
            </button>
          </div>
          <div className="p-4">
            <p className="text-2xl font-semibold tabular-nums">{money(subsInPeriod)} <span className="text-sm font-normal text-muted-foreground">no período (já somado nas despesas)</span></p>
            <p className="mt-1 text-sm text-muted-foreground">{money(monthlySubs)} por mês · {runningSubs.length} {runningSubs.length === 1 ? "subscrição ativa" : "subscrições ativas"}</p>
          </div>
          {addingSub && (
            <SubscriptionForm
              stores={stores}
              defaultScope={defaultScope}
              defaultDate={today}
              onCancel={() => setAddingSub(false)}
              onSave={(s) => {
                setSubs((prev) => [...prev, { ...s, id: uid() }]);
                setAddingSub(false);
              }}
            />
          )}
          <ul className="divide-y divide-border border-t border-border text-sm">
            {activeSubs.map((s) => editing === s.id && rawSub(s.id) ? (
              <li key={s.id}>
                <SubscriptionForm
                  stores={stores}
                  defaultScope={defaultScope}
                  defaultDate={s.startDate}
                  initial={rawSub(s.id)}
                  onCancel={() => setEditing(null)}
                  onSave={(v) => {
                    setSubs((prev) => prev.map((x) => (x.id === s.id ? { ...x, ...v, endDate: x.endDate } : x)));
                    setEditing(null);
                  }}
                />
              </li>
            ) : (
              <li key={s.id} className={cn("flex flex-wrap items-center justify-between gap-3 px-4 py-3", subCharge(s) === 0 && "opacity-60")}>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="w-12 text-xs text-muted-foreground">dia {Number(s.startDate.slice(8, 10))}</span>
                  <span className="font-medium">{s.name}</span>
                  <ScopeTag label={scopeLabel(s.scope)} split={split(s.scope)} />
                  <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                    {expenseCategories.find((c) => c.key === s.category)?.label} · {s.cycle === "monthly" ? "mensal" : "anual"}
                  </span>
                  {s.startDate > span.to && <span className="text-xs text-sky-400">começa {s.startDate.split("-").reverse().join("/")}</span>}
                  {s.endDate && <span className="text-xs text-amber-400">{s.endDate < today ? "terminada" : "cancelada"} · último mês {monthName(s.endDate)}</span>}
                </div>
                <div className="flex items-center gap-3">
                  <Original x={s} />
                  <span className="tabular-nums">{money(s.amount)}</span>
                  <button aria-label="Editar subscrição" onClick={() => setEditing(s.id)} className="text-muted-foreground hover:text-foreground">
                    <Pencil className="size-3.5" />
                  </button>
                  {ending?.id === s.id ? (
                    <span className="flex items-center gap-2 text-xs">
                      <span className="text-muted-foreground">Último mês a pagar</span>
                      <input type="month" value={ending.month} min={s.startDate.slice(0, 7)} onChange={(e) => setEnding({ id: s.id, month: e.target.value })} className="rounded-md border border-border bg-background px-2 py-1 text-xs" aria-label="Último mês a pagar" />
                      <button
                        disabled={!ending.month}
                        onClick={() => {
                          setSubs((prev) => prev.map((x) => (x.id === s.id ? { ...x, endDate: lastDayOf(ending.month) } : x)));
                          setEnding(null);
                        }}
                        className="rounded-md bg-red-500/15 px-2 py-1 text-red-300 hover:bg-red-500/25 disabled:opacity-50"
                      >
                        Cancelar subscrição
                      </button>
                      <button onClick={() => setEnding(null)} className="text-muted-foreground hover:text-foreground">Voltar</button>
                    </span>
                  ) : s.endDate ? (
                    <button onClick={() => setSubs((prev) => prev.map((x) => (x.id === s.id ? { ...x, endDate: null } : x)))} className="text-xs text-muted-foreground hover:text-foreground">
                      Retomar
                    </button>
                  ) : (
                    <button onClick={() => setEnding({ id: s.id, month: today.slice(0, 7) })} className="text-xs text-muted-foreground hover:text-red-400">
                      Cancelar
                    </button>
                  )}
                </div>
              </li>
            ))}
            {activeSubs.length === 0 && <li className="px-4 py-8 text-center text-muted-foreground">Sem subscrições.</li>}
          </ul>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <h2 className="font-semibold">Ao longo dos meses</h2>
          <div className="mt-3 flex flex-wrap items-baseline gap-2">
            <span className="text-3xl font-semibold tabular-nums">{money(total)}</span>
            {change !== null && (
              <span className={cn("text-sm", change > 0 ? "text-red-400" : "text-emerald-400")}>
                {change > 0 ? "+" : ""}{change.toFixed(1).replace(".", ",")}% vs período anterior
              </span>
            )}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <div className="rounded-lg bg-muted p-3"><p className="text-muted-foreground">Mês mais caro</p><p className="font-medium">{priciest.label} · {money(priciest.total)}</p></div>
            <div className="rounded-lg bg-muted p-3"><p className="text-muted-foreground">Média mensal</p><p className="font-medium">{money(avg)}</p></div>
          </div>
          <div className="mt-4 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={history} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
                <YAxis tickLine={false} axisLine={false} width={56} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(v: number) => formatCurrency(v, { compact: true })} />
                <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)" }} formatter={(v) => [money(Number(v)), "Despesas"]} />
                <Bar dataKey="total" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>
    </div>
  );
}

const inputCls = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

function ScopeTag({ label, split }: { label: string; split: boolean }) {
  return (
    <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground" title={split ? "Despesa de todo o negócio: aqui conta a parte desta loja" : undefined}>
      {label}{split ? " · parte" : ""}
    </span>
  );
}

function ScopeSelect({ stores, value, onChange }: { stores: Store[]; value: string; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls} aria-label="Para que loja">
      <option value="business">Todo o negócio</option>
      {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
  );
}

type Line = { id: string; date: string; name: string; category: ExpenseCategory; scope: string; amount: number; sub: boolean; x: { currency?: string; originalAmount?: number } };

/** Todas as despesas do período numa lista por data (despesas soltas + cobranças das subscrições). */
function AllExpenses({ expenses, subs, months, scopeLabel, split, label }: {
  expenses: Expense[]; subs: Subscription[]; months: { y: number; m: number }[];
  scopeLabel: (s: string) => string; split: (s: string) => boolean; label: string;
}) {
  const [open, setOpen] = useState(true);
  const [cat, setCat] = useState<ExpenseCategory | "all">("all");
  const lines: Line[] = [
    ...expenses.map((e) => ({ id: e.id, date: e.date, name: e.description, category: e.category, scope: e.scope, amount: e.amount, sub: false, x: e })),
    ...subs.flatMap((s) =>
      months.flatMap(({ y, m }) => {
        const amount = subscriptionChargeInMonth(s, y, m);
        if (amount <= 0) return [];
        const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
        const day = Math.min(Number(s.startDate.slice(8, 10)) || 1, dim);
        const date = `${y}-${String(m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        return [{ id: `${s.id}-${y}-${m}`, date, name: s.name, category: s.category, scope: s.scope, amount, sub: true, x: s }];
      }),
    ),
  ].sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
  const shown = cat === "all" ? lines : lines.filter((l) => l.category === cat);
  const total = shown.reduce((a, l) => a + l.amount, 0);
  return (
    <section className="rounded-xl border border-border bg-card">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between gap-3 p-4 text-left">
        <div>
          <h2 className="font-semibold">Todas as despesas · {label}</h2>
          <p className="text-xs text-muted-foreground">{shown.length} {shown.length === 1 ? "despesa" : "despesas"} · {money(total)}</p>
        </div>
        <span className="text-sm text-muted-foreground">{open ? "Esconder" : "Mostrar"}</span>
      </button>
      {open && (
        <>
          <div className="flex flex-wrap gap-2 border-t border-border px-4 py-3">
            {[{ key: "all" as const, label: "Todas" }, ...expenseCategories].map((c) => (
              <button
                key={c.key}
                onClick={() => setCat(c.key)}
                className={cn("rounded-full border px-3 py-1 text-xs", cat === c.key ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:bg-muted")}
              >
                {c.label}
              </button>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-y border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Data</th>
                  <th className="px-4 py-2 font-medium">Despesa</th>
                  <th className="px-4 py-2 font-medium">Categoria</th>
                  <th className="px-4 py-2 font-medium">Loja</th>
                  <th className="px-4 py-2 text-right font-medium">Valor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shown.map((l) => (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-muted-foreground">{l.date.split("-").reverse().join("/")}</td>
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-2">{l.name}{l.sub && <Repeat className="size-3 text-muted-foreground" aria-label="Subscrição" />}</span>
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">{expenseCategories.find((c) => c.key === l.category)?.label}</td>
                    <td className="px-4 py-2.5"><ScopeTag label={scopeLabel(l.scope)} split={split(l.scope)} /></td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">
                      <span className="inline-flex items-center gap-2"><Original x={l.x} />{money(l.amount)}</span>
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">Sem despesas nestas datas.</td></tr>}
              </tbody>
              {shown.length > 0 && (
                <tfoot className="border-t border-border font-medium">
                  <tr>
                    <td colSpan={4} className="px-4 py-2.5">Total</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{money(total)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function CurrencySelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputCls, "w-24 shrink-0")} aria-label="Moeda">
      {EXPENSE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
    </select>
  );
}

function ConvertNote({ currency, error }: { currency: string; error: string | null }) {
  if (error) return <p className="text-xs text-red-400">{error}</p>;
  if (currency === "EUR") return null;
  return <p className="text-xs text-muted-foreground">Ao guardar, converte para euros com o câmbio do BCE desse dia.</p>;
}

function useConvert() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const convert = async (value: number, currency: string, date: string) => {
    setBusy(true);
    setError(null);
    try {
      return await toEuros(value, currency, date);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível converter.");
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, convert };
}

/** Valor original ao lado do valor em euros (ex.: "449,00 £"). */
function Original({ x }: { x: { currency?: string; originalAmount?: number } }) {
  if (!x.currency || x.currency === "EUR" || x.originalAmount === undefined) return null;
  const v = new Intl.NumberFormat("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(x.originalAmount);
  return <span className="text-xs text-muted-foreground" title="Valor original, convertido para euros">{v} {CURRENCY_SYMBOL[x.currency] ?? x.currency}</span>;
}

function ExpenseForm({ stores, defaultScope, defaultDate, initial, onSave, onCancel }: {
  stores: Store[]; defaultScope: string; defaultDate: string; initial?: Expense;
  onSave: (e: Omit<Expense, "id" | "category">, category?: ExpenseCategory) => void; onCancel: () => void;
}) {
  const [scope, setScope] = useState(initial?.scope || defaultScope);
  const [description, setDescription] = useState(initial?.description ?? "");
  const [amount, setAmount] = useState(initial ? String(initial.originalAmount ?? initial.amount).replace(".", ",") : "");
  const [currency, setCurrency] = useState(initial?.currency ?? "EUR");
  const [date, setDate] = useState(initial?.date ?? defaultDate);
  const [category, setCategory] = useState<ExpenseCategory | undefined>(initial?.category);
  const { busy, error, convert } = useConvert();
  const value = Number(amount.replace(",", "."));
  const valid = description.trim() && value > 0 && !busy;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        const eur = await convert(value, currency, date);
        if (eur) onSave({ description: description.trim(), date, scope, ...eur }, category);
      }}
      className="space-y-2 border-t border-border p-3"
    >
      <input autoFocus placeholder="Descrição (ex.: edição de vídeo)" value={description} onChange={(e) => setDescription(e.target.value)} className={inputCls} />
      <div className="flex gap-2">
        <input placeholder="Valor" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
        <CurrencySelect value={currency} onChange={setCurrency} />
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
      </div>
      <ConvertNote currency={currency} error={error} />
      <ScopeSelect stores={stores} value={scope} onChange={setScope} />
      {category && (
        <select value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)} className={inputCls} aria-label="Categoria">
          {expenseCategories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
      )}
      <div className="flex gap-2">
        <button disabled={!valid} className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? "A converter…" : "Guardar"}</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </form>
  );
}

function SubscriptionForm({ stores, defaultScope, defaultDate, initial, onSave, onCancel }: {
  stores: Store[]; defaultScope: string; defaultDate: string; initial?: Subscription;
  onSave: (s: Omit<Subscription, "id">) => void; onCancel: () => void;
}) {
  const [scope, setScope] = useState(initial?.scope || defaultScope);
  const [name, setName] = useState(initial?.name ?? "");
  const [amount, setAmount] = useState(initial ? String(initial.originalAmount ?? initial.amount).replace(".", ",") : "");
  const [currency, setCurrency] = useState(initial?.currency ?? "EUR");
  const { busy, error, convert } = useConvert();
  const [category, setCategory] = useState<ExpenseCategory>(initial?.category ?? "operations");
  const [cycle, setCycle] = useState<"monthly" | "yearly">(initial?.cycle ?? "monthly");
  const [startDate, setStartDate] = useState(initial?.startDate ?? defaultDate);
  const value = Number(amount.replace(",", "."));
  const valid = name.trim() && value > 0 && !busy;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        const eur = await convert(value, currency, startDate);
        if (eur) onSave({ name: name.trim(), category, cycle, startDate, endDate: null, scope, ...eur });
      }}
      className="grid gap-2 border-t border-border p-4 sm:grid-cols-2"
    >
      <input autoFocus placeholder="Nome (ex.: Claude)" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
      <div className="flex gap-2">
        <input placeholder="Valor" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
        <CurrencySelect value={currency} onChange={setCurrency} />
      </div>
      <select value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)} className={inputCls}>
        {expenseCategories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
      </select>
      <select value={cycle} onChange={(e) => setCycle(e.target.value as "monthly" | "yearly")} className={inputCls}>
        <option value="monthly">Repete-se mensalmente</option>
        <option value="yearly">Repete-se anualmente</option>
      </select>
      <ScopeSelect stores={stores} value={scope} onChange={setScope} />
      <label className="flex items-center gap-2 text-sm text-muted-foreground">Começa em <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputCls} /></label>
      <div className="sm:col-span-2"><ConvertNote currency={currency} error={error} /></div>
      <div className="flex items-center gap-2">
        <button disabled={!valid} className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? "A converter…" : "Guardar"}</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </form>
  );
}
