"use client";

import { useMemo, useState } from "react";
import { Download, Plus, RefreshCw, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { activeStoreId, readStoreFor, useActiveStoreName, useMounted, useStore } from "@/lib/store";
import { MONTHS_LONG, MONTHS_SHORT, todayInLisbon } from "@/lib/dates";
import { FEED_KEY, type FeedProduct } from "@/lib/product-feed";
import { fmtCur } from "@/components/cases/case-tracker";
import { COLLECTIONS_KEY, SITE_KEY, groupProducts, noSite, type Collection, type SiteSync } from "@/components/product-feed/collections";
import type { ProductCountrySale } from "@/lib/shopify-sync";
import { LearningNotes } from "@/components/learning/learning-notes";

// Learning sheet: as coleções que mais venderam em cada mercado (país) e em cada mês do ano.
// Os meses importados da Shopify ficam gravados; também se podem juntar notas e entradas à mão.

export type LearningEntry = {
  id: string;
  month: string; // YYYY-MM
  market: string;
  collection: string;
  sales: number;
  orders: number;
  units: number;
  currency: string;
  source: "shopify" | "manual";
  notes: string;
};
export type Learning = { entries: LearningEntry[]; imported: Record<string, string> };

export const LEARNING_KEY = "fv.v2.learning";
const KEY = LEARNING_KEY;
const empty = (): Learning => ({ entries: [], imported: {} });
const TOP = 10;
const uid = () => Math.random().toString(36).slice(2, 10);
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
const monthLabel = (ym: string) => `${MONTHS_SHORT[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const inputCls = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

/** Coleções de cada produto (pelo nome), como no Product Feed. */
export function collectionsFinder(storeId: string) {
  const products = readStoreFor<FeedProduct[]>(FEED_KEY, storeId, () => []);
  const site = readStoreFor<SiteSync>(SITE_KEY, storeId, noSite);
  const own = readStoreFor<Collection[]>(COLLECTIONS_KEY, storeId, () => []);
  const keysByTitle = new Map<string, string[]>();
  const add = (k: string, t: string) => keysByTitle.set(norm(t), [...(keysByTitle.get(norm(t)) ?? []), k]);
  for (const i of groupProducts(products)) add(i.key, i.title);
  for (const p of site.data?.products ?? []) add(p.handle, p.title);
  const byKey = new Map<string, Set<string>>();
  const names = new Set<string>();
  for (const c of [...(site.data?.collections ?? []).map((c) => ({ name: c.title, productIds: c.products })), ...own]) {
    names.add(c.name);
    for (const k of c.productIds) byKey.set(k, (byKey.get(k) ?? new Set()).add(c.name));
  }
  const of = (title: string) => {
    const out = new Set<string>();
    for (const k of keysByTitle.get(norm(title)) ?? []) for (const c of byKey.get(k) ?? []) out.add(c);
    return [...out];
  };
  // Links para abrir o produto e as coleções no site da loja.
  const origin = (() => {
    try { return site.url ? new URL(site.url.startsWith("http") ? site.url : `https://${site.url}`).origin : ""; } catch { return ""; }
  })();
  const siteHandles = new Map((site.data?.products ?? []).map((p) => [norm(p.title), p.handle]));
  const collectionUrl = new Map((site.data?.collections ?? []).map((c) => [c.title, `${origin}/collections/${encodeURIComponent(c.handle)}`]));
  const productUrl = (title: string) => {
    const h = siteHandles.get(norm(title));
    return origin && h ? `${origin}/products/${encodeURIComponent(h)}` : null;
  };
  const collectionLink = (name: string) => (origin ? collectionUrl.get(name) ?? null : null);
  // Foto do produto: a do site; senão a do Product Feed.
  const images = new Map<string, string>();
  for (const i of groupProducts(products)) if (i.image && !images.has(norm(i.title))) images.set(norm(i.title), i.image);
  for (const p of site.data?.products ?? []) if (p.image) images.set(norm(p.title), p.image);
  const imageOf = (title: string) => images.get(norm(title)) ?? null;
  return { of, names: [...names].sort((a, b) => a.localeCompare(b)), productUrl, collectionLink, imageOf };
}

