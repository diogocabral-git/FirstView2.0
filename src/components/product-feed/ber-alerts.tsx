"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronDown, ImageOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { ACTIVE_STORE_KEY, readStoreFor, setActiveStore, useMounted, useStore, type Store } from "@/lib/store";
import { goHash, subscribeHash } from "@/components/cases/case-tracker";
import { FEED_KEY, type FeedProduct } from "@/lib/product-feed";
import { fmtMoney } from "@/components/profit-sheet/format";
import { StoreCards, domainOf, useStores, type CardData } from "@/components/cases/store-overview";
import {
  COGS_KEY, COLLECTIONS_KEY, COSTS_KEY, SITE_KEY, VAT_KEY,
  breakevenRoas, groupProducts, noSite, noVat,
  type Collection, type ExtraCosts, type Item, type SiteSync, type Vat,
} from "./collections";
import { shareByTitle } from "@/lib/cost-sheets-core";

// Alertas BER: em cada loja, os produtos com Breakeven ROAS fora do ideal (1,50 a 1,70),
// agrupados pela coleção a que pertencem. O BER é calculado como no Product Feed.

export const BER_MIN = 1.5;
export const BER_MAX = 1.7;
export const BER_HIGH = 2;

/** below: abaixo de 1,50 · above: entre 1,70 e 2,00 · high: acima de 2,00 */
type Side = "high" | "above" | "below";
export type BerRow = { item: Item; ber: number; side: Side; total: number; collections: string[] };
export type StoreBer = { store: Store; rows: BerRow[]; high: number; above: number; below: number; noCost: number; checked: number };

const NO_COLLECTION = "Sem coleção";

/** Produtos de uma loja com BER fora do intervalo ideal. */
export function storeBer(store: Store): StoreBer {
  const products = readStoreFor<FeedProduct[]>(FEED_KEY, store.id, () => []);
  const site = readStoreFor<SiteSync>(SITE_KEY, store.id, noSite);
  const own = readStoreFor<Collection[]>(COLLECTIONS_KEY, store.id, () => []);
  const cogs = readStoreFor<Record<string, number>>(COGS_KEY, store.id, () => ({}));
  const costs = readStoreFor<Record<string, ExtraCosts>>(COSTS_KEY, store.id, () => ({}));
  const vat = readStoreFor<Vat>(VAT_KEY, store.id, noVat);

  // Mesmos produtos do Product Feed: CSV + site, juntos pelo handle.
  const merged = new Map(groupProducts(products).map((i) => [i.key, i]));
  for (const p of site.data?.products ?? []) merged.set(p.handle, { key: p.handle, title: p.title, image: p.image, price: p.price, variants: p.variants });

  const cogsShared = shareByTitle(cogs, [...merged.values()]);

  const inCollections = new Map<string, string[]>();
  for (const c of [...(site.data?.collections ?? []).map((c) => ({ name: c.title, productIds: c.products })), ...own]) {
    for (const k of c.productIds) inCollections.set(k, [...(inCollections.get(k) ?? []), c.name]);
  }

  const rows: BerRow[] = [];
  let noCost = 0;
  let checked = 0;
  for (const item of merged.values()) {
    const cost = cogsShared[item.key];
    if (item.price === null || item.price <= 0) continue;
    if (cost === undefined) {
      noCost++;
      continue;
    }
    checked++;
    const extra = costs[item.key] ?? {};
    const ber = breakevenRoas(item.price, cost, extra, vat);
    if (ber === null) continue;
    const r = Math.round(ber * 100) / 100;
    if (r >= BER_MIN && r <= BER_MAX) continue;
    rows.push({
      item,
      ber,
      side: r > BER_HIGH ? "high" : r > BER_MAX ? "above" : "below",
      total: cost + (extra.shipping ?? 0) + (extra.other ?? 0),
      collections: [...new Set(inCollections.get(item.key) ?? [])],
    });
  }
  rows.sort((a, b) => b.ber - a.ber);
  return {
    store,
    rows,
    high: rows.filter((r) => r.side === "high").length,
    above: rows.filter((r) => r.side === "above").length,
    below: rows.filter((r) => r.side === "below").length,
    noCost,
    checked,
  };
}

