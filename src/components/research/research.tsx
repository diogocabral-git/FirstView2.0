"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ExternalLink, FlaskConical, ImageOff, Pencil, Plus, Search, Trash2, Trophy } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMounted, useStore } from "@/lib/store";
import { useAuthorName } from "@/lib/supabase/use-username";
import { useStores } from "@/components/cases/store-overview";
import { askConfirm } from "@/components/ui/dialog";
import { fmtInt, fmtMoney, fmtPct, fmtX, parseNumber } from "@/components/profit-sheet/format";
import {
  DECISIONS, RESEARCH_KEY, STATUSES, economics, emptyResult, newItem, noResearch, suggestion, testNumbers,
  type Decision, type ResearchItem, type Status, type TestResult,
} from "@/lib/research";

// Research: produtos a pesquisar e testar. Resultados de Research: o que deu cada teste.

const inputCls = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";
const dayFmt = new Intl.DateTimeFormat("pt-PT", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtDay = (iso: string | null) => (iso ? dayFmt.format(new Date(`${iso}T12:00:00Z`)) : "");
const fmtBer = (v: number | null) => (v === null ? "—" : Number.isFinite(v) ? fmtX(v) : "∞");

function Loading() {
  return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
}

function Pill({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <span className={cn("whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium", tone)}>{children}</span>;
}

const statusOf = (s: Status) => STATUSES.find((x) => x.key === s)!;
const decisionOf = (d: Decision) => DECISIONS.find((x) => x.key === d) ?? null;

function Thumb({ src }: { src: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className="size-10 shrink-0 rounded-md bg-muted object-cover" />
  ) : (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted"><ImageOff className="size-4 text-muted-foreground" /></span>
  );
}

function useStoreNames() {
  const { stores } = useStores();
  return { stores, nameOf: (id: string | null) => (id ? stores.find((s) => s.id === id)?.name ?? "" : "") };
}

// ---------------------------------------------------------------- Research

export function Research() {
  return useMounted() ? <ResearchInner /> : <Loading />;
}

function ResearchInner() {
  const [items, setItems] = useStore<ResearchItem[]>(RESEARCH_KEY, noResearch);
  const { stores, nameOf } = useStoreNames();
  const author = useAuthorName();
  const [editing, setEditing] = useState<ResearchItem | null>(null);
  const [resultFor, setResultFor] = useState<ResearchItem | null>(null);
  const [status, setStatus] = useState<Status | "all">("all");
  const [store, setStore] = useState<string>("all");
  const [q, setQ] = useState("");

  const save = (item: ResearchItem) => {
    setItems((prev) => (prev.some((p) => p.id === item.id) ? prev.map((p) => (p.id === item.id ? item : p)) : [{ ...item, by: author ?? undefined }, ...prev]));
    setEditing(null);
  };
  const remove = async (item: ResearchItem) => {
    if (await askConfirm({ title: `Apagar "${item.name}"?`, body: "O produto e o resultado do teste deixam de aparecer.", confirmLabel: "Apagar", tone: "danger" }))
      setItems((prev) => prev.filter((p) => p.id !== item.id));
  };

  const query = q.trim().toLowerCase();
  const list = items.filter(
    (i) =>
      (status === "all" || i.status === status) &&
      (store === "all" || (store === "none" ? !i.storeId : i.storeId === store)) &&
      (!query || [i.name, i.niche, i.notes, i.supplier].some((t) => t.toLowerCase().includes(query))),
  );
  const count = (s: Status) => items.filter((i) => i.status === s).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Research</h1>
          <p className="text-muted-foreground">Produtos a pesquisar e testar, com custos, margem e Breakeven ROAS.</p>
        </div>
        <button onClick={() => setEditing(newItem())} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
          <Plus className="size-4" /> Novo produto
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {STATUSES.map((s) => (
          <button
            key={s.key}
            onClick={() => setStatus(status === s.key ? "all" : s.key)}
            className={cn("rounded-xl border bg-card p-4 text-left transition-colors", status === s.key ? "border-primary" : "border-border hover:border-primary/50")}
          >
            <div className="text-sm text-muted-foreground">{s.label}</div>
            <div className="text-2xl font-semibold tabular-nums">{count(s.key)}</div>
          </button>
        ))}
      </div>

      {editing && <ItemForm initial={editing} stores={stores} onCancel={() => setEditing(null)} onSave={save} />}
      {resultFor && (
        <ResultForm
          item={resultFor}
          onCancel={() => setResultFor(null)}
          onSave={(result, next) => {
            setItems((prev) => prev.map((p) => (p.id === resultFor.id ? { ...p, result, status: next } : p)));
            setResultFor(null);
          }}
        />
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar produto, nicho, fornecedor…" className={cn(inputCls, "pl-9")} />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value as Status | "all")} className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
          <option value="all">Todos os estados</option>
          {STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
        <select value={store} onChange={(e) => setStore(e.target.value)} className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
          <option value="all">Todas as lojas</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value="none">Sem loja</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[980px] text-sm">
          <thead className="text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-4 py-2.5 text-left font-medium">Produto</th>
              <th className="px-3 py-2.5 text-left font-medium">Loja</th>
              <th className="px-3 py-2.5 text-right font-medium">Preço</th>
              <th className="px-3 py-2.5 text-right font-medium">Custo</th>
              <th className="px-3 py-2.5 text-right font-medium">Margem</th>
              <th className="px-3 py-2.5 text-right font-medium" title="Breakeven ROAS: preço ÷ margem">BER</th>
              <th className="px-3 py-2.5 text-left font-medium">Estado</th>
              <th className="px-3 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">
                  {items.length ? "Nenhum produto com estes filtros." : <>Ainda não há produtos em research. <button onClick={() => setEditing(newItem())} className="text-primary hover:underline">Adicionar o primeiro</button></>}
                </td>
              </tr>
            )}
            {list.map((i) => {
              const e = economics(i);
              const d = decisionOf(i.result?.decision ?? null);
              return (
                <tr key={i.id} className="border-b border-border align-middle last:border-0">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Thumb src={i.image} />
                      <div className="min-w-0">
                        <p className="line-clamp-1 font-medium">{i.name || <span className="text-muted-foreground">Sem nome</span>}</p>
                        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                          {i.niche && <span>{i.niche}</span>}
                          {i.link && <a href={i.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">Produto <ExternalLink className="size-3" /></a>}
                          {i.supplier && <a href={i.supplier} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">Fornecedor <ExternalLink className="size-3" /></a>}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-muted-foreground">{nameOf(i.storeId) || "—"}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{fmtMoney(i.price)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{i.cost === null ? "—" : fmtMoney(i.cost + (i.shipping ?? 0))}</td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {e.margin === null ? "—" : <>{fmtMoney(e.margin)} <span className="text-xs text-muted-foreground">{fmtPct(e.marginPct)}</span></>}
                  </td>
                  <td className="px-3 py-3 text-right font-medium tabular-nums">{fmtBer(e.ber)}</td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1">
                      <Pill tone={statusOf(i.status).tone}>{statusOf(i.status).label}</Pill>
                      {d && <Pill tone={d.tone}>{d.label}</Pill>}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex justify-end gap-1">
                      <button onClick={() => setResultFor(i)} className="flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-muted">
                        <Trophy className="size-3.5" /> {i.result ? "Resultado" : "Registar resultado"}
                      </button>
                      <button aria-label="Editar" onClick={() => setEditing(i)} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil className="size-4" /></button>
                      <button aria-label="Apagar" onClick={() => remove(i)} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-red-400"><Trash2 className="size-4" /></button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MoneyField({ label, value, onChange, integer }: { label: string; value: number | null; onChange: (v: number | null) => void; integer?: boolean }) {
  const [text, setText] = useState(value === null ? "" : String(value).replace(".", ","));
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const v = parseNumber(e.target.value);
          onChange(v === null ? null : integer ? Math.round(v) : v);
        }}
        className={cn(inputCls, "tabular-nums")}
      />
    </label>
  );
}

function Field({ label, value, onChange, placeholder, wide }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; wide?: boolean }) {
  return (
    <label className={cn("flex flex-col gap-1 text-sm", wide && "sm:col-span-2")}>
      <span className="text-muted-foreground">{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={inputCls} />
    </label>
  );
}

function ItemForm({ initial, stores, onCancel, onSave }: { initial: ResearchItem; stores: { id: string; name: string }[]; onCancel: () => void; onSave: (i: ResearchItem) => void }) {
  const [i, setI] = useState(initial);
  const set = (patch: Partial<ResearchItem>) => setI((prev) => ({ ...prev, ...patch }));
  const e = economics(i);
  return (
    <form onSubmit={(ev) => { ev.preventDefault(); if (i.name.trim()) onSave({ ...i, name: i.name.trim() }); }} className="space-y-4 rounded-xl border border-primary/40 bg-card p-5">
      <h3 className="flex items-center gap-2 font-semibold"><FlaskConical className="size-4 text-primary" /> {initial.name ? `Editar ${initial.name}` : "Novo produto"}</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Nome do produto *" value={i.name} onChange={(v) => set({ name: v })} wide />
        <Field label="Nicho" value={i.niche} onChange={(v) => set({ niche: v })} placeholder="ex.: casa, moda, pets" />
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Loja</span>
          <select value={i.storeId ?? ""} onChange={(ev) => set({ storeId: ev.target.value || null })} className={inputCls}>
            <option value="">Sem loja</option>
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <Field label="Link do produto / anúncio" value={i.link} onChange={(v) => set({ link: v })} placeholder="https://" wide />
        <Field label="Link do fornecedor" value={i.supplier} onChange={(v) => set({ supplier: v })} placeholder="https://" wide />
        <Field label="Imagem (link)" value={i.image} onChange={(v) => set({ image: v })} placeholder="https://…jpg" wide />
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Estado</span>
          <select value={i.status} onChange={(ev) => set({ status: ev.target.value as Status })} className={inputCls}>
            {STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
        <MoneyField label="Preço de venda" value={i.price} onChange={(v) => set({ price: v })} />
        <MoneyField label="Custo do produto" value={i.cost} onChange={(v) => set({ cost: v })} />
        <MoneyField label="Envio" value={i.shipping} onChange={(v) => set({ shipping: v })} />
        <div className="flex flex-col justify-end gap-1 rounded-lg bg-muted/40 px-3 py-2 text-sm">
          <span className="text-muted-foreground">Margem · BER</span>
          <span className="font-medium tabular-nums">{e.margin === null ? "—" : `${fmtMoney(e.margin)} (${fmtPct(e.marginPct)})`} · {fmtBer(e.ber)}</span>
        </div>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Concorrentes (links, um por linha)</span>
          <textarea rows={3} value={i.competitors} onChange={(ev) => set({ competitors: ev.target.value })} className={inputCls} />
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Notas</span>
          <textarea rows={3} value={i.notes} onChange={(ev) => set({ notes: ev.target.value })} className={inputCls} />
        </label>
      </div>
      <div className="flex gap-2">
        <button disabled={!i.name.trim()} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Guardar</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </form>
  );
}

function ResultForm({ item, onCancel, onSave }: { item: ResearchItem; onCancel: () => void; onSave: (r: TestResult, status: Status) => void }) {
  const [r, setR] = useState<TestResult>(item.result ?? emptyResult());
  const set = (patch: Partial<TestResult>) => setR((prev) => ({ ...prev, ...patch }));
  const preview: ResearchItem = { ...item, result: r };
  const n = testNumbers(preview)!;
  const hint = decisionOf(suggestion(preview));
  const finished = r.decision !== null;
  return (
    <form onSubmit={(ev) => { ev.preventDefault(); onSave(r, finished ? "tested" : "testing"); }} className="space-y-4 rounded-xl border border-primary/40 bg-card p-5">
      <h3 className="flex items-center gap-2 font-semibold"><Trophy className="size-4 text-primary" /> Resultado do teste · {item.name}</h3>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Início</span>
          <input type="date" value={r.from ?? ""} onChange={(e) => set({ from: e.target.value || null })} className={inputCls} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Fim</span>
          <input type="date" value={r.to ?? ""} onChange={(e) => set({ to: e.target.value || null })} className={inputCls} />
        </label>
        <MoneyField label="Gasto em anúncios" value={r.spend} onChange={(v) => set({ spend: v })} />
        <MoneyField label="Receita" value={r.revenue} onChange={(v) => set({ revenue: v })} />
        <MoneyField label="Encomendas" value={r.orders} onChange={(v) => set({ orders: v })} integer />
        <div className="flex flex-col justify-end gap-1 rounded-lg bg-muted/40 px-3 py-2 text-sm">
          <span className="text-muted-foreground">ROAS · BER</span>
          <span className="font-medium tabular-nums">{n.roas === null ? "—" : fmtX(n.roas)} · {fmtBer(n.ber)}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <span>CPA: <b className="tabular-nums">{n.cpa === null ? "—" : fmtMoney(n.cpa)}</b></span>
        <span>Lucro do teste: <b className={cn("tabular-nums", n.profit !== null && (n.profit >= 0 ? "text-emerald-400" : "text-red-400"))}>{n.profit === null ? "— (falta o custo)" : fmtMoney(n.profit)}</b></span>
        {hint && <span className="text-muted-foreground">Sugestão pelos números: <Pill tone={hint.tone}>{hint.label}</Pill></span>}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Decisão</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => set({ decision: null })} className={cn("rounded-lg border px-3 py-1.5 text-sm", r.decision === null ? "border-primary bg-primary/10" : "border-border hover:bg-muted")}>Ainda em teste</button>
          {DECISIONS.map((d) => (
            <button key={d.key} type="button" onClick={() => set({ decision: d.key })} className={cn("rounded-lg border px-3 py-1.5 text-sm", r.decision === d.key ? "border-primary bg-primary/10" : "border-border hover:bg-muted")}>
              {d.label}
            </button>
          ))}
        </div>
      </div>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">Notas do teste</span>
        <textarea rows={3} value={r.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Ângulos, criativos, públicos, o que funcionou…" className={inputCls} />
      </label>
      <div className="flex gap-2">
        <button className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Guardar resultado</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- Resultados de Research

export function ResearchResults() {
  return useMounted() ? <ResultsInner /> : <Loading />;
}

function ResultsInner() {
  const [items, setItems] = useStore<ResearchItem[]>(RESEARCH_KEY, noResearch);
  const { stores, nameOf } = useStoreNames();
  const [store, setStore] = useState("all");
  const [decision, setDecision] = useState<"all" | "testing" | Exclude<Decision, null>>("all");
  const [editing, setEditing] = useState<ResearchItem | null>(null);

  const tested = useMemo(() => items.filter((i) => i.result).sort((a, b) => (b.result!.to ?? b.result!.from ?? "").localeCompare(a.result!.to ?? a.result!.from ?? "")), [items]);
  const inStore = tested.filter((i) => store === "all" || (store === "none" ? !i.storeId : i.storeId === store));
  const list = inStore.filter((i) => decision === "all" || (decision === "testing" ? i.result!.decision === null : i.result!.decision === decision));

  const nums = inStore.map((i) => testNumbers(i)!);
  const spend = nums.reduce((s, n) => s + n.spend, 0);
  const revenue = nums.reduce((s, n) => s + n.revenue, 0);
  const profit = nums.reduce((s, n) => s + (n.profit ?? 0), 0);
  const decided = inStore.filter((i) => i.result!.decision !== null);
  const wins = decided.filter((i) => i.result!.decision !== "loser").length;
  const countOf = (d: Exclude<Decision, null>) => inStore.filter((i) => i.result!.decision === d).length;

  const tiles = [
    { label: "Produtos testados", value: fmtInt(inStore.length) },
    { label: "Taxa de sucesso", value: decided.length ? fmtPct((wins / decided.length) * 100) : "—", sub: `${wins} de ${decided.length} decididos` },
    { label: "Gasto em testes", value: fmtMoney(spend) },
    { label: "Receita dos testes", value: fmtMoney(revenue), sub: spend ? `ROAS ${fmtX(revenue / spend)}` : undefined },
    { label: "Lucro dos testes", value: fmtMoney(profit), tone: profit >= 0 ? "text-emerald-400" : "text-red-400" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Resultados de Research</h1>
          <p className="text-muted-foreground">O que deu cada produto testado: gasto, vendas, ROAS e decisão.</p>
        </div>
        <select value={store} onChange={(e) => setStore(e.target.value)} className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
          <option value="all">Todas as lojas</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value="none">Sem loja</option>
        </select>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-xl border border-border bg-card p-4">
            <div className="text-sm text-muted-foreground">{t.label}</div>
            <div className={cn("text-2xl font-semibold tabular-nums", t.tone)}>{t.value}</div>
            {t.sub && <div className="text-xs text-muted-foreground">{t.sub}</div>}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap rounded-lg border border-border bg-card p-0.5 text-sm">
        {([
          ["all", `Todos (${inStore.length})`],
          ["winner", `Vencedores (${countOf("winner")})`],
          ["scale", `A escalar (${countOf("scale")})`],
          ["loser", `Perdedores (${countOf("loser")})`],
          ["testing", `Em teste (${inStore.length - decided.length})`],
        ] as const).map(([k, label]) => (
          <button key={k} onClick={() => setDecision(k)} className={cn("rounded-md px-3 py-1.5", decision === k ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>
            {label}
          </button>
        ))}
      </div>

      {editing && (
        <ResultForm
          item={editing}
          onCancel={() => setEditing(null)}
          onSave={(result, status) => {
            setItems((prev) => prev.map((p) => (p.id === editing.id ? { ...p, result, status } : p)));
            setEditing(null);
          }}
        />
      )}

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[1000px] text-sm">
          <thead className="text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-4 py-2.5 text-left font-medium">Produto</th>
              <th className="px-3 py-2.5 text-left font-medium">Loja</th>
              <th className="px-3 py-2.5 text-left font-medium">Período</th>
              <th className="px-3 py-2.5 text-right font-medium">Gasto</th>
              <th className="px-3 py-2.5 text-right font-medium">Receita</th>
              <th className="px-3 py-2.5 text-right font-medium">Encom.</th>
              <th className="px-3 py-2.5 text-right font-medium">ROAS</th>
              <th className="px-3 py-2.5 text-right font-medium">BER</th>
              <th className="px-3 py-2.5 text-right font-medium">CPA</th>
              <th className="px-3 py-2.5 text-right font-medium">Lucro</th>
              <th className="px-3 py-2.5 text-left font-medium">Decisão</th>
              <th className="px-3 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr>
                <td colSpan={12} className="px-4 py-12 text-center text-muted-foreground">
                  {tested.length ? "Nenhum teste com estes filtros." : <>Ainda não há resultados. Regista o resultado de um teste na <Link href="/research" className="text-primary hover:underline">Research</Link>.</>}
                </td>
              </tr>
            )}
            {list.map((i) => {
              const n = testNumbers(i)!;
              const d = decisionOf(i.result!.decision);
              const above = n.roas !== null && n.ber !== null && n.roas >= n.ber;
              return (
                <tr key={i.id} className="border-b border-border align-middle last:border-0">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Thumb src={i.image} />
                      <div className="min-w-0">
                        <p className="line-clamp-1 font-medium">{i.name}</p>
                        {i.result!.notes && <p className="line-clamp-1 text-xs text-muted-foreground">{i.result!.notes}</p>}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-muted-foreground">{nameOf(i.storeId) || "—"}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">
                    {i.result!.from ? `${fmtDay(i.result!.from)}${i.result!.to ? ` – ${fmtDay(i.result!.to)}` : ""}` : "—"}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{fmtMoney(n.spend)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{fmtMoney(n.revenue)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{fmtInt(n.orders)}</td>
                  <td className={cn("px-3 py-3 text-right font-medium tabular-nums", n.roas !== null && n.ber !== null && (above ? "text-emerald-400" : "text-red-400"))}>{n.roas === null ? "—" : fmtX(n.roas)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{fmtBer(n.ber)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{n.cpa === null ? "—" : fmtMoney(n.cpa)}</td>
                  <td className={cn("px-3 py-3 text-right font-medium tabular-nums", n.profit !== null && (n.profit >= 0 ? "text-emerald-400" : "text-red-400"))}>{n.profit === null ? "—" : fmtMoney(n.profit)}</td>
                  <td className="px-3 py-3">{d ? <Pill tone={d.tone}>{d.label}</Pill> : <Pill tone={statusOf("testing").tone}>Em teste</Pill>}</td>
                  <td className="px-3 py-3 text-right">
                    <button aria-label="Editar resultado" onClick={() => setEditing(i)} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil className="size-4" /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
