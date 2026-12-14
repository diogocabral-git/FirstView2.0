"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FileSpreadsheet, Link2, RefreshCw, Trash2, Upload } from "lucide-react";
import { useStore } from "@/lib/store";
import { fetchSheetTabs, readXlsxTabs } from "@/lib/cost-sheets";
import type { Tab } from "@/lib/cost-sheets-core";
import { REFUND_SHEETS_KEY, SHEET_REFUNDS_KEY, mergeRows, readRefundTabs, reasonFromNotes, type RefundSheet, type SheetRefund } from "@/lib/refund-sheets";
import { fmtCur } from "@/components/cases/case-tracker";
import { dayShort } from "@/lib/dates";
import { askConfirm } from "@/components/ui/dialog";

const emptySheets = (): RefundSheet[] => [];
const emptyRows = (): SheetRefund[] => [];
const uid = () => Math.random().toString(36).slice(2, 10);
const fmtWhen = (iso: string) => new Date(iso).toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Lisbon" });
/** Ao abrir a página, relê as sheets lidas há mais de 6 horas. */
const STALE_MS = 6 * 60 * 60 * 1000;

/**
 * Sheets de reembolsos ligadas à loja: cada linha passa a ser um caso de Reembolso (já reembolsado).
 * Ao reler, entram as linhas novas e os casos que vieram da sheet atualizam-se.
 */
