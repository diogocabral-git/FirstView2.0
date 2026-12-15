"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/utils";
import { Card, HBars, Stat, group, reasonOf } from "@/components/cases/shop-refunds";
import { ArrowLeft, ChevronRight, FileSpreadsheet, Link2, RefreshCw, Trash2, Upload } from "lucide-react";
import { useStore } from "@/lib/store";
import { fetchSheetTabs, readXlsxTabs } from "@/lib/cost-sheets";
import type { Tab } from "@/lib/cost-sheets-core";
import { REFUND_SHEETS_KEY, SHEET_REFUNDS_KEY, mergeRows, readRefundTabs, type RefundSheet, type SheetRefund } from "@/lib/refund-sheets";
import { fmtCur, fmtPercent, goHash, subscribeHash } from "@/components/cases/case-tracker";
import { dayShort } from "@/lib/dates";
import { askConfirm } from "@/components/ui/dialog";

const emptySheets = (): RefundSheet[] => [];
const emptyRows = (): SheetRefund[] => [];
const uid = () => Math.random().toString(36).slice(2, 10);
const fmtWhen = (iso: string) => new Date(iso).toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Lisbon" });
/** Ao abrir a página, relê as sheets lidas há mais de 6 horas. */
const STALE_MS = 6 * 60 * 60 * 1000;
const dayLong = (iso: string) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-PT", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "sem data");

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
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  const openDay = hash.match(/^loja\/dia=(\d{4}-\d{2}-\d{2})$/)?.[1] ?? null;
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

  const list = useMemo(() => saved.filter((r) => r.date >= from && r.date <= to), [saved, from, to]);
  const cur = list.find((r) => r.currency)?.currency ?? saved.find((r) => r.currency)?.currency ?? "GBP";
  const money = (n: number) => fmtCur(n, cur);
  const amt = (r: SheetRefund) => r.refunded ?? 0;
  const pctOf = (r: SheetRefund) => r.pct ?? (r.orderValue > 0 ? (amt(r) / r.orderValue) * 100 : 100);
  const total = list.reduce((a, r) => a + amt(r), 0);
  const orderValue = list.reduce((a, r) => a + r.orderValue, 0);
  const orders = new Set(list.map((r) => r.order)).size;
  const full = list.filter((r) => pctOf(r) >= 100);
  const partial = list.filter((r) => pctOf(r) < 100);
  const avgPartial = partial.length ? partial.reduce((a, r) => a + pctOf(r), 0) / partial.length : 0;

  const days: { key: string; label: string; value: number; count: number }[] = [];
  for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10);
    const items = list.filter((r) => r.date === k);
    days.push({ key: k, label: String(Number(k.slice(8))), value: Math.round(items.reduce((a, r) => a + amt(r), 0) * 100) / 100, count: items.length });
  }
  const byReason = group(list.map((r) => ({ label: sheetReason(r.notes), value: amt(r), key: r.key })));
  const byType = group(list.map((r) => ({ label: pctOf(r) >= 100 ? "Total" : "Parcial", value: amt(r), key: r.key })));
  const byPct = group(list.map((r) => {
    const p = pctOf(r);
    return { label: p >= 100 ? "100%" : p > 50 ? "51–99%" : p > 30 ? "31–50%" : p > 15 ? "16–30%" : "Até 15%", value: amt(r), key: r.key };
  }));

  const refundTable = (rows: SheetRefund[], title: string) => (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <span className="font-medium">{title} ({rows.length})</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b border-border">
              {["Dia", "Encomenda", "Motivo", "Nota", "Valor da encomenda", "Reembolsado", "%"].map((h, i) => (
                <th key={h} className={cn("whitespace-nowrap px-4 py-3 font-medium", i >= 4 && "text-right")}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-border align-top last:border-0">
                <td className="whitespace-nowrap px-4 py-3">{dayShort(r.date)}</td>
                <td className="whitespace-nowrap px-4 py-3 font-medium">{r.order}</td>
                <td className="whitespace-nowrap px-4 py-3">{sheetReason(r.notes)}</td>
                <td className="max-w-md px-4 py-3 text-muted-foreground">{r.notes || "—"}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{fmtCur(r.orderValue, r.currency ?? cur)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{r.refunded === null ? "—" : fmtCur(r.refunded, r.currency ?? cur)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{fmtPercent(Math.round(pctOf(r) * 10) / 10)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="px-4 py-12 text-center text-muted-foreground">{saved.length ? "Não houve reembolsos neste dia." : "Adiciona uma sheet em baixo para guardar os reembolsos."}</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
  const byDay = [...list.reduce((m, r) => {
    const d = m.get(r.date) ?? { day: r.date, orders: new Set<string>(), total: 0, full: 0, partial: 0 };
    d.orders.add(r.order);
    d.total += amt(r);
    if (pctOf(r) >= 100) d.full++;
    else d.partial++;
    return m.set(r.date, d);
  }, new Map<string, { day: string; orders: Set<string>; total: number; full: number; partial: number }>()).values()]
    .map((d) => ({ ...d, orders: d.orders.size }))
    .sort((a, b) => b.day.localeCompare(a.day));

  if (openDay) {
    const rows = saved.filter((r) => r.date === openDay);
    const dayTotal = rows.reduce((a, r) => a + amt(r), 0);
    const dayValue = rows.reduce((a, r) => a + r.orderValue, 0);
    const dayFull = rows.filter((r) => pctOf(r) >= 100);
    return (
      <div className="space-y-6">
        <div>
          <button onClick={() => goHash("loja")} className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Todos os dias
          </button>
          <h2 className="text-xl font-semibold">Reembolsos de {dayLong(openDay)}</h2>
        </div>
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Total reembolsado" value={money(dayTotal)} sub={dayValue ? `${fmtPercent(Math.round((dayTotal / dayValue) * 1000) / 10)} do valor dessas encomendas` : "neste dia"} />
          <Stat label="Encomendas reembolsadas" value={String(new Set(rows.map((r) => r.order)).size)} sub={`${rows.length} reembolso${rows.length === 1 ? "" : "s"}`} />
          <Stat label="Reembolso médio" value={rows.length ? money(dayTotal / rows.length) : "—"} sub="por reembolso" />
          <Stat label="Totais vs parciais" value={`${dayFull.length} · ${rows.length - dayFull.length}`} sub={`${money(dayFull.reduce((a, r) => a + amt(r), 0))} em totais`} />
        </section>
        {refundTable(rows, "Reembolsos do dia")}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Total reembolsado" value={money(total)} sub={orderValue ? `${fmtPercent(Math.round((total / orderValue) * 1000) / 10)} do valor dessas encomendas` : "sem reembolsos"} />
        <Stat label="Reembolsos" value={String(list.length)} sub={`em ${orders} encomenda${orders === 1 ? "" : "s"}`} />
        <Stat label="Reembolso médio" value={list.length ? money(total / list.length) : "—"} sub={partial.length ? `parciais: ${fmtPercent(Math.round(avgPartial * 10) / 10)} da encomenda, em média` : "por reembolso"} />
        <Stat label="Totais vs parciais" value={`${full.length} · ${partial.length}`} sub={`${money(full.reduce((a, r) => a + amt(r), 0))} em totais · ${money(partial.reduce((a, r) => a + amt(r), 0))} em parciais`} />
      </section>

      <section className="grid gap-4 xl:grid-cols-3">
        <Card title="Reembolsado por dia" className="xl:col-span-2">
          {list.length ? (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={days} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} interval="preserveStartEnd" minTickGap={8} />
                  <YAxis tickLine={false} axisLine={false} width={56} tick={axisTick} tickFormatter={(v: number) => money(v)} />
                  <Tooltip
                    cursor={{ fill: "var(--muted)" }}
                    contentStyle={tooltipStyle}
                    labelFormatter={(_, p) => (p?.[0]?.payload ? dayShort(p[0].payload.key) : "")}
                    formatter={(v, _n, p) => [`${money(Number(v))} · ${p.payload.count} reembolso${p.payload.count === 1 ? "" : "s"}`, "Reembolsado"]}
                  />
                  <Bar dataKey="value" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <Empty saved={saved.length > 0} />}
        </Card>

        <Card title="Por motivo">
          {byReason.length ? <HBars data={byReason} money={money} /> : <Empty saved={saved.length > 0} />}
          {byReason.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Lido das notas da sheet de CS.</p>}
        </Card>

        <Card title="Por % de reembolso" className="xl:col-span-2">
          {byPct.length ? <HBars data={byPct} money={money} /> : <Empty saved={saved.length > 0} />}
        </Card>

        <Card title="Total vs parcial">
          {byType.length ? <HBars data={byType} money={money} /> : <Empty saved={saved.length > 0} />}
        </Card>
      </section>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <span className="font-medium">Dias com reembolso ({byDay.length})</span>
          <span className="text-sm tabular-nums text-muted-foreground">{money(total)} · {list.length} reembolso{list.length === 1 ? "" : "s"}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b border-border">
                <th className="whitespace-nowrap px-4 py-3 font-medium">Dia</th>
                <th className="whitespace-nowrap px-4 py-3 font-medium">Encomendas reembolsadas</th>
                <th className="whitespace-nowrap px-4 py-3 text-right font-medium">Totais · parciais</th>
                <th className="whitespace-nowrap px-4 py-3 text-right font-medium">Reembolsado</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {byDay.map((d) => (
                <tr key={d.day} onClick={() => goHash(`loja/dia=${d.day}`)} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/50">
                  <td className="whitespace-nowrap px-4 py-3 font-medium">{dayLong(d.day)}</td>
                  <td className="whitespace-nowrap px-4 py-3">{d.orders} encomenda{d.orders === 1 ? "" : "s"}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-muted-foreground">{d.full} · {d.partial}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{money(d.total)}</td>
                  <td className="px-3 py-3 text-muted-foreground"><ChevronRight className="size-4" /></td>
                </tr>
              ))}
              {!byDay.length && <tr><td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">{saved.length ? "Não houve reembolsos neste período." : "Adiciona uma sheet em baixo para guardar os reembolsos."}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

    <section className="rounded-xl border border-border bg-card p-5">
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
    </div>
  );
}

const tooltipStyle = { background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)" };
const axisTick = { fill: "var(--muted-foreground)", fontSize: 12 };
const Empty = ({ saved }: { saved: boolean }) => <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">{saved ? "Sem reembolsos neste período." : "Ainda não há sheets ligadas."}</div>;

/** Motivo pelas notas da sheet, com as mesmas categorias do separador da Shopify. */
function sheetReason(notes: string) {
  const n = notes.toLowerCase();
  if (/bank|banco/.test(n)) return "Alerta de chargeback";
  const r = reasonOf(notes);
  if (r === "Outro" && /advent|calend|shipment/.test(n)) return "Tempo de entrega";
  return r;
}
