"use client";

import { useRef, useState } from "react";
import { Link2, Loader2, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import { parseCsv } from "@/lib/product-feed";
import { fetchSheetTabs, readXlsxTabs, type Tab } from "@/lib/cost-sheets";
import {
  PFIELDS, PROFIT_LINK_KEY, applyDays, collectRows, countExisting, guessDateColumn, guessProfitMapping, parseDays,
  type ImportRow, type ParsedDay, type PMapping, type SavedLink,
} from "@/lib/profit-import";
import { fmtInt, fmtMoney, fmtPct } from "./format";

// Importar uma Profit Sheet (link da Google Sheet, Excel ou CSV): cada linha com data vai para o dia certo.

type Draft = { name: string; url?: string; header: string[]; rows: ImportRow[]; tabs: number; mapping: PMapping };

const noLink = (): SavedLink | null => null;
const dayFmt = new Intl.DateTimeFormat("pt-PT", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtDay = (iso: string) => dayFmt.format(new Date(`${iso}T12:00:00Z`));
const thisYear = () => new Date().getFullYear();

export function ProfitImport({ onClose, onImported }: { onClose: () => void; onImported: (from: string, to: string) => void }) {
  const [saved, setSaved] = useStore<SavedLink | null>(PROFIT_LINK_KEY, noLink);
  const [link, setLink] = useState("");
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function start(name: string, tabs: Tab[], url?: string) {
    const { header, rows, used } = collectRows(tabs);
    if (!header.length) throw new Error("A sheet está vazia.");
    const mapping = guessProfitMapping(header);
    if (mapping.date === null || !parseDays(rows, mapping, thisYear()).days.length) mapping.date = guessDateColumn(header, rows);
    setDraft({ name, url, header, rows, tabs: used, mapping });
    setDone(null);
  }

  async function run(kind: string, fn: () => Promise<void>) {
    setError(null);
    setLoading(kind);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Não foi possível ler a sheet.");
    } finally {
      setLoading(null);
    }
  }

  const addLink = () => run("link", async () => {
    start("Google Sheet", await fetchSheetTabs(link.trim()), link.trim());
    setLink("");
  });

  const addFile = (file: File) => run("file", async () => {
    if (/\.xlsx$/i.test(file.name)) start(file.name, await readXlsxTabs(file));
    else start(file.name, [{ name: file.name, data: parseCsv(await file.text()) }]);
  });

  function finish(days: ParsedDay[], label: string) {
    applyDays(days);
    setDone(`${days.length} dia${days.length === 1 ? "" : "s"} importado${days.length === 1 ? "" : "s"} de "${label}" (${fmtDay(days[0].date)} a ${fmtDay(days[days.length - 1].date)}).`);
    onImported(days[0].date, days[days.length - 1].date);
  }

  function save() {
    if (!draft || !preview?.days.length) return;
    finish(preview.days, draft.name);
    if (draft.url) setSaved({ url: draft.url, mapping: draft.mapping, header: draft.header, readAt: new Date().toISOString(), days: preview.days.length });
    setDraft(null);
  }

  const reread = () => run("reread", async () => {
    if (!saved) return;
    const { header, rows } = collectRows(await fetchSheetTabs(saved.url));
    // As colunas escolhidas seguem o nome, caso a ordem tenha mudado.
    const at = new Map(header.map((h, i) => [h.trim().toLowerCase(), i] as const));
    const mapping = Object.fromEntries(
      Object.entries(saved.mapping).map(([f, i]) => [f, i === null ? null : at.get((saved.header[i] ?? "").trim().toLowerCase()) ?? null]),
    ) as PMapping;
    const { days } = parseDays(rows, mapping, thisYear());
    if (!days.length) throw new Error("Não encontrei dias com data na sheet. Remove a ligação e adiciona-a outra vez para escolher as colunas.");
    finish(days, "Google Sheet");
    setSaved({ ...saved, mapping, header, readAt: new Date().toISOString(), days: days.length });
  });

  const preview = draft ? parseDays(draft.rows, draft.mapping, thisYear()) : null;
  const existing = preview ? countExisting(preview.days) : 0;
  const shown = PFIELDS.filter((f) => f.key !== "date" && draft?.mapping[f.key] !== null);

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">Importar Profit Sheet</h3>
          <p className="text-sm text-muted-foreground">
            Junta a ligação de uma Profit Sheet (ou um Excel/CSV). Cada linha com data vai para esse dia, em todas as abas. Células vazias não apagam o que já tens.
          </p>
        </div>
        <button aria-label="Fechar" onClick={onClose} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
      </div>

      {saved && !draft && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
          <Link2 className="size-4 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Google Sheet ligada</p>
            <p className="truncate text-sm text-muted-foreground">{saved.days} dias · lida a {fmtDay(saved.readAt.slice(0, 10))}</p>
          </div>
          <button onClick={reread} disabled={!!loading} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50">
            <RefreshCw className={cn("size-3.5", loading === "reread" && "animate-spin")} /> Ler outra vez
          </button>
          <button aria-label="Remover ligação" onClick={() => setSaved(null)} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-red-400"><Trash2 className="size-4" /></button>
        </div>
      )}

      {!draft && (
        <div className="flex flex-wrap gap-2">
          <input
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && link.trim()) void addLink(); }}
            placeholder="Link da Google Sheet (partilhada com qualquer pessoa com o link)"
            className="min-w-64 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
          />
          <button onClick={addLink} disabled={!link.trim() || !!loading} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
            {loading === "link" ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />} Ler sheet
          </button>
          <button onClick={() => fileRef.current?.click()} disabled={!!loading} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50">
            {loading === "file" ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Carregar Excel ou CSV
          </button>
          <input ref={fileRef} type="file" accept=".xlsx,.csv,.tsv,.txt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void addFile(f); }} />
        </div>
      )}

      {error && <p className="text-sm text-red-400">{error}</p>}
      {done && <p className="text-sm text-emerald-400">{done}</p>}

      {draft && preview && (
        <div className="space-y-4 rounded-lg border border-primary/40 p-4">
          <p className="font-medium">
            {draft.name}
            {draft.tabs > 1 && <span className="font-normal text-muted-foreground"> · {draft.tabs} abas</span>}
          </p>

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {PFIELDS.map((f) => (
              <label key={f.key} className="text-sm">
                <span className={cn("font-medium", f.key === "date" && "text-primary")}>{f.label}{f.key === "date" && " *"}</span>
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

          {draft.mapping.date === null ? (
            <p className="text-sm text-amber-400">Escolhe a coluna da data.</p>
          ) : preview.days.length === 0 ? (
            <p className="text-sm text-amber-400">Não encontrei nenhuma data nessa coluna. Escolhe outra coluna para a data.</p>
          ) : (
            <>
              <p className="text-sm">
                <b>{preview.days.length} dias</b> de {fmtDay(preview.days[0].date)} a {fmtDay(preview.days[preview.days.length - 1].date)}
                {preview.skipped > 0 && <span className="text-muted-foreground"> · {preview.skipped} linhas ignoradas (sem data, totais ou dias ainda vazios)</span>}
                {existing > 0 && <span className="text-amber-400"> · {existing} dias já têm valores: os da sheet substituem-nos</span>}
              </p>
              <div className="max-h-72 overflow-auto rounded-lg border border-border">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-card text-muted-foreground">
                    <tr className="border-b border-border">
                      <th className="px-2 py-1.5 text-left font-medium">Dia</th>
                      {shown.map((f) => <th key={f.key} className="px-2 py-1.5 text-right font-medium">{f.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.days.map((d) => (
                      <tr key={d.date} className="border-b border-border last:border-0">
                        <td className="whitespace-nowrap px-2 py-1.5">{fmtDay(d.date)}</td>
                        {shown.map((f) => {
                          const v = (d as Record<string, unknown>)[f.key];
                          const text = v === undefined ? "—" : f.key === "note" ? String(v) : f.percent ? fmtPct(v as number) : f.integer ? fmtInt(v as number) : fmtMoney(v as number);
                          return <td key={f.key} className={cn("px-2 py-1.5 text-right tabular-nums", v === undefined && "text-muted-foreground", f.key === "note" && "max-w-48 truncate text-left")}>{text}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <div className="flex gap-2">
            <button onClick={save} disabled={!preview.days.length} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
              Importar {preview.days.length} dias
            </button>
            <button onClick={() => setDraft(null)} className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}
