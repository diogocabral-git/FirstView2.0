"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ImageOff, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { activeStoreId, readStoreFor, useMounted, useStoreTick, writeStoreFor } from "@/lib/store";
import { dayShort } from "@/lib/dates";
import { useStores } from "@/components/cases/store-overview";
import { COGS_KEY, SITE_KEY, matcher, storeItems } from "@/lib/cost-sheets";
import { parseNumber } from "@/components/profit-sheet/format";
import type { DayInput } from "@/lib/profit-sheet";

// Produtos vendidos sem COGS: junta os avisos "COGS em falta" de todos os dias da Profit Sheet
// e mostra cada produto uma vez, com os dias em que foi vendido. O custo pode ser posto aqui mesmo.

type Item = { store: string; storeName: string; title: string; days: string[]; orders: string[]; key: string | null; cost?: number; image?: string };

/** Meses gravados da Profit Sheet de uma loja (procura as chaves no browser). */
function monthsOf(storeId: string) {
  const prefix = storeId === "main" ? "fv.v2.ps." : `fv.v2.s.${storeId}.ps.`;
  const out: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i) ?? "";
    const m = k.startsWith(prefix) ? k.slice(prefix.length).match(/^(\d{4}-\d{2})$/) : null;
    if (m) out.push(m[1]);
  }
  return out.sort();
}

export function MissingCogsPage() {
  const mounted = useMounted();
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return <Inner />;
}

