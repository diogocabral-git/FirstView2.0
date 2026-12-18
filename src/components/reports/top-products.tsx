"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ExternalLink, ImageOff, Loader2, X } from "lucide-react";
import { ALL_STORES, activeStoreId } from "@/lib/store";
import { useStores } from "@/components/cases/store-overview";
import { collectionsFinder } from "@/components/learning/learning-sheet";
import { fmtMoney } from "@/components/profit-sheet/format";
import type { TopProduct } from "@/lib/shopify-sync";

// Produtos mais vendidos no dia (Daily Reports) ou na semana (Week Reports), com as coleções de cada um.

type Row = TopProduct & { collections: string[]; store?: string; url: string | null; image: string | null; collectionUrls: Record<string, string> };
type Res = { products?: TopProduct[]; linked?: boolean; error?: string };

export function TopProducts({ from, to, page, label }: { from: string; to: string; page: "/daily-reports" | "/week-reports"; label: string }) {
  const active = activeStoreId();
  const { stores } = useStores();
  const ids = active === ALL_STORES ? stores.map((s) => s.id) : [active];
  const key = `${ids.join(",")}|${from}|${to}`;
  const [state, setState] = useState<{ key: string; rows: Row[]; linked: number; error: string | null } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [zoom, setZoom] = useState<{ src: string; title: string } | null>(null);
  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setZoom(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoom]);

  useEffect(() => {
    let alive = true;
    Promise.all(ids.map(async (id) => {
      const res = await fetch("/api/shopify/top-products", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ store: id, from, to, page }) })
        .then((r) => r.json() as Promise<Res>)
        .catch(() => ({ error: "Não foi possível ligar ao servidor." }) as Res);
      const find = collectionsFinder(id);
      const name = stores.find((s) => s.id === id)?.name;
      return { res, rows: (res.products ?? []).map((p) => {
        const collections = find.of(p.title);
        const collectionUrls: Record<string, string> = {};
        for (const c of collections) { const u = find.collectionLink(c); if (u) collectionUrls[c] = u; }
        return { ...p, collections, collectionUrls, url: find.productUrl(p.title), image: find.imageOf(p.title), store: ids.length > 1 ? name : undefined };
      }) };
    })).then((all) => {
      if (!alive) return;
      const rows = all.flatMap((x) => x.rows).sort((a, b) => b.units - a.units || b.sales - a.sales);
      setState({ key, rows, linked: all.filter((x) => x.res.linked).length, error: all.find((x) => x.res.error)?.res.error ?? null });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const ready = state?.key === key;
  const allRows = ready ? state.rows : [];
  // Coleções dos produtos vendidos no período, das que venderam mais unidades para as que venderam menos.
  const collectionUnits = new Map<string, number>();
  for (const r of allRows) for (const c of r.collections.length ? r.collections : ["Sem coleção"]) collectionUnits.set(c, (collectionUnits.get(c) ?? 0) + r.units);
  const collectionList = [...collectionUnits.entries()].sort((a, b) => b[1] - a[1]);
  const chosen = picked.filter((c) => collectionUnits.has(c));
  const rows = chosen.length ? allRows.filter((r) => (r.collections.length ? r.collections : ["Sem coleção"]).some((c) => chosen.includes(c))) : allRows;
  const visible = showAll ? rows : rows.slice(0, 10);
  const max = Math.max(...rows.map((r) => r.units), 1);

  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">Produtos mais vendidos</h3>
        <div className="flex flex-wrap items-center gap-3">
          {collectionList.length > 0 && <CollectionPicker list={collectionList} chosen={chosen} onChange={setPicked} />}
          <span className="text-xs text-muted-foreground">{label} · unidades vendidas e vendas líquidas</span>
        </div>
      </div>
      {!ready ? (
        <div className="flex h-32 items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" /> A ler as vendas da Shopify…</div>
      ) : state.error && !allRows.length ? (
        <p className="text-sm text-red-400">{state.error}</p>
      ) : !state.linked ? (
        <p className="text-sm text-muted-foreground">Esta loja ainda não está ligada à Shopify. Liga-a na Profit Sheet para veres os produtos mais vendidos.</p>
      ) : !allRows.length ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Sem vendas neste período.</p>
      ) : (
        <>
          <ul className="space-y-3">
            {visible.map((r) => (
              <li key={`${r.store ?? ""}|${r.title}`} title={`${r.title}: ${r.units} unidades · ${fmtMoney(r.sales)} · ${r.orders} encomendas`} className="flex items-center gap-3">
                {r.image ? (
                  <button type="button" onClick={() => setZoom({ src: r.image!, title: r.title })} aria-label="Ampliar foto" className="shrink-0 cursor-zoom-in">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={r.image} alt="" loading="lazy" className="size-12 rounded-md border border-border object-cover transition hover:opacity-80" />
                  </button>
                ) : (
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-md border border-border bg-muted"><ImageOff className="size-4 text-muted-foreground" /></span>
                )}
                <div className="min-w-0 flex-1">
                <div className="mb-1 flex justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate">{r.title}</span>
                      {r.url && (
                        <a href={r.url} target="_blank" rel="noopener noreferrer" title="Abrir o produto na loja" className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs text-primary hover:bg-primary/10">
                          Produto <ExternalLink className="size-3" />
                        </a>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      {r.store && <span className="rounded bg-muted px-1.5 py-0.5">{r.store}</span>}
                      {r.collections.length ? r.collections.map((c) => (
                        r.collectionUrls[c] ? (
                          <a key={c} href={r.collectionUrls[c]} target="_blank" rel="noopener noreferrer" title="Abrir a coleção na loja" className="inline-flex items-center gap-1 text-primary hover:underline">{c} <ExternalLink className="size-3" /></a>
                        ) : <span key={c}>{c}</span>
                      )) : "Sem coleção"}
                    </div>
                  </div>
                  <span className="shrink-0 tabular-nums text-muted-foreground"><span className="font-medium text-foreground">{fmtMoney(r.sales)}</span> · {r.units}</span>
                </div>
                <div className="h-2 rounded-full bg-muted">
                  <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.max(2, (r.units / max) * 100)}%` }} />
                </div>
                </div>
              </li>
            ))}
          </ul>
          {rows.length > 10 && (
            <button onClick={() => setShowAll((v) => !v)} className="mt-4 text-sm text-primary hover:underline">{showAll ? "Mostrar só os 10 primeiros" : `Ver todos (${rows.length})`}</button>
          )}
        </>
      )}
      {zoom && (
        <div role="dialog" aria-modal="true" aria-label={zoom.title} onClick={() => setZoom(null)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm">
          <div onClick={(e) => e.stopPropagation()} className="relative max-h-full max-w-3xl">
            <button onClick={() => setZoom(null)} aria-label="Fechar" className="absolute -right-3 -top-3 rounded-full border border-border bg-card p-1.5 text-muted-foreground hover:text-foreground">
              <X className="size-4" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={zoom.src} alt={zoom.title} className="max-h-[80vh] w-auto rounded-xl border border-border bg-card object-contain" />
            <p className="mt-3 text-center text-sm text-white">{zoom.title}</p>
          </div>
        </div>
      )}
    </section>
  );
}

/** Escolha de várias coleções de uma vez (nenhuma escolhida = todas). */
function CollectionPicker({ list, chosen, onChange }: { list: [string, number][]; chosen: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const label = !chosen.length ? "Todas as coleções" : chosen.length === 1 ? chosen[0] : `${chosen.length} coleções`;
  const toggle = (c: string) => onChange(chosen.includes(c) ? chosen.filter((x) => x !== c) : [...chosen, c]);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-sm">
        <span className="max-w-48 truncate">{label}</span>
        <ChevronDown className="size-4 text-muted-foreground" />
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 max-h-80 w-64 overflow-auto rounded-lg border border-border bg-card p-1 shadow-lg">
          <button type="button" onClick={() => onChange([])} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted">
            <span className={`flex size-4 items-center justify-center rounded border ${!chosen.length ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>{!chosen.length && <Check className="size-3" />}</span>
            Todas as coleções
          </button>
          {list.map(([c, u]) => {
            const on = chosen.includes(c);
            return (
              <button key={c} type="button" onClick={() => toggle(c)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted">
                <span className={`flex size-4 shrink-0 items-center justify-center rounded border ${on ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>{on && <Check className="size-3" />}</span>
                <span className="flex-1 truncate">{c}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{u}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
