"use client";

import { useRef, useState } from "react";
import { FileSpreadsheet, Link2, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import { parseCsv, type FeedProduct } from "@/lib/product-feed";
import { parseNumber } from "@/components/profit-sheet/format";
import { askConfirm } from "@/components/ui/dialog";

// Sheets de custos: cada loja pode juntar uma ou mais sheets (Google Sheets, CSV ou Excel).
// As colunas são reconhecidas pelo nome e cada linha é ligada a um produto (handle, SKU ou nome).
// Ao adicionar, o Custo do COG (e envio, taxas e outros, se existirem) fica preenchido nesses produtos.

export const SHEETS_KEY = "fv.v2.feed.sheets";

type Field = "product" | "cogs" | "shipping" | "fees" | "other";
type Mapping = Record<Field, number | null>;
export type CostSheet = {
  id: string;
  name: string;
  url?: string; // Google Sheet (pode voltar a ser lida)
  mapping: Mapping;
  rows: string[][]; // linhas sem o cabeçalho
  header: string[];
  addedAt: string;
  matched: number;
  total: number;
};
type ExtraCosts = { shipping?: number; fees?: number; other?: number };
type Item = { key: string; title: string };

const FIELDS: { key: Field; label: string; hint: string; test: RegExp }[] = [
  { key: "product", label: "Produto", hint: "handle, SKU ou nome", test: /handle|sku|produto|product|t[ií]tulo|title|nome|name|artigo|item|refer/ },
  { key: "cogs", label: "Custo do COG", hint: "custo por unidade", test: /cog|custo|cost|compra|purchase|fornecedor|supplier|unit/ },
  { key: "shipping", label: "Envio", hint: "opcional", test: /envio|shipping|portes|frete|transporte/ },
  { key: "fees", label: "Taxas", hint: "opcional", test: /taxa|fee/ },
  { key: "other", label: "Outros", hint: "opcional", test: /outro|other|extra|embalagem|packag/ },
];

const noSheets = (): CostSheet[] => [];
const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const slug = (t: string) => norm(t).replace(/ /g, "-");
const uid = () => Math.random().toString(36).slice(2, 10);

/** Primeira linha com pelo menos dois textos é o cabeçalho. */
function splitHeader(data: string[][]) {
  const clean = data.map((r) => r.map((c) => String(c ?? "").trim())).filter((r) => r.some((c) => c));
  const i = Math.max(0, clean.findIndex((r) => r.filter((c) => c && Number.isNaN(Number(c.replace(",", ".")))).length >= 2));
  return { header: clean[i] ?? [], rows: clean.slice(i + 1) };
}

function guessMapping(header: string[]): Mapping {
  const used = new Set<number>();
  const m = { product: null, cogs: null, shipping: null, fees: null, other: null } as Mapping;
  // O custo procura primeiro "cog"/"custo"/"cost" antes de palavras mais vagas.
  for (const f of FIELDS) {
    const idx = header.findIndex((h, i) => !used.has(i) && f.test.test(norm(h)));
    if (idx >= 0) {
      m[f.key] = idx;
      used.add(idx);
    }
  }
  return m;
}

/** Liga cada valor da coluna Produto a um produto da loja. */
function matcher(items: Item[], products: FeedProduct[]) {
  const byKey = new Map<string, string>();
  for (const i of items) {
    byKey.set(norm(i.key), i.key);
    byKey.set(norm(i.title), i.key);
    byKey.set(slug(i.title), i.key);
  }
  for (const p of products) {
    const key = p.itemGroupId || p.id;
    if (p.id) byKey.set(norm(p.id), key);
    if (p.mpn) byKey.set(norm(p.mpn), key);
  }
  return (v: string) => {
    if (!v) return null;
    const handle = v.match(/\/products\/([^/?#]+)/)?.[1];
    return byKey.get(norm(handle ?? v)) ?? byKey.get(slug(v)) ?? null;
  };
}

type Applied = { key: string; cogs?: number; extra: ExtraCosts };
function evaluate(sheet: Pick<CostSheet, "rows" | "mapping">, find: (v: string) => string | null) {
  const out: Applied[] = [];
  const unmatched: string[] = [];
  const num = (row: string[], f: Field) => {
    const i = sheet.mapping[f];
    if (i === null) return undefined;
    const v = parseNumber(String(row[i] ?? "").replace(/[£$]/g, ""));
    return v === null || v < 0 ? undefined : v;
  };
  for (const row of sheet.rows) {
    const id = sheet.mapping.product === null ? "" : String(row[sheet.mapping.product] ?? "").trim();
    if (!id) continue;
    const key = find(id);
    if (!key) {
      unmatched.push(id);
      continue;
    }
    const extra: ExtraCosts = {};
    const s = num(row, "shipping");
    const f = num(row, "fees");
    const o = num(row, "other");
    if (s !== undefined) extra.shipping = s;
    if (f !== undefined) extra.fees = f;
    if (o !== undefined) extra.other = o;
    out.push({ key, cogs: num(row, "cogs"), extra });
  }
  return { applied: out, unmatched, total: out.length + unmatched.length };
}

type Draft = { name: string; url?: string; tabs: { name: string; data: string[][] }[]; tab: number; header: string[]; rows: string[][]; mapping: Mapping };

export function CostSheets({ items, products, onClose }: { items: Item[]; products: FeedProduct[]; onClose: () => void }) {
  const [sheets, setSheets] = useStore<CostSheet[]>(SHEETS_KEY, noSheets);
  const [, setCogs] = useStore<Record<string, number>>("fv.v2.feed.cogs", () => ({}));
  const [, setCosts] = useStore<Record<string, ExtraCosts>>("fv.v2.feed.costs", () => ({}));
  const [link, setLink] = useState("");
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const find = matcher(items, products);

  const startDraft = (name: string, tabs: Draft["tabs"], url?: string) => {
    const { header, rows } = splitHeader(tabs[0]?.data ?? []);
    if (!header.length) throw new Error("A sheet está vazia.");
    setDraft({ name, url, tabs, tab: 0, header, rows, mapping: guessMapping(header) });
    setDone(null);
  };

  async function fetchSheet(url: string) {
    const res = await fetch(`/api/sheets?url=${encodeURIComponent(url)}`);
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Não foi possível ler a sheet.");
    return parseCsv(await res.text());
  }

  async function addLink() {
    setError(null);
    setLoading("link");
    try {
      const data = await fetchSheet(link.trim());
      startDraft("Google Sheet", [{ name: "Sheet", data }], link.trim());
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
        const { default: readXlsxFile } = await import("read-excel-file/browser");
        const tabs = await readXlsxFile(file);
        startDraft(file.name, tabs.map((t) => ({ name: t.sheet, data: t.data.map((r) => r.map((c) => (c === null || c === undefined ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : String(c)))) })));
      } else {
        startDraft(file.name, [{ name: file.name, data: parseCsv(await file.text()) }]);
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Não foi possível ler o ficheiro. Usa .xlsx ou .csv.");
    } finally {
      setLoading(null);
    }
  }

  function fill(applied: Applied[]) {
    setCogs((prev) => {
      const next = { ...prev };
      for (const a of applied) if (a.cogs !== undefined) next[a.key] = a.cogs;
      return next;
    });
    setCosts((prev) => {
      const next = { ...prev };
      for (const a of applied) if (Object.keys(a.extra).length) next[a.key] = { ...(next[a.key] ?? {}), ...a.extra };
      return next;
    });
  }

  function save() {
    if (!draft) return;
    const r = evaluate(draft, find);
    fill(r.applied);
    const sheet: CostSheet = {
      id: uid(),
      name: draft.tabs.length > 1 ? `${draft.name} · ${draft.tabs[draft.tab].name}` : draft.name,
      url: draft.url,
      mapping: draft.mapping,
      header: draft.header,
      rows: draft.rows,
      addedAt: new Date().toISOString(),
      matched: r.applied.length,
      total: r.total,
    };
    setSheets((prev) => [...prev, sheet]);
    setDone(`${r.applied.length} produto${r.applied.length === 1 ? "" : "s"} preenchido${r.applied.length === 1 ? "" : "s"} a partir de "${sheet.name}".`);
    setDraft(null);
  }

  async function refresh(s: CostSheet) {
    setError(null);
    setLoading(s.id);
    try {
      let rows = s.rows;
      let header = s.header;
      if (s.url) ({ header, rows } = splitHeader(await fetchSheet(s.url)));
      const r = evaluate({ rows, mapping: s.mapping }, find);
      fill(r.applied);
      setSheets((prev) => prev.map((p) => (p.id === s.id ? { ...p, header, rows, matched: r.applied.length, total: r.total, addedAt: new Date().toISOString() } : p)));
      setDone(`${r.applied.length} produto${r.applied.length === 1 ? "" : "s"} atualizado${r.applied.length === 1 ? "" : "s"} a partir de "${s.name}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível ler a sheet.");
    } finally {
      setLoading(null);
    }
  }

  const preview = draft ? evaluate(draft, find) : null;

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
                  {s.matched} de {s.total} linhas ligadas a produtos · {new Date(s.addedAt).toLocaleDateString("pt-PT")}
                </div>
              </div>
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
                Folha
                <select
                  value={draft.tab}
                  onChange={(e) => {
                    const tab = Number(e.target.value);
                    const { header, rows } = splitHeader(draft.tabs[tab].data);
                    setDraft({ ...draft, tab, header, rows, mapping: guessMapping(header) });
                  }}
                  className="rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
                >
                  {draft.tabs.map((t, i) => <option key={t.name + i} value={i}>{t.name}</option>)}
                </select>
              </label>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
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
            <span className="text-muted-foreground"> de {preview.total} linhas</span>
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
                  <tr><th className="px-2 py-1.5 text-left font-medium">Produto</th><th className="px-2 py-1.5 text-right font-medium">COG</th><th className="px-2 py-1.5 text-right font-medium">Envio</th><th className="px-2 py-1.5 text-right font-medium">Taxas</th><th className="px-2 py-1.5 text-right font-medium">Outros</th></tr>
                </thead>
                <tbody>
                  {preview.applied.slice(0, 50).map((a, i) => (
                    <tr key={a.key + i} className="border-t border-border">
                      <td className="px-2 py-1.5">{items.find((it) => it.key === a.key)?.title ?? a.key}</td>
                      {[a.cogs, a.extra.shipping, a.extra.fees, a.extra.other].map((v, j) => (
                        <td key={j} className="px-2 py-1.5 text-right tabular-nums">{v === undefined ? "—" : v.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button onClick={() => setDraft(null)} className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
            <button onClick={save} disabled={draft.mapping.product === null || !preview.applied.length} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
              Adicionar e preencher {preview.applied.length} produtos
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