const fmtBer = (v: number) => (Number.isFinite(v) ? v.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "∞");
const SIDE: Record<Side, { label: string; text: string; badge: string }> = {
  high: { label: `Acima de ${fmtBer(BER_HIGH)}`, text: "text-red-400", badge: "bg-red-500/15 text-red-400" },
  above: { label: `${fmtBer(BER_MAX)} a ${fmtBer(BER_HIGH)}`, text: "text-orange-400", badge: "bg-orange-500/15 text-orange-400" },
  below: { label: `Abaixo de ${fmtBer(BER_MIN)}`, text: "text-sky-400", badge: "bg-sky-500/15 text-sky-400" },
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Número no menu: quantos produtos estão fora do ideal em todas as lojas. */
export function BerBadge() {
  return useMounted() ? <BadgeCount /> : null;
}

function BadgeCount() {
  const { tick, stores } = useStores();
  const count = useMemo(() => {
    void tick;
    // O alerta só conta BERs acima de 1,70; os abaixo de 1,50 aparecem na lista mas não alertam.
    return stores.reduce((n, s) => n + storeBer(s).rows.filter((r) => r.side !== "below").length, 0);
  }, [tick, stores]);
  if (!count) return null;
  return <span className="ml-auto rounded-full bg-amber-500/20 px-1.5 text-xs font-medium tabular-nums text-amber-400">{count}</span>;
}

export function BerAlerts() {
  const mounted = useMounted();
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return <Inner />;
}

function Inner() {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  return hash === "loja" ? <OneStore /> : <Overview />;
}

/** Primeiro ecrã: um cartão por loja com os produtos fora do ideal. */
function Overview() {
  const { tick, stores } = useStores();
  const cards = useMemo<CardData[]>(() => {
    void tick;
    return stores.map((store) => {
      const d = storeBer(store);
      const site = readStoreFor<SiteSync>(SITE_KEY, store.id, noSite);
      const ok = d.checked - d.rows.length;
      const alerts = d.rows.filter((r) => r.side !== "below").length;
      return {
        store,
        domain: domainOf(site.url || ""),
        badge: alerts ? `${plural(alerts, "produto acima de 1,70", "produtos acima de 1,70")}` : undefined,
        bigLabel: "Fora do ideal",
        big: String(d.rows.length),
        sub: d.checked ? `em ${plural(d.checked, "produto com custo", "produtos com custo")}` : "Ainda não há produtos com Custo do COG",
        cells: [
          { label: `Acima de ${fmtBer(BER_HIGH)}`, value: String(d.high), tone: d.high ? "destructive" : undefined },
          { label: `${fmtBer(BER_MAX)} a ${fmtBer(BER_HIGH)}`, value: String(d.above), tone: d.above ? "warning" : undefined },
          { label: `Abaixo de ${fmtBer(BER_MIN)}`, value: String(d.below), tone: d.below ? "primary" : undefined },
          { label: "No ideal", value: String(ok), tone: ok ? "success" : undefined },
          { label: "Sem Custo do COG", value: String(d.noCost), tone: d.noCost ? "warning" : undefined },
          { label: "Coleções afetadas", value: String(new Set(d.rows.flatMap((r) => (r.collections.length ? r.collections : [NO_COLLECTION]))).size) },
        ],
      };
    });
  }, [tick, stores]);
  return (
    <StoreCards
      title="Alertas BER"
      subtitle={`Produtos com Breakeven ROAS fora do ideal (${fmtBer(BER_MIN)} a ${fmtBer(BER_MAX)}). Escolhe uma loja.`}
      cta="Ver alertas"
      cards={cards}
    />
  );
}

/** Alertas da loja escolhida, por coleção. */
function OneStore() {
  const { tick, stores } = useStores();
  const [active] = useStore<string>(ACTIVE_STORE_KEY, () => "main");
  const store = stores.find((s) => s.id === active) ?? stores[0];
  const [filter, setFilter] = useState<"all" | Side>("all");
  const data = useMemo(() => {
    void tick;
    return storeBer(store);
  }, [tick, store]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/ber-alerts" onClick={(e) => { e.preventDefault(); goHash(""); }} className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Lojas
          </Link>
          <h1 className="text-2xl font-semibold">Alertas BER <span className="text-muted-foreground">· {store.name}</span></h1>
          <p className="text-muted-foreground">
            Produtos com Breakeven ROAS fora do ideal ({fmtBer(BER_MIN)} a {fmtBer(BER_MAX)}), por coleção.
          </p>
        </div>
        <div className="flex rounded-lg border border-border bg-card p-0.5 text-sm">
          {([
            ["all", `Todos (${data.rows.length})`],
            ["high", `Acima de ${fmtBer(BER_HIGH)} (${data.high})`],
            ["above", `${fmtBer(BER_MAX)} a ${fmtBer(BER_HIGH)} (${data.above})`],
            ["below", `Abaixo de ${fmtBer(BER_MIN)} (${data.below})`],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={cn("rounded-md px-3 py-1.5", filter === k ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <StoreSection data={data} filter={filter} />
    </div>
  );
}

function StoreSection({ data, filter }: { data: StoreBer; filter: "all" | Side }) {
  const [open, setOpen] = useState(true);
  const rows = data.rows.filter((r) => filter === "all" || r.side === filter);
  // Um produto aparece em cada coleção a que pertence.
  const groups = new Map<string, BerRow[]>();
  for (const r of rows) for (const c of r.collections.length ? r.collections : [NO_COLLECTION]) groups.set(c, [...(groups.get(c) ?? []), r]);
  const ordered = [...groups].sort(([a, ra], [b, rb]) => (a === NO_COLLECTION ? 1 : b === NO_COLLECTION ? -1 : rb.length - ra.length || a.localeCompare(b, "pt")));

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <button onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center justify-between gap-3 p-5 text-left">
        <div>
          <div className="text-lg font-semibold">{data.store.name || "Loja"}</div>
          <div className="text-sm text-muted-foreground">
            {data.rows.length
              ? `${plural(data.rows.length, "produto fora do ideal", "produtos fora do ideal")} em ${plural(data.checked, "produto com custo", "produtos com custo")}`
              : data.checked
                ? data.checked === 1 ? `O produto com custo está entre ${fmtBer(BER_MIN)} e ${fmtBer(BER_MAX)}` : `Todos os ${data.checked} produtos com custo estão entre ${fmtBer(BER_MIN)} e ${fmtBer(BER_MAX)}`
                : "Ainda não há produtos com Custo do COG"}
            {data.noCost > 0 && <span className="text-amber-400"> · {plural(data.noCost, "sem Custo do COG", "sem Custo do COG")}</span>}
          </div>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="rounded-md bg-red-500/15 px-2.5 py-1 font-medium text-red-400">{data.high} acima de {fmtBer(BER_HIGH)}</span>
          <span className="rounded-md bg-orange-500/15 px-2.5 py-1 font-medium text-orange-400">{data.above} entre {fmtBer(BER_MAX)} e {fmtBer(BER_HIGH)}</span>
          <span className="rounded-md bg-sky-500/15 px-2.5 py-1 font-medium text-sky-400">{data.below} abaixo de {fmtBer(BER_MIN)}</span>
          <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
        </div>
      </button>

      {open && rows.length > 0 && (
        <div className="space-y-4 border-t border-border p-5">
          {ordered.map(([name, list]) => (
            <div key={name}>
              <div className="mb-2 flex items-baseline gap-2">
                <h3 className="font-medium">{name}</h3>
                <span className="text-sm text-muted-foreground">{plural(list.length, "produto", "produtos")}</span>
              </div>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[640px] table-fixed text-sm">
                  <thead className="text-muted-foreground">
                    <tr className="border-b border-border">
                      <th className="px-3 py-2 text-left font-medium">Produto</th>
                      <th className="w-28 px-3 py-2 text-right font-medium">Preço</th>
                      <th className="w-32 px-3 py-2 text-right font-medium">Custo total</th>
                      <th className="w-24 px-3 py-2 text-right font-medium">BER</th>
                      <th className="w-36 px-3 py-2 text-right font-medium">Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((r) => (
                      <tr key={r.item.key} className="border-b border-border last:border-0">
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-3">
                            {r.item.image ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={r.item.image} alt="" className="size-8 shrink-0 rounded bg-muted object-cover" />
                            ) : (
                              <span className="flex size-8 shrink-0 items-center justify-center rounded bg-muted"><ImageOff className="size-3.5 text-muted-foreground" /></span>
                            )}
                            <a
                              href={`/product-feed?${new URLSearchParams({ produto: r.item.title }).toString()}#loja`}
                              onClick={() => setActiveStore(data.store.id)}
                              className="line-clamp-2 hover:text-primary hover:underline"
                              title="Abrir no Product Feed"
                            >
                              {r.item.title}
                            </a>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(r.item.price ?? 0)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(r.total)}</td>
                        <td className={cn("px-3 py-2 text-right font-semibold tabular-nums", SIDE[r.side].text)}>{fmtBer(r.ber)}</td>
                        <td className="px-3 py-2 text-right">
                          <span className={cn("rounded-md px-2 py-0.5 text-xs font-medium", SIDE[r.side].badge)}>{SIDE[r.side].label}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          <div className="text-right">
            <Link
              href="/product-feed#loja"
              onClick={() => setActiveStore(data.store.id)}
              className="text-sm font-medium text-primary hover:underline"
            >
              Corrigir custos no Product Feed →
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}