/** Junta as vendas por produto em vendas por coleção, por país; fica com as TOP coleções de cada país. */
export function toEntries(month: string, sales: ProductCountrySale[], currency: string, of: (title: string) => string[]): LearningEntry[] {
  const byMarket = new Map<string, Map<string, { sales: number; orders: number; units: number }>>();
  for (const s of sales) {
    const cols = of(s.title);
    const m = byMarket.get(s.country) ?? new Map();
    for (const c of cols.length ? cols : ["Sem coleção"]) {
      const g = m.get(c) ?? { sales: 0, orders: 0, units: 0 };
      g.sales += s.sales;
      g.orders += s.orders;
      g.units += s.units;
      m.set(c, g);
    }
    byMarket.set(s.country, m);
  }
  const out: LearningEntry[] = [];
  for (const [market, cols] of byMarket) {
    [...cols.entries()]
      .filter(([c]) => c !== "Sem coleção")
      .sort((a, b) => b[1].sales - a[1].sales)
      .slice(0, TOP)
      .forEach(([collection, g]) => out.push({ id: uid(), month, market, collection, sales: Math.round(g.sales * 100) / 100, orders: g.orders, units: g.units, currency, source: "shopify", notes: "" }));
  }
  return out;
}

export function LearningSheet() {
  const mounted = useMounted();
  const [tab, setTab] = useState<"notes" | "stores">("notes");
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Learning sheet</h1>
          <p className="text-muted-foreground">As coleções que funcionaram em cada mercado, nicho e altura do ano, nas tuas lojas e nos competitors.</p>
        </div>
        <div className="flex rounded-lg border border-border bg-card p-0.5 text-sm">
          {([["notes", "Coleções"], ["stores", "Performance das lojas"]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={cn("rounded-md px-3 py-1.5 font-medium", tab === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{l}</button>
          ))}
        </div>
      </div>
      {tab === "notes" ? <LearningNotes /> : <Inner key={activeStoreId()} />}
    </div>
  );
}

function Inner() {
  const [today] = useState(todayInLisbon);
  const storeId = activeStoreId();
  const storeName = useActiveStoreName();
  const [data, setData] = useStore<Learning>(KEY, empty);
  const entries = useMemo(() => data.entries ?? [], [data.entries]);
  const finder = useMemo(() => collectionsFinder(storeId), [storeId]);
  const lastMonth = (() => {
    const y = Number(today.slice(0, 4));
    const m = Number(today.slice(5, 7)) - 1;
    return m === 0 ? `${y - 1}-12` : `${y}-${String(m).padStart(2, "0")}`;
  })();
  const [importMonth, setImportMonth] = useState(lastMonth);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [market, setMarket] = useState("");
  const [year, setYear] = useState("");
  const [adding, setAdding] = useState(false);

  const markets = useMemo(() => {
    const totals = new Map<string, number>();
    for (const e of entries) totals.set(e.market, (totals.get(e.market) ?? 0) + e.sales);
    return [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m);
  }, [entries]);
  const years = [...new Set(entries.map((e) => e.month.slice(0, 4)))].sort().reverse();
  const visible = entries.filter((e) => (!market || e.market === market) && (!year || e.month.startsWith(year)));
  const cur = entries[0]?.currency ?? "GBP";
  const money = (n: number) => fmtCur(n, cur);

  async function importMonths(months: string[]) {
    setError(null);
    let next = data;
    for (const month of months) {
      setBusy(monthLabel(month));
      const res = await fetch("/api/shopify/learning", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ store: storeId, month }) })
        .then((r) => r.json() as Promise<{ sales?: ProductCountrySale[]; currency?: string | null; linked?: boolean; error?: string }>)
        .catch(() => ({ error: "Não foi possível ligar ao servidor." }) as { error: string; sales?: undefined; currency?: undefined; linked?: undefined });
      if (res.error || res.linked === false) {
        setError(res.error ?? "Esta loja ainda não está ligada à Shopify. Liga-a na Profit Sheet.");
        break;
      }
      const fresh = toEntries(month, res.sales ?? [], res.currency ?? cur, finder.of);
      // Substitui só o que veio da Shopify nesse mês; as entradas manuais ficam.
      next = { entries: [...next.entries.filter((e) => !(e.month === month && e.source === "shopify")), ...fresh], imported: { ...next.imported, [month]: today } };
      setData(next);
    }
    setBusy(null);
  }

  const last12 = () => {
    const out: string[] = [];
    let y = Number(lastMonth.slice(0, 4));
    let m = Number(lastMonth.slice(5, 7));
    for (let i = 0; i < 12; i++) {
      out.push(`${y}-${String(m).padStart(2, "0")}`);
      m--;
      if (m === 0) { m = 12; y--; }
    }
    return out.reverse();
  };

  // Altura do ano: para cada mês (jan a dez) e mercado, as coleções que mais venderam (somando os anos escolhidos).
  const calendarMarkets = market ? [market] : markets.slice(0, 4);
  const cell = (monthIdx: number, mk: string) => {
    const mm = String(monthIdx + 1).padStart(2, "0");
    const totals = new Map<string, number>();
    for (const e of visible) if (e.market === mk && e.month.slice(5, 7) === mm) totals.set(e.collection, (totals.get(e.collection) ?? 0) + e.sales);
    return [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Performance · {storeName}</h2>
          <p className="text-sm text-muted-foreground">Vendas da Shopify por coleção, mercado e mês, desta loja (muda a loja no seletor em cima).</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="month" value={importMonth} max={today.slice(0, 7)} onChange={(e) => setImportMonth(e.target.value)} className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm" />
          <button disabled={!!busy || !importMonth} onClick={() => importMonths([importMonth])} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
            {busy ? <RefreshCw className="size-4 animate-spin" /> : <Download className="size-4" />} Gravar mês da Shopify
          </button>
          <button disabled={!!busy} onClick={() => importMonths(last12())} className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium hover:border-primary/60 disabled:opacity-50">Gravar últimos 12 meses</button>
          <button onClick={() => setAdding((v) => !v)} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium hover:border-primary/60"><Plus className="size-4" /> Entrada manual</button>
        </div>
      </div>

      {busy && <p className="text-sm text-muted-foreground">A ler as vendas de {busy} na Shopify…</p>}
      {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-400">{error}</p>}

      {adding && <ManualForm markets={markets} collections={finder.names} currency={cur} defaultMonth={lastMonth} onCancel={() => setAdding(false)} onSave={(e) => { setData({ ...data, entries: [...entries, e] }); setAdding(false); }} />}

      <div className="flex flex-wrap items-center gap-2">
        <select value={market} onChange={(e) => setMarket(e.target.value)} className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm">
          <option value="">Todos os mercados</option>
          {markets.map((m) => <option key={m}>{m}</option>)}
        </select>
        <select value={year} onChange={(e) => setYear(e.target.value)} className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm">
          <option value="">Todos os anos</option>
          {years.map((y) => <option key={y}>{y}</option>)}
        </select>
        {Object.keys(data.imported ?? {}).length > 0 && (
          <span className="text-xs text-muted-foreground">Meses gravados: {Object.keys(data.imported).sort().map(monthLabel).join(", ")}</span>
        )}
      </div>

      {!entries.length ? (
        <div className="rounded-xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
          Ainda não há nada gravado. Carrega em <b>Gravar últimos 12 meses</b> para ler as vendas da Shopify por país e por coleção.
        </div>
      ) : (
        <>
          <section className="overflow-x-auto rounded-xl border border-border bg-card">
            <div className="border-b border-border px-5 py-3">
              <span className="font-medium">Altura do ano</span>
              <span className="ml-2 text-sm text-muted-foreground">top 3 coleções por mês e mercado{year ? ` em ${year}` : ", somando os anos"}</span>
            </div>
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-4 py-2.5 font-medium">Mês</th>
                  {calendarMarkets.map((m) => <th key={m} className="px-4 py-2.5 font-medium">{m}</th>)}
                </tr>
              </thead>
              <tbody>
                {MONTHS_LONG.map((name, i) => (
                  <tr key={name} className="border-b border-border align-top last:border-0">
                    <td className="whitespace-nowrap px-4 py-2.5 font-medium">{name}</td>
                    {calendarMarkets.map((mk) => {
                      const top = cell(i, mk);
                      return (
                        <td key={mk} className="px-4 py-2.5">
                          {top.length ? (
                            <ol className="space-y-0.5">
                              {top.map(([c, v], n) => (
                                <li key={c} className="flex justify-between gap-3">
                                  <span className={cn(n === 0 && "font-medium text-emerald-400")}>{n + 1}. {c}</span>
                                  <span className="tabular-nums text-muted-foreground">{money(v)}</span>
                                </li>
                              ))}
                            </ol>
                          ) : <span className="text-muted-foreground/50">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="border-b border-border px-5 py-3 font-medium">Registos ({visible.length})</div>
            <div className="max-h-[600px] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-card text-left text-muted-foreground">
                  <tr className="border-b border-border">
                    {["Mês", "Mercado", "#", "Coleção", "Vendas", "Encomendas", "Unidades", "Notas", ""].map((h, i) => (
                      <th key={i} className={cn("whitespace-nowrap px-4 py-2.5 font-medium", i >= 4 && i <= 6 && "text-right")}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const sorted = [...visible].sort((a, b) => b.month.localeCompare(a.month) || markets.indexOf(a.market) - markets.indexOf(b.market) || b.sales - a.sales);
                    let lastKey = "";
                    let rank = 0;
                    return sorted.map((e) => {
                      const k = `${e.month}|${e.market}`;
                      rank = k === lastKey ? rank + 1 : 1;
                      lastKey = k;
                      return (
                        <tr key={e.id} className="group border-b border-border last:border-0 hover:bg-muted/40">
                          <td className="whitespace-nowrap px-4 py-2">{monthLabel(e.month)}</td>
                          <td className="whitespace-nowrap px-4 py-2">{e.market}</td>
                          <td className="px-4 py-2 text-muted-foreground">{rank}</td>
                          <td className="px-4 py-2 font-medium">{e.collection}{e.source === "manual" && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">manual</span>}</td>
                          <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{fmtCur(e.sales, e.currency)}</td>
                          <td className="px-4 py-2 text-right tabular-nums">{e.orders || "—"}</td>
                          <td className="px-4 py-2 text-right tabular-nums">{e.units || "—"}</td>
                          <td className="px-4 py-2">
                            <input
                              defaultValue={e.notes}
                              placeholder="Porque funcionou?"
                              onBlur={(ev) => ev.target.value !== e.notes && setData({ ...data, entries: entries.map((x) => (x.id === e.id ? { ...x, notes: ev.target.value } : x)) })}
                              className="w-full min-w-40 rounded border border-transparent bg-transparent px-2 py-1 text-sm hover:border-border focus:border-primary focus:outline-none"
                            />
                          </td>
                          <td className="px-3 text-right">
                            <button aria-label="Apagar" onClick={() => setData({ ...data, entries: entries.filter((x) => x.id !== e.id) })} className="invisible rounded p-1 text-muted-foreground hover:bg-muted hover:text-red-400 group-hover:visible"><Trash2 className="size-4" /></button>
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          </section>
          <p className="text-xs text-muted-foreground">Vendas líquidas da Shopify por país de faturação. Um produto em várias coleções conta em cada uma delas. Gravar um mês outra vez substitui só os números da Shopify desse mês; as notas e as entradas manuais ficam.</p>
        </>
      )}
    </div>
  );
}

function ManualForm({ markets, collections, currency, defaultMonth, onSave, onCancel }: {
  markets: string[]; collections: string[]; currency: string; defaultMonth: string;
  onSave: (e: LearningEntry) => void; onCancel: () => void;
}) {
  const [e, setE] = useState<LearningEntry>({ id: uid(), month: defaultMonth, market: markets[0] ?? "", collection: "", sales: 0, orders: 0, units: 0, currency, source: "manual", notes: "" });
  const set = <K extends keyof LearningEntry>(k: K, v: LearningEntry[K]) => setE((x) => ({ ...x, [k]: v }));
  return (
    <form
      onSubmit={(ev) => { ev.preventDefault(); if (e.market.trim() && e.collection.trim()) onSave({ ...e, market: e.market.trim(), collection: e.collection.trim() }); }}
      className="grid gap-3 rounded-xl border border-border bg-card p-5 sm:grid-cols-2 lg:grid-cols-5"
    >
      <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Mês</span><input type="month" value={e.month} onChange={(x) => set("month", x.target.value)} className={inputCls} /></label>
      <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Mercado</span>
        <input list="learning-markets" value={e.market} onChange={(x) => set("market", x.target.value)} placeholder="United Kingdom" className={inputCls} />
        <datalist id="learning-markets">{markets.map((m) => <option key={m} value={m} />)}</datalist>
      </label>
      <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Coleção</span>
        <input list="learning-collections" value={e.collection} onChange={(x) => set("collection", x.target.value)} placeholder="Advent Calendar" className={inputCls} />
        <datalist id="learning-collections">{collections.map((c) => <option key={c} value={c} />)}</datalist>
      </label>
      <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Vendas ({currency})</span><input type="number" step="0.01" min="0" value={e.sales || ""} onChange={(x) => set("sales", Number(x.target.value) || 0)} className={inputCls} /></label>
      <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Notas</span><input value={e.notes} onChange={(x) => set("notes", x.target.value)} placeholder="Porque funcionou?" className={inputCls} /></label>
      <div className="flex gap-2 sm:col-span-2 lg:col-span-5">
        <button disabled={!e.market.trim() || !e.collection.trim()} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Guardar</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </form>
  );
}
