"use client";

import { useRef, useState } from "react";
import { FileSpreadsheet, Link2, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { activeStoreId, readStoreFor, useStore } from "@/lib/store";
import { parseCsv, type FeedProduct } from "@/lib/product-feed";
import {
  COGS_KEY, FIELDS, ORDER_ITEMS_KEY, SHEETS_KEY, applyCosts, evaluate, loadOrderItems, fetchSheetTabs, guessMapping, matcher, mergeTabs, readXlsxTabs, recheckSheet, splitHeader, syncSupplierRefunds,
  type Applied, type Tab, type CostSheet, type Item, type Mapping, type MultiRow, type OrderItems,
} from "@/lib/cost-sheets";
import { askConfirm } from "@/components/ui/dialog";

// Sheets de custos: cada loja pode juntar uma ou mais sheets (Google Sheets, CSV ou Excel).
// As colunas são reconhecidas pelo nome e cada linha é ligada a um produto (handle, SKU ou nome).
// Ao adicionar, o Custo do COG (e envio, taxas e outros, se existirem) fica preenchido nesses produtos.

export { SHEETS_KEY, type CostSheet } from "@/lib/cost-sheets";

const noSheets = (): CostSheet[] => [];
const uid = () => Math.random().toString(36).slice(2, 10);
const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** tab = -1: todas as abas juntas. */
type Draft = { name: string; url?: string; tabs: Tab[]; tab: number; used: number; header: string[]; rows: string[][]; mapping: Mapping };

function pick(tabs: Tab[], tab: number) {
  if (tab === -1) return mergeTabs(tabs);
  return { ...splitHeader(tabs[tab]?.data ?? []), used: 1 };
}

export function CostSheets({ items, products, onClose }: { items: Item[]; products: FeedProduct[]; onClose: () => void }) {
  const [sheets, setSheets] = useStore<CostSheet[]>(SHEETS_KEY, noSheets);
  const [openChanges, setOpenChanges] = useState<string | null>(null);
  const [openOrders, setOpenOrders] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const find = matcher(items, products);

  const startDraft = (name: string, tabs: Draft["tabs"], url?: string) => {
    const tab = tabs.length > 1 && mergeTabs(tabs).used > 1 ? -1 : 0;
    const { header, rows, used } = pick(tabs, tab);
    if (!header.length) throw new Error("A sheet está vazia.");
    setDraft({ name, url, tabs, tab, used, header, rows, mapping: guessMapping(header) });
    setDone(null);
  };

  async function addLink() {
    setError(null);
    setLoading("link");
    try {
      startDraft("Google Sheet", await fetchSheetTabs(link.trim()), link.trim());
      setLink("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível ler a sheet.");
    } finally {
      setLoading(null);
    }
  }

  async function addFile(file: File) {
    setError(null);
    setLoading("file");
    try {
      if (/\.xlsx$/i.test(file.name)) {
        startDraft(file.name, await readXlsxTabs(file));
      } else {
        startDraft(file.name, [{ name: file.name, data: parseCsv(await file.text()) }]);
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Não foi possível ler o ficheiro. Usa .xlsx ou .csv.");
    } finally {
      setLoading(null);
    }
  }

  const titles = new Map(items.map((i) => [i.key, i.title]));
  const fill = (applied: Applied[]) => applyCosts(activeStoreId(), applied, titles);
  // Custos já conhecidos: usados para separar linhas com vários produtos.
  const knownCogs = () => readStoreFor<Record<string, number>>(COGS_KEY, activeStoreId(), () => ({}));
  const cachedOrders = () => readStoreFor<OrderItems>(ORDER_ITEMS_KEY, activeStoreId(), () => ({}));

  async function save() {
    if (!draft) return;
    setLoading("save");
    const orderItems = await loadOrderItems(activeStoreId(), draft).finally(() => setLoading(null));
    const r = evaluate(draft, find, knownCogs(), orderItems);
    fill(r.applied);
    const sheet: CostSheet = syncSupplierRefunds(activeStoreId(), {
      id: uid(),
      name:
        draft.tabs.length < 2 ? draft.name
        : draft.tab === -1 ? `${draft.name} · ${draft.used} abas`
        : `${draft.name} · ${draft.tabs[draft.tab].name}`,
      url: draft.url,
      ...(draft.url && draft.tab !== -1 ? { allTabs: false, tabName: draft.tabs[draft.tab]?.name } : {}),
      mapping: draft.mapping,
      header: draft.header,
      rows: draft.rows,
      addedAt: new Date().toISOString(),
      checkedAt: new Date().toISOString(),
      matched: r.applied.length,
      total: r.applied.length + r.unmatched.length,
    });
    setSheets((prev) => [...prev, sheet]);
    setDone(`${r.applied.length} produto${r.applied.length === 1 ? "" : "s"} preenchido${r.applied.length === 1 ? "" : "s"} a partir de "${sheet.name}".`);
    setDraft(null);
  }

  async function refresh(s: CostSheet) {
    setError(null);
    setLoading(s.id);
    try {
      const next = await recheckSheet(activeStoreId(), s);
      setSheets((prev) => prev.map((p) => (p.id === s.id ? next : p)));
      const n = next.changes && next.changes !== s.changes ? next.changes.length : 0;
      setDone(n ? `${n} cotação${n === 1 ? "" : "ões"} nova${n === 1 ? "" : "s"} em "${s.name}".` : `Sem cotações novas em "${s.name}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível ler a sheet.");
    } finally {
      setLoading(null);
    }
  }

  const preview = draft ? evaluate(draft, find, knownCogs(), cachedOrders()) : null;
  const ordersOf = (s: CostSheet): MultiRow[] => evaluate(s, find, knownCogs(), cachedOrders()).multiRows;

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">Sheets de custos</h3>
          <p className="text-sm text-muted-foreground">Junta uma ou mais sheets com os custos dos produtos. O Custo do COG fica preenchido em cada produto que encontrar.</p>
        </div>
        <button aria-label="Fechar" onClick={onClose} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
      </div>

      {sheets.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {sheets.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
              {s.url ? <Link2 className="size-4 text-muted-foreground" /> : <FileSpreadsheet className="size-4 text-muted-foreground" />}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{s.name}</div>
                <div className="text-xs text-muted-foreground">
                  {s.matched} produto{s.matched === 1 ? "" : "s"} com cotação{s.total > s.matched ? ` · ${s.total - s.matched} sem produto na loja` : ""}
                  {" · "}lida a {new Date(s.checkedAt ?? s.addedAt).toLocaleDateString("pt-PT")}
                  {s.url && " · lida outra vez todos os dias às 00:10"}
                </div>
              </div>
              {!!s.changes?.length && (
                <button
                  onClick={() => {
                    setOpenChanges(openChanges === s.id ? null : s.id);
                    if (!s.changesSeen) setSheets((prev) => prev.map((p) => (p.id === s.id ? { ...p, changesSeen: true } : p)));
                  }}
                  className={cn("rounded-full px-2.5 py-1 text-xs font-medium", s.changesSeen ? "bg-muted text-muted-foreground" : "bg-amber-500/15 text-amber-400")}
                >
                  {s.changes.length} cotaç{s.changes.length === 1 ? "ão" : "ões"} nova{s.changes.length === 1 ? "" : "s"}
                </button>
              )}
              <button onClick={() => setOpenOrders(openOrders === s.id ? null : s.id)} className="rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-muted">
                Encomendas com vários produtos
              </button>
              <button onClick={() => refresh(s)} disabled={loading === s.id} className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-muted disabled:opacity-50">
                <RefreshCw className={cn("size-3.5", loading === s.id && "animate-spin")} /> {s.url ? "Ler outra vez" : "Aplicar outra vez"}
              </button>
              <button
                aria-label="Remover sheet"
                onClick={async () => {
                  if (await askConfirm({ title: "Remover esta sheet?", body: `"${s.name}" sai da lista. Os custos que já preencheu ficam nos produtos.`, confirmLabel: "Remover", tone: "danger" }))
                    setSheets((prev) => prev.filter((p) => p.id !== s.id));
                }}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-red-400"
              >
                <Trash2 className="size-4" />
              </button>
              {openOrders === s.id && <OrdersTable rows={ordersOf(s)} />}
              {openChanges === s.id && s.changes && (
                <div className="w-full rounded-md border border-border">
                  <table className="w-full text-xs">
                    <thead className="text-muted-foreground"><tr><th className="px-2 py-1.5 text-left font-medium">Produto</th><th className="px-2 py-1.5 text-right font-medium">Antes</th><th className="px-2 py-1.5 text-right font-medium">Agora</th></tr></thead>
                    <tbody>
                      {s.changes.map((c) => (
                        <tr key={c.key} className="border-t border-border">
                          <td className="px-2 py-1.5">{c.title}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">{fmt(c.from)}</td>
                          <td className={cn("px-2 py-1.5 text-right font-medium tabular-nums", c.from !== null && (c.to > c.from ? "text-red-400" : "text-emerald-400"))}>{fmt(c.to)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {!draft && (
        <div className="grid gap-3 md:grid-cols-[1fr_auto]">
          <div className="flex gap-2">
            <input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && link.trim() && addLink()}
              placeholder="Link da Google Sheet (partilhada com qualquer pessoa com o link)"
              className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            />
            <button onClick={addLink} disabled={!link.trim() || loading === "link"} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
              <Link2 className="size-4" /> {loading === "link" ? "A ler…" : "Adicionar"}
            </button>
          </div>
          <button onClick={() => fileRef.current?.click()} disabled={loading === "file"} className="flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50">
            <Upload className="size-4" /> {loading === "file" ? "A ler…" : "Carregar Excel ou CSV"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void addFile(f);
            }}
          />
        </div>
      )}

      {error && <p className="text-sm text-red-400">{error}</p>}
      {done && <p className="text-sm text-emerald-400">{done}</p>}

      {draft && preview && (
        <div className="space-y-4 rounded-lg border border-primary/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium">{draft.name}</div>
            {draft.tabs.length > 1 && (
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                Aba
                <select
                  value={draft.tab}
                  onChange={(e) => {
                    const tab = Number(e.target.value);
                    const { header, rows, used } = pick(draft.tabs, tab);
                    setDraft({ ...draft, tab, used, header, rows, mapping: guessMapping(header) });
                  }}
                  className="rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
                >
                  <option value={-1}>Todas as abas ({mergeTabs(draft.tabs).used} com as mesmas colunas)</option>
                  {draft.tabs.map((t, i) => <option key={t.name + i} value={i}>{t.name}</option>)}
                </select>
              </label>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {FIELDS.map((f) => (
              <label key={f.key} className="text-sm">
                <span className="font-medium">{f.label}</span> <span className="text-xs text-muted-foreground">{f.hint}</span>
                <select
                  value={draft.mapping[f.key] ?? ""}
                  onChange={(e) => setDraft({ ...draft, mapping: { ...draft.mapping, [f.key]: e.target.value === "" ? null : Number(e.target.value) } })}
                  className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                >
                  <option value="">—</option>
                  {draft.header.map((h, i) => <option key={i} value={i}>{h || `Coluna ${i + 1}`}</option>)}
                </select>
              </label>
            ))}
          </div>

          <div className="text-sm">
            <span className="font-medium text-emerald-400">{preview.applied.length} produtos encontrados</span>
            <span className="text-muted-foreground"> em {preview.lines} linhas{draft.mapping.qty !== null ? " · custo dividido pela quantidade" : ""}{draft.mapping.date !== null ? " · vale a cotação mais recente" : ""}</span>
            {preview.unmatched.length > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                Sem produto na loja: {preview.unmatched.slice(0, 8).join(", ")}{preview.unmatched.length > 8 ? ` e mais ${preview.unmatched.length - 8}` : ""}.
              </p>
            )}
          </div>

          {preview.applied.length > 0 && (
            <div className="max-h-56 overflow-auto rounded-md border border-border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-card text-muted-foreground">
                  <tr><th className="px-2 py-1.5 text-left font-medium">Produto</th><th className="px-2 py-1.5 text-right font-medium">Custo / un.</th><th className="px-2 py-1.5 text-right font-medium">Envio</th><th className="px-2 py-1.5 text-right font-medium">Outros</th></tr>
                </thead>
                <tbody>
                  {preview.applied.slice(0, 50).map((a, i) => (
                    <tr key={a.key + i} className="border-t border-border">
                      <td className="px-2 py-1.5">{items.find((it) => it.key === a.key)?.title ?? a.key}</td>
                      {[a.cogs, a.extra.shipping, a.extra.other].map((v, j) => (
                        <td key={j} className="px-2 py-1.5 text-right tabular-nums">{fmt(v)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button onClick={() => setDraft(null)} className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
            <button onClick={save} disabled={draft.mapping.product === null || !preview.applied.length || loading === "save"} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
              Adicionar e preencher {preview.applied.length} produtos
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const STATUS: Record<MultiRow["status"], { label: string; cls: string }> = {
  ok: { label: "Todos com custo", cls: "text-muted-foreground" },
  derived: { label: "Calculado pela diferença", cls: "text-emerald-400" },
  blank: { label: "2 ou mais em falta", cls: "text-amber-400" },
  unknown: { label: "Quantidades por saber", cls: "text-red-400" },
};

/** Encomendas da sheet com vários produtos: quantos e quais, e o custo de cada um. */
function OrdersTable({ rows }: { rows: MultiRow[] }) {
  const [q, setQ] = useState("");
  const shown = rows.filter((r) => !q || r.order.toLowerCase().includes(q.toLowerCase()) || r.parts.some((p) => p.name.toLowerCase().includes(q.toLowerCase())));
  if (!rows.length) return <p className="w-full rounded-md border border-border px-3 py-4 text-center text-xs text-muted-foreground">Esta sheet não tem encomendas com vários produtos.</p>;
  return (
    <div className="w-full space-y-2 rounded-md border border-border p-2">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar encomenda (#…) ou produto" className="w-full max-w-xs rounded-md border border-border bg-background px-2 py-1 text-xs outline-none focus:border-primary" />
      <div className="max-h-96 overflow-auto">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-card text-muted-foreground">
            <tr>
              <th className="px-2 py-1.5 text-left font-medium">Encomenda</th>
              <th className="px-2 py-1.5 text-left font-medium">Data</th>
              <th className="px-2 py-1.5 text-left font-medium">Produtos vendidos</th>
              <th className="px-2 py-1.5 text-right font-medium">Total na sheet</th>
              <th className="px-2 py-1.5 text-left font-medium">Estado</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={`${r.order}-${i}`} className="border-t border-border align-top">
                <td className="whitespace-nowrap px-2 py-1.5 font-medium">{r.order || "—"}</td>
                <td className="whitespace-nowrap px-2 py-1.5 text-muted-foreground">{r.date.slice(0, 10) || "—"}</td>
                <td className="px-2 py-1.5">
                  <ul className="space-y-0.5">
                    {r.parts.map((p, j) => (
                      <li key={j} className="flex justify-between gap-3">
                        <span className={cn(!p.key && "text-red-400")}>{p.units ? `${p.units} × ` : "? × "}{p.name}{!p.key && " (não está na loja)"}</span>
                        <span className={cn("whitespace-nowrap tabular-nums", p.derived ? "font-medium text-emerald-400" : p.cost === undefined ? "text-amber-400" : "text-muted-foreground")}>
                          {p.cost === undefined ? "em falta" : `${fmt(p.cost)} €`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{fmt(r.total)} €</td>
                <td className={cn("whitespace-nowrap px-2 py-1.5", STATUS[r.status].cls)}>{STATUS[r.status].label}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
