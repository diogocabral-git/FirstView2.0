"use client";

import { useState } from "react";
import { ExternalLink, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { readStoreFor, useStore, type Store } from "@/lib/store";
import { MONTHS_SHORT, todayInLisbon } from "@/lib/dates";
import { fmtCur } from "@/components/cases/case-tracker";
import { useStores } from "@/components/cases/store-overview";
import { LEARNING_KEY, type Learning } from "@/components/learning/learning-sheet";

// Registos da Learning sheet: coleções que funcionaram (nas minhas lojas ou nos competitors),
// com mercado, nicho, altura do ano e link para abrir a coleção.

export const NOTES_KEY = "fv.v2.learning.notes";

type Result = "top" | "good" | "bad" | "";
export type LearningNote = {
  id: string;
  collection: string;
  url: string;
  storeType: "mine" | "competitor";
  storeId: string;
  competitor: string;
  market: string;
  niche: string;
  months: number[]; // 1 a 12
  event: string;
  year: string;
  result: Result;
  notes: string;
  createdAt: string;
};
type Competitor = { id: string; name: string; url: string; niche: string; country: string; archived?: boolean };

const noNotes = (): LearningNote[] => [];
const noCompetitors = (): Competitor[] => [];
const uid = () => Math.random().toString(36).slice(2, 10);
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
const inputCls = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";
const RESULTS: { key: Result; label: string; cls: string }[] = [
  { key: "top", label: "Muito bem", cls: "bg-emerald-500/15 text-emerald-400" },
  { key: "good", label: "Bem", cls: "bg-sky-500/15 text-sky-400" },
  { key: "bad", label: "Mal", cls: "bg-red-500/15 text-red-400" },
];
const EVENTS = ["Black Friday", "Cyber Monday", "Natal", "Ano Novo", "Dia dos Namorados", "Dia da Mãe", "Dia do Pai", "Páscoa", "Verão", "Regresso às aulas", "Halloween", "Inverno"];
const monthsText = (ms: number[]) => (ms.length === 12 ? "Todo o ano" : [...ms].sort((a, b) => a - b).map((m) => MONTHS_SHORT[m - 1]).join(", "));
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : u ? `https://${u}` : "");

/** Vendas gravadas na plataforma (Performance das lojas) para a coleção, nos meses do registo. */
function platformSales(n: LearningNote) {
  if (n.storeType !== "mine" || !n.storeId) return null;
  const data = readStoreFor<Learning>(LEARNING_KEY, n.storeId, () => ({ entries: [], imported: {} }));
  const hits = (data.entries ?? []).filter((e) =>
    norm(e.collection) === norm(n.collection)
    && (!n.months.length || n.months.includes(Number(e.month.slice(5, 7))))
    && (!n.year || e.month.startsWith(n.year))
    && (!n.market || norm(e.market).includes(norm(n.market)) || norm(n.market).includes(norm(e.market))));
  if (!hits.length) return null;
  return { sales: hits.reduce((a, e) => a + e.sales, 0), currency: hits[0].currency, months: new Set(hits.map((e) => e.month)).size };
}