export function RefundSheets({ from, to }: { from: string; to: string }) {
  const [sheets, setSheets] = useStore<RefundSheet[]>(REFUND_SHEETS_KEY, emptySheets);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [saved, setSaved] = useStore<SheetRefund[]>(SHEET_REFUNDS_KEY, emptyRows);
  const savedRef = useRef(saved);
  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);

  function apply(tabs: Tab[], name: string) {
    const { refunds, tabs: used } = readRefundTabs(tabs);
    if (!used.length) throw new Error("Não encontrei nenhuma aba com a coluna \"Order Number\" (ou \"Encomenda\").");
    const { list, added, updated } = mergeRows(savedRef.current, refunds.map((r) => ({ ...r, source: name })));
    if (added || updated) {
      savedRef.current = list;
      setSaved(list);
    }
    return { added, updated, rows: refunds.length, used };
  }

  const summary = (r: { added: number; updated: number; rows: number }, name: string) =>
    r.added || r.updated
      ? `${r.added} reembolso${r.added === 1 ? "" : "s"} novo${r.added === 1 ? "" : "s"}${r.updated ? ` e ${r.updated} atualizado${r.updated === 1 ? "" : "s"}` : ""} de "${name}".`
      : `Sem reembolsos novos em "${name}" (${r.rows} linhas já guardadas).`;

  async function addLink() {
    const url = link.trim();
    if (!url) return;
    setError(null);
    setDone(null);
    setBusy("new");
    try {
      const tabs = await fetchSheetTabs(url);
      const name = `Google Sheet · ${readRefundTabs(tabs).tabs.join(", ")}`;
      const r = apply(tabs, name);
      const now = new Date().toISOString();
      const existing = sheets.find((s) => s.url === url);
      setSheets((prev) =>
        existing ? prev.map((s) => (s.id === existing.id ? { ...s, name, checkedAt: now, rows: r.rows } : s)) : [...prev, { id: uid(), url, name, addedAt: now, checkedAt: now, rows: r.rows }],
      );
      setLink("");
      setDone(summary(r, name));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível ler a sheet.");
    } finally {
      setBusy(null);
    }
  }

  async function addFile(file: File) {
    setError(null);
    setDone(null);
    setBusy("file");
    try {
      const r = apply(await readXlsxTabs(file), file.name);
      setDone(summary(r, file.name));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível ler o ficheiro.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function refresh(s: RefundSheet, quiet = false) {
    if (!quiet) {
      setError(null);
      setDone(null);
    }
    setBusy(s.id);
    try {
      const r = apply(await fetchSheetTabs(s.url), s.name);
      setSheets((prev) => prev.map((p) => (p.id === s.id ? { ...p, checkedAt: new Date().toISOString(), rows: r.rows } : p)));
      if (!quiet || r.added || r.updated) setDone(summary(r, s.name));
    } catch (e) {
      if (!quiet) setError(e instanceof Error ? e.message : "Não foi possível ler a sheet.");
    } finally {
      setBusy(null);
    }
  }

  // Relê sozinho as sheets antigas quando se abre a página (uma vez).
  const autoDone = useRef(false);
  useEffect(() => {
    if (autoDone.current) return;
    autoDone.current = true;
    const stale = sheets.filter((s) => Date.now() - new Date(s.checkedAt).getTime() > STALE_MS);
    (async () => {
      for (const s of stale) await refresh(s, true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function remove(s: RefundSheet) {
    if (!(await askConfirm({ tone: "danger", title: "Desligar esta sheet?", body: "Os reembolsos que já vieram dela ficam guardados. Só deixa de ser relida.", confirmLabel: "Desligar" }))) return;
    setSheets((prev) => prev.filter((p) => p.id !== s.id));
  }

  const shown = useMemo(() => saved.filter((r) => r.date >= from && r.date <= to), [saved, from, to]);
  const cur = shown.find((r) => r.currency)?.currency ?? "GBP";
  const money = (n: number) => fmtCur(n, cur);
  const totalRefunded = shown.reduce((a, r) => a + (r.refunded ?? 0), 0);
  const totalValue = shown.reduce((a, r) => a + r.orderValue, 0);
  const full = shown.filter((r) => (r.pct ?? 0) >= 100).length;
  const reasons = useMemo(() => {
    const m = new Map<string, { count: number; amount: number }>();
    for (const r of shown) {
      const k = reasonFromNotes(r.notes);
      const e = m.get(k) ?? { count: 0, amount: 0 };
      e.count++;
      e.amount += r.refunded ?? 0;
      m.set(k, e);
    }
    return [...m.entries()].sort((a, b) => b[1].amount - a[1].amount);
  }, [shown]);

  return (
    <div className="space-y-4">
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted"><FileSpreadsheet className="size-4 text-muted-foreground" /></span>
        <div className="min-w-0">
          <h2 className="font-semibold">Sheets de reembolsos</h2>
          <p className="text-sm text-muted-foreground">
            Cada linha (Order Number, Order Value, Refund %, Refund Amount, Refund Date, Actual Refund, Notes) fica guardada na plataforma. A sheet é relida ao abrir a página; as linhas já guardadas não se repetem.
          </p>
        </div>
      </div>

      {sheets.length > 0 && (
        <ul className="mt-3 space-y-2">
          {sheets.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <div className="flex min-w-0 items-center gap-2">
                <Link2 className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <a href={s.url} target="_blank" rel="noreferrer" className="block truncate font-medium hover:underline">{s.name}</a>
                  <p className="text-xs text-muted-foreground">{s.rows} linhas · lida a {fmtWhen(s.checkedAt)}</p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button onClick={() => refresh(s)} disabled={busy !== null} className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-muted disabled:opacity-50">
                  <RefreshCw className={busy === s.id ? "size-3.5 animate-spin" : "size-3.5"} /> Ler de novo
                </button>
                <button onClick={() => remove(s)} aria-label="Desligar sheet" className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-red-400">
                  <Trash2 className="size-4" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          value={link}
          onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addLink()}
          placeholder="Link da Google Sheet (partilhada com qualquer pessoa com o link)"
          className="min-w-[260px] flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
        />
        <button onClick={addLink} disabled={!link.trim() || busy !== null} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
          {busy === "new" ? "A ler…" : "Adicionar sheet"}
        </button>
        <button onClick={() => fileRef.current?.click()} disabled={busy !== null} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50">
          <Upload className="size-4" /> {busy === "file" ? "A ler…" : "Ficheiro .xlsx"}
        </button>
        <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && addFile(e.target.files[0])} />
      </div>
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      {done && <p className="mt-2 text-sm text-emerald-400">{done}</p>}
    </section>

    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Stat label="Reembolsos no período" value={String(shown.length)} sub={`${full} totais · ${shown.length - full} parciais`} />
      <Stat label="Valor reembolsado" value={money(totalRefunded)} sub={`de ${money(totalValue)} em encomendas`} />
      <Stat label="% médio reembolsado" value={totalValue ? `${((totalRefunded / totalValue) * 100).toLocaleString("pt-PT", { maximumFractionDigits: 1 })}%` : "—"} sub="reembolsado ÷ valor das encomendas" />
      <Stat label="Motivo principal" value={reasons[0]?.[0] ?? "—"} sub={reasons[0] ? `${reasons[0][1].count} · ${money(reasons[0][1].amount)}` : "sem reembolsos no período"} />
    </section>

    <section className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-[900px] text-sm">
        <thead className="text-muted-foreground">
          <tr className="border-b border-border">
            <th className="px-4 py-2.5 text-left font-medium">Data</th>
            <th className="px-3 py-2.5 text-left font-medium">Encomenda</th>
            <th className="px-3 py-2.5 text-right font-medium">Valor da encomenda</th>
            <th className="px-3 py-2.5 text-right font-medium">% reembolso</th>
            <th className="px-3 py-2.5 text-right font-medium">Reembolsado</th>
            <th className="px-3 py-2.5 text-left font-medium" title="Deduzido das notas">Motivo</th>
            <th className="px-4 py-2.5 text-left font-medium">Notas</th>
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 && (
            <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">{saved.length ? "Sem reembolsos da sheet neste período." : "Adiciona uma sheet para guardar os reembolsos."}</td></tr>
          )}
          {shown.map((r) => (
            <tr key={r.key} className="border-b border-border align-top last:border-0">
              <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{dayShort(r.date)}</td>
              <td className="whitespace-nowrap px-3 py-2.5 font-medium">{r.order}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmtCur(r.orderValue, r.currency ?? cur)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{r.pct === null ? "—" : `${r.pct.toLocaleString("pt-PT", { maximumFractionDigits: 1 })}%`}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{r.refunded === null ? "—" : fmtCur(r.refunded, r.currency ?? cur)}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">{reasonFromNotes(r.notes)}</td>
              <td className="max-w-md px-4 py-2.5 text-muted-foreground">{r.notes}</td>
            </tr>
          ))}
        </tbody>
        {shown.length > 0 && (
          <tfoot>
            <tr className="border-t border-border font-medium">
              <td className="px-4 py-2.5" colSpan={2}>Total · {shown.length}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{money(totalValue)}</td>
              <td />
              <td className="px-3 py-2.5 text-right tabular-nums">{money(totalRefunded)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        )}
      </table>
    </section>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{sub}</p>
    </div>
  );
}