function Inner() {
  const tick = useStoreTick();
  const { stores } = useStores();
  const active = activeStoreId();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [showDone, setShowDone] = useState(false);
  const [zoom, setZoom] = useState<{ src: string; title: string } | null>(null);
  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setZoom(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoom]);

  const items = useMemo(() => {
    const ids = active === "all" ? stores.map((s) => s.id) : [active];
    const out: Item[] = [];
    for (const id of ids) {
      const byTitle = new Map<string, Set<string>>();
      const ordersOf = new Map<string, Set<string>>();
      for (const ym of monthsOf(id)) {
        for (const d of readStoreFor<DayInput[]>(`fv.v2.ps.${ym}`, id, () => [])) {
          for (const t of d.cogsMissing ?? []) byTitle.set(t, (byTitle.get(t) ?? new Set()).add(d.date));
          for (const [t, list] of Object.entries(d.cogsMissingOrders ?? {})) for (const o of list) ordersOf.set(t, (ordersOf.get(t) ?? new Set()).add(o));
        }
      }
      if (!byTitle.size) continue;
      const { items: storeProducts, products } = storeItems(id);
      const find = matcher(storeProducts, products);
      const cogs = readStoreFor<Record<string, number>>(COGS_KEY, id, () => ({}));
      // Fotos: do site (Product Feed) e, se não houver, do feed importado.
      const images = new Map<string, string>();
      for (const p of products) if (p.imageLink) images.set(p.itemGroupId || p.id, p.imageLink);
      const site = readStoreFor<{ data?: { products?: { handle: string; image?: string }[] } | null }>(SITE_KEY, id, () => ({}));
      for (const p of site.data?.products ?? []) if (p.image) images.set(p.handle, p.image);
      for (const [title, days] of byTitle) {
        const key = find(title);
        out.push({ store: id, storeName: stores.find((s) => s.id === id)?.name ?? "Loja", title, days: [...days].sort().reverse(), orders: [...(ordersOf.get(title) ?? [])].sort().reverse(), key, cost: key && cogs[key] ? cogs[key] : undefined, image: key ? images.get(key) : undefined });
      }
    }
    return out.sort((a, b) => b.days[0].localeCompare(a.days[0]) || b.days.length - a.days.length);
  }, [active, stores, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const missing = items.filter((i) => i.cost === undefined);
  const filled = items.filter((i) => i.cost !== undefined);
  const showStore = active === "all";

  function save(i: Item) {
    const v = parseNumber(drafts[`${i.store}|${i.title}`] ?? "");
    if (!i.key || v === null || v <= 0) return;
    const cogs = readStoreFor<Record<string, number>>(COGS_KEY, i.store, () => ({}));
    writeStoreFor(COGS_KEY, i.store, { ...cogs, [i.key]: Math.round(v * 100) / 100 });
    setDrafts((d) => {
      const n = { ...d };
      delete n[`${i.store}|${i.title}`];
      return n;
    });
  }

  const row = (i: Item) => {
    const id = `${i.store}|${i.title}`;
    return (
      <tr key={id} className="border-b border-border align-top last:border-0">
        <td className="px-4 py-3">
          <div className="flex items-center gap-3">
            {i.image ? (
              <button type="button" onClick={() => setZoom({ src: i.image!, title: i.title })} aria-label="Ampliar foto" className="shrink-0 cursor-zoom-in">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={i.image} alt="" loading="lazy" className="size-12 rounded-md border border-border object-cover transition hover:opacity-80" />
              </button>
            ) : (
              <span className="flex size-12 shrink-0 items-center justify-center rounded-md border border-border bg-muted"><ImageOff className="size-4 text-muted-foreground" /></span>
            )}
            <div className="min-w-0">
              <p className="font-medium">{i.title}</p>
              {!i.key && <p className="text-xs text-amber-400">Não está no Product Feed: sincroniza o site no Product Feed ou adiciona-o numa sheet de custos.</p>}
            </div>
          </div>
        </td>
        {showStore && <td className="whitespace-nowrap px-4 py-3">{i.storeName}</td>}
        <td className="whitespace-nowrap px-4 py-3">{dayShort(i.days[0])}</td>
        <td className="px-4 py-3 text-muted-foreground">
          <span className="font-medium text-foreground">{i.days.length}</span> dia{i.days.length === 1 ? "" : "s"}
          <span className="block text-xs">{i.days.slice(0, 8).map(dayShort).join(", ")}{i.days.length > 8 ? ` e mais ${i.days.length - 8}` : ""}</span>
        </td>
        <td className="px-4 py-3">
          {i.orders.length ? (
            <span className="flex max-w-xs flex-wrap gap-1">
              {i.orders.slice(0, 6).map((o) => <span key={o} className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums">{o}</span>)}
              {i.orders.length > 6 && <span className="text-xs text-muted-foreground">e mais {i.orders.length - 6}</span>}
            </span>
          ) : <span className="text-xs text-muted-foreground" title="Carrega em Shopify → Sincronizar tudo na Profit Sheet para ir buscar as encomendas.">por sincronizar</span>}
        </td>
        <td className="whitespace-nowrap px-4 py-3 text-right">
          {i.cost !== undefined ? (
            <span className="tabular-nums text-emerald-400">{i.cost.toFixed(2).replace(".", ",")} €</span>
          ) : i.key ? (
            <form onSubmit={(e) => { e.preventDefault(); save(i); }} className="flex items-center justify-end gap-1.5">
              <input
                value={drafts[id] ?? ""}
                onChange={(e) => setDrafts((d) => ({ ...d, [id]: e.target.value }))}
                placeholder="Custo €"
                inputMode="decimal"
                className="w-24 rounded-md border border-border bg-background px-2 py-1 text-right text-sm outline-none focus:border-primary"
              />
              <button type="submit" disabled={!drafts[id]} className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-40">Guardar</button>
            </form>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
      </tr>
    );
  };

  const table = (list: Item[], empty: string) => (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b border-border">
            {["Produto", ...(showStore ? ["Loja"] : []), "Última venda", "Vendido em", "Encomendas", "COGS"].map((h, i, a) => (
              <th key={h} className={cn("whitespace-nowrap px-4 py-3 font-medium", i === a.length - 1 && "text-right")}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.map(row)}
          {!list.length && <tr><td colSpan={showStore ? 6 : 5} className="px-4 py-12 text-center text-muted-foreground">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <Link href="/profit-sheet#loja" className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Profit Sheet
        </Link>
        <h1 className="text-2xl font-semibold">COGS em falta</h1>
        <p className="text-muted-foreground">Produtos já vendidos que não tinham custo quando a Profit Sheet foi sincronizada, de todos os dias.</p>
      </div>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
          <span className="font-medium">Sem COGS ({missing.length})</span>
          <Link href={`/product-feed?${new URLSearchParams({ "sem-cogs": missing.map((i) => i.title).join("|") }).toString()}#loja`} className="text-sm text-primary hover:underline">
            Ver no Product Feed
          </Link>
        </div>
        {table(missing, "Não há produtos vendidos sem COGS.")}
      </section>

      {filled.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <button onClick={() => setShowDone((s) => !s)} className="flex w-full items-center justify-between px-5 py-3 text-left">
            <span className="font-medium">Já com COGS ({filled.length})</span>
            <span className="text-sm text-muted-foreground">{showDone ? "Esconder" : "Mostrar"}</span>
          </button>
          {showDone && <div className="border-t border-border">{table(filled, "")}</div>}
          <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
            Estes já têm custo no Product Feed. Para entrarem no lucro desses dias, carrega em Shopify → &quot;Sincronizar tudo&quot; na Profit Sheet.
          </p>
        </section>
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
    </div>
  );
}