export function LearningNotes() {
  const [notes, setNotes] = useStore<LearningNote[]>(NOTES_KEY, noNotes);
  const [competitors] = useStore<Competitor[]>("fv.v2.competitors", noCompetitors);
  const { stores } = useStores();
  const [editing, setEditing] = useState<LearningNote | "new" | null>(null);
  const [q, setQ] = useState("");
  const [market, setMarket] = useState("");
  const [niche, setNiche] = useState("");
  const [month, setMonth] = useState(0);
  const [who, setWho] = useState<"" | "mine" | "competitor">("");

  const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const markets = uniq([...notes.map((n) => n.market), ...competitors.map((c) => c.country)]);
  const niches = uniq([...notes.map((n) => n.niche), ...competitors.map((c) => c.niche)]);
  const storeLabel = (n: LearningNote) => (n.storeType === "mine" ? stores.find((s) => s.id === n.storeId)?.name ?? "Minha loja" : n.competitor || "Competitor");

  const visible = notes
    .filter((n) => !market || n.market === market)
    .filter((n) => !niche || n.niche === niche)
    .filter((n) => !month || n.months.includes(month))
    .filter((n) => !who || n.storeType === who)
    .filter((n) => !q || `${n.collection} ${n.notes} ${n.event} ${storeLabel(n)}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => ["top", "good", "", "bad"].indexOf(a.result) - ["top", "good", "", "bad"].indexOf(b.result) || b.createdAt.localeCompare(a.createdAt));

  const save = (n: LearningNote) => {
    setNotes((prev) => (prev.some((x) => x.id === n.id) ? prev.map((x) => (x.id === n.id ? n : x)) : [...prev, n]));
    setEditing(null);
  };

  const sel = "rounded-lg border border-border bg-card px-3 py-1.5 text-sm";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select value={market} onChange={(e) => setMarket(e.target.value)} className={sel}><option value="">Todos os mercados</option>{markets.map((m) => <option key={m}>{m}</option>)}</select>
          <select value={niche} onChange={(e) => setNiche(e.target.value)} className={sel}><option value="">Todos os nichos</option>{niches.map((m) => <option key={m}>{m}</option>)}</select>
          <select value={who} onChange={(e) => setWho(e.target.value as typeof who)} className={sel}><option value="">Todas as lojas</option><option value="mine">As minhas lojas</option><option value="competitor">Competitors</option></select>
          <label className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-sm">
            <Search className="size-4 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar" className="w-36 bg-transparent outline-none" />
          </label>
        </div>
        <button onClick={() => setEditing("new")} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"><Plus className="size-4" /> Nova coleção</button>
      </div>

      {/* Altura do ano: quantas coleções há em cada mês; clicar filtra. */}
      <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-12">
        {MONTHS_SHORT.map((m, i) => {
          const count = notes.filter((n) => n.months.includes(i + 1) && (!market || n.market === market) && (!niche || n.niche === niche) && (!who || n.storeType === who)).length;
          const on = month === i + 1;
          return (
            <button key={m} onClick={() => setMonth(on ? 0 : i + 1)} className={cn("rounded-lg border px-2 py-2 text-center text-sm", on ? "border-primary bg-primary/15 text-primary" : "border-border bg-card hover:border-primary/60")}>
              <div className="font-medium capitalize">{m}</div>
              <div className="text-xs text-muted-foreground">{count}</div>
            </button>
          );
        })}
      </div>

      {editing && (
        <NoteForm
          initial={editing === "new" ? null : editing}
          stores={stores}
          competitors={competitors.filter((c) => !c.archived)}
          markets={markets}
          niches={niches}
          defaultMonth={month}
          onSave={save}
          onCancel={() => setEditing(null)}
        />
      )}

      <section className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[960px] text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b border-border">
              {["Coleção", "Loja", "Mercado", "Nicho", "Altura do ano", "Resultado", "Performance na plataforma", "Notas", ""].map((h, i) => <th key={i} className="whitespace-nowrap px-4 py-2.5 font-medium">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {!visible.length && (
              <tr><td colSpan={9} className="px-4 py-12 text-center text-muted-foreground">{notes.length ? "Nada com estes filtros." : "Ainda sem coleções. Carrega em Nova coleção para registar a primeira."}</td></tr>
            )}
            {visible.map((n) => {
              const perf = platformSales(n);
              const res = RESULTS.find((r) => r.key === n.result);
              return (
                <tr key={n.id} className="group border-b border-border align-top last:border-0 hover:bg-muted/40">
                  <td className="px-4 py-2.5 font-medium">
                    {n.url ? (
                      <a href={safeUrl(n.url)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">{n.collection}<ExternalLink className="size-3.5" /></a>
                    ) : n.collection}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5">
                    <span className={cn("rounded px-1.5 py-0.5 text-xs", n.storeType === "mine" ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground")}>{n.storeType === "mine" ? "Minha" : "Competitor"}</span> {storeLabel(n)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5">{n.market || "—"}</td>
                  <td className="whitespace-nowrap px-4 py-2.5">{n.niche || "—"}</td>
                  <td className="px-4 py-2.5">{[monthsText(n.months), n.event, n.year].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="px-4 py-2.5">{res ? <span className={cn("whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium", res.cls)}>{res.label}</span> : "—"}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">
                    {perf ? <>{fmtCur(perf.sales, perf.currency)} <span className="text-xs text-muted-foreground">· {perf.months} {perf.months === 1 ? "mês" : "meses"}</span></> : <span className="text-muted-foreground/50">{n.storeType === "mine" ? "sem dados gravados" : "—"}</span>}
                  </td>
                  <td className="max-w-xs px-4 py-2.5 text-muted-foreground">{n.notes || "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <span className="invisible inline-flex gap-1 group-hover:visible">
                      <button aria-label="Editar" onClick={() => setEditing(n)} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil className="size-4" /></button>
                      <button aria-label="Apagar" onClick={() => setNotes((prev) => prev.filter((x) => x.id !== n.id))} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-red-400"><Trash2 className="size-4" /></button>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <p className="text-xs text-muted-foreground">A performance na plataforma aparece nas coleções das tuas lojas, a partir dos meses gravados em Performance das lojas (mesmo nome de coleção, nos meses escolhidos).</p>
    </div>
  );
}

function NoteForm({ initial, stores, competitors, markets, niches, defaultMonth, onSave, onCancel }: {
  initial: LearningNote | null; stores: Store[]; competitors: Competitor[]; markets: string[]; niches: string[]; defaultMonth: number;
  onSave: (n: LearningNote) => void; onCancel: () => void;
}) {
  const [n, setN] = useState<LearningNote>(initial ?? {
    id: uid(), collection: "", url: "", storeType: "mine", storeId: stores[0]?.id ?? "main", competitor: "", market: "", niche: "",
    months: defaultMonth ? [defaultMonth] : [], event: "", year: "", result: "", notes: "", createdAt: todayInLisbon(),
  });
  const set = <K extends keyof LearningNote>(k: K, v: LearningNote[K]) => setN((x) => ({ ...x, [k]: v }));
  const storeValue = n.storeType === "mine" ? `mine:${n.storeId}` : `comp:${n.competitor}`;
  const pickStore = (v: string) => {
    if (v.startsWith("mine:")) setN((x) => ({ ...x, storeType: "mine", storeId: v.slice(5) }));
    else {
      const name = v.slice(5);
      const c = competitors.find((x) => x.name === name);
      // Ao escolher um competitor, sugere o mercado e o nicho dele.
      setN((x) => ({ ...x, storeType: "competitor", competitor: name, market: x.market || c?.country || "", niche: x.niche || c?.niche || "" }));
    }
  };
  const chip = (on: boolean) => cn("rounded-lg border px-2.5 py-1 text-sm capitalize", on ? "border-primary bg-primary/15 text-primary" : "border-border text-muted-foreground hover:border-primary/60 hover:text-foreground");

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (n.collection.trim()) onSave({ ...n, collection: n.collection.trim(), url: n.url.trim(), market: n.market.trim(), niche: n.niche.trim(), competitor: n.competitor.trim() }); }}
      className="space-y-4 rounded-xl border border-border bg-card p-5"
    >
      <h3 className="font-semibold">{initial ? "Editar coleção" : "Nova coleção"}</h3>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Coleção *</span>
          <input autoFocus value={n.collection} onChange={(e) => set("collection", e.target.value)} placeholder="Ex.: Advent Calendar" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Link da coleção</span>
          <input value={n.url} onChange={(e) => set("url", e.target.value)} placeholder="https://loja.com/collections/…" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Loja</span>
          <select value={competitors.some((c) => c.name === n.competitor) || n.storeType === "mine" ? storeValue : "comp:"} onChange={(e) => pickStore(e.target.value)} className={inputCls}>
            <optgroup label="As minhas lojas">{stores.map((s) => <option key={s.id} value={`mine:${s.id}`}>{s.name}</option>)}</optgroup>
            <optgroup label="Competitors">
              {competitors.map((c) => <option key={c.id} value={`comp:${c.name}`}>{c.name}</option>)}
              <option value="comp:">Outro competitor…</option>
            </optgroup>
          </select>
        </label>
        {n.storeType === "competitor" && !competitors.some((c) => c.name === n.competitor) ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Nome do competitor</span>
            <input value={n.competitor} onChange={(e) => set("competitor", e.target.value)} placeholder="Nome da loja" className={inputCls} />
          </label>
        ) : <div className="hidden lg:block" />}
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Mercado</span>
          <input list="ln-markets" value={n.market} onChange={(e) => set("market", e.target.value)} placeholder="Ex.: United Kingdom" className={inputCls} />
          <datalist id="ln-markets">{markets.map((m) => <option key={m} value={m} />)}</datalist>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Nicho</span>
          <input list="ln-niches" value={n.niche} onChange={(e) => set("niche", e.target.value)} placeholder="Ex.: Moda feminina" className={inputCls} />
          <datalist id="ln-niches">{niches.map((m) => <option key={m} value={m} />)}</datalist>
        </label>
        <div className="space-y-2 text-sm sm:col-span-2 lg:col-span-4">
          <span className="text-muted-foreground">Altura do ano</span>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => set("months", n.months.length === 12 ? [] : Array.from({ length: 12 }, (_, i) => i + 1))} className={chip(n.months.length === 12)}>Todo o ano</button>
            {MONTHS_SHORT.map((m, i) => {
              const on = n.months.includes(i + 1);
              return <button key={m} type="button" onClick={() => set("months", on ? n.months.filter((x) => x !== i + 1) : [...n.months, i + 1])} className={chip(on)}>{m}</button>;
            })}
          </div>
        </div>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Evento / época</span>
          <input list="ln-events" value={n.event} onChange={(e) => set("event", e.target.value)} placeholder="Ex.: Black Friday" className={inputCls} />
          <datalist id="ln-events">{EVENTS.map((m) => <option key={m} value={m} />)}</datalist>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Ano</span>
          <input value={n.year} onChange={(e) => set("year", e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="Ex.: 2026" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Resultado</span>
          <div className="flex gap-1.5">
            {RESULTS.map((r) => (
              <button key={r.key} type="button" onClick={() => set("result", n.result === r.key ? "" : r.key)} className={cn("rounded-lg border px-3 py-2 text-sm", n.result === r.key ? cn("border-transparent", r.cls) : "border-border text-muted-foreground hover:border-primary/60")}>{r.label}</button>
            ))}
          </div>
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2 lg:col-span-4">
          <span className="text-muted-foreground">Notas</span>
          <textarea rows={2} value={n.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Porque funcionou? Preços, criativos, ofertas…" className={inputCls} />
        </label>
      </div>
      <div className="flex gap-2">
        <button disabled={!n.collection.trim()} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Guardar</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </form>
  );
}
