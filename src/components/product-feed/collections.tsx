"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, FileSpreadsheet, Globe, ImageOff, Layers, Loader2, Pencil, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { activeStoreId, useStore } from "@/lib/store";
import type { FeedProduct } from "@/lib/product-feed";
import type { SyncResult } from "@/app/api/shopify/collections/route";
import { fmtMoney, parseNumber } from "@/components/profit-sheet/format";
import { CostSheets, SHEETS_KEY, type CostSheet } from "./cost-sheets";
import { shareByTitle, sameTitleKeys } from "@/lib/cost-sheets-core";

// Coleções da loja selecionada e, dentro de cada uma, os produtos com preço, Custo do COG e BER.

export type Collection = { id: string; name: string; productIds: string[] };

export const COLLECTIONS_KEY = "fv.v2.feed.collections";
export const COGS_KEY = "fv.v2.feed.cogs";
export const SITE_KEY = "fv.v2.feed.site";
const REFRESH_DAYS = 4;
export type SiteSync = { url: string; syncedAt: string | null; data: SyncResult | null };
export const noSite = (): SiteSync => ({ url: "", syncedAt: null, data: null });
export const COSTS_KEY = "fv.v2.feed.costs";
export const VAT_KEY = "fv.v2.feed.vat";
const ALL_PRODUCTS = "__all";
const noCollections = (): Collection[] => [];
const noSheetList = (): CostSheet[] => [];
const noCogs = (): Record<string, number> => ({});
export type ExtraCosts = { shipping?: number; fees?: number; other?: number };
const noCosts = (): Record<string, ExtraCosts> => ({});
export type Vat = { price: number; costs: number };
export const noVat = (): Vat => ({ price: 0, costs: 0 });
const VAT_RATES = [0, 25, 24, 23, 21, 20, 19, 10, 9, 7, 6];

/** Um produto da loja (as variantes da Shopify juntas pelo handle). */
export type Item = { key: string; title: string; image: string; price: number | null; variants: number };

export function groupProducts(products: FeedProduct[]): Item[] {
  const map = new Map<string, Item>();
  for (const p of products) {
    const key = p.itemGroupId || p.id;
    const cur = map.get(key);
    if (!cur) {
      map.set(key, { key, title: p.title, image: p.imageLink, price: p.price, variants: 1 });
    } else {
      cur.variants += 1;
      if (p.price !== null && (cur.price === null || p.price < cur.price)) cur.price = p.price;
      if (!cur.image && p.imageLink) cur.image = p.imageLink;
    }
  }
  return [...map.values()].sort((a, b) => a.title.localeCompare(b.title, "pt"));
}

/** Taxa do Shopify Payments: cobrada por encomenda, sobre o total, com um valor fixo.
 *  Aqui conta como uma encomenda só com este produto (o pior caso: o fixo não é dividido). */
export const FEE_PLAN_KEY = "fv.v2.feed.feeplan";
export type FeePlan = { plan: "basic" | "grow" | "advanced" | "custom"; pct: number; fixed: number };
const FEE_PLANS: { key: FeePlan["plan"]; label: string; pct: number; fixed: number }[] = [
  { key: "basic", label: "Basic · 2% + 0,25", pct: 2, fixed: 0.25 },
  { key: "grow", label: "Grow · 1,7% + 0,25", pct: 1.7, fixed: 0.25 },
  { key: "advanced", label: "Advanced · 1,5% + 0,25", pct: 1.5, fixed: 0.25 },
  { key: "custom", label: "Personalizado", pct: 2, fixed: 0.25 },
];
export const defaultFeePlan = (): FeePlan => ({ plan: "basic", pct: 2, fixed: 0.25 });
/** Plano de taxas a partir do nome do plano Shopify (Basic, Grow/Shopify, Advanced). */
export function planFromShopify(name: string | null): Exclude<FeePlan["plan"], "custom"> | null {
  if (!name) return null;
  if (/basic|starter/i.test(name)) return "basic";
  if (/advanced|plus/i.test(name)) return "advanced";
  if (/grow|^shopify$/i.test(name.trim())) return "grow";
  return null;
}
type ShopInfo = { linked: boolean; currency?: string; plan?: string | null; rate?: number | null };
export const txFee = (price: number | null, p: FeePlan) => (price === null || price <= 0 ? null : Math.round((price * p.pct / 100 + p.fixed) * 100) / 100);

/** Breakeven ROAS (como em breakevenroascalculator.com):
 *  receita sem IVA ÷ (receita sem IVA − custos totais sem IVA).
 *  Custos = COG + envio + outros (sem IVA) + taxa de transação (não tem IVA). */
export function breakevenRoas(price: number | null, cogs: number | undefined, extra: ExtraCosts, vat: Vat, fee: number) {
  if (price === null || cogs === undefined || price <= 0) return null;
  const revenue = price / (1 + vat.price / 100);
  const costs = (cogs + (extra.shipping ?? 0) + (extra.other ?? 0)) / (1 + vat.costs / 100) + fee;
  if (costs >= revenue) return Infinity;
  return revenue / (revenue - costs);
}

/** Abaixo de 1,50 verde · 1,50 a 1,70 amarelo · 1,70 a 2,00 laranja · acima de 2,00 vermelho. */
const berTone = (v: number) => (v < 1.5 ? "text-emerald-400" : v <= 1.7 ? "text-amber-400" : v <= 2 ? "text-orange-400" : "text-red-400");

const fmtPctFee = (v: number) => `${v.toLocaleString("pt-PT", { maximumFractionDigits: 2 })}%`;
const fmtBer = (v: number) => v.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function Collections({ products, onImport }: { products: FeedProduct[]; onImport: () => void }) {
  const [collections, setCollections] = useStore<Collection[]>(COLLECTIONS_KEY, noCollections);
  const [cogs, setCogs] = useStore<Record<string, number>>(COGS_KEY, noCogs);
  const [costs, setCosts] = useStore<Record<string, ExtraCosts>>(COSTS_KEY, noCosts);
  const [vat, setVat] = useStore<Vat>(VAT_KEY, noVat);
  const [feePlan, setFeePlan] = useStore<FeePlan>(FEE_PLAN_KEY, defaultFeePlan);
  const setExtra = (key: string, field: keyof ExtraCosts, v: number | null) =>
    setCosts((prev) => {
      const cur = { ...(prev[key] ?? {}) };
      if (v === null) delete cur[field];
      else cur[field] = v;
      return { ...prev, [key]: cur };
    });
  // Vindo do aviso "COGS em falta" da Profit Sheet: ?sem-cogs=Produto A|Produto B&dia=2026-12-05
  const [missingFrom] = useState(() => {
    if (typeof window === "undefined") return null;
    const sp = new URLSearchParams(window.location.search);
    const names = (sp.get("sem-cogs") ?? "").split("|").map((n) => n.trim()).filter(Boolean);
    return names.length ? { names, day: sp.get("dia") } : null;
  });
  // Vindo dos Alertas BER: ?produto=Nome → abre "Todos os produtos" já pesquisado.
  const [fromProduct] = useState(() => (typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("produto") ?? ""));
  const [missingFilter, setMissingFilter] = useState(missingFrom);
  const [openId, setOpenId] = useState<string | null>(missingFrom || fromProduct ? ALL_PRODUCTS : null);
  const [editing, setEditing] = useState<Collection | "new" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showSheets, setShowSheets] = useState(false);
  const [productQuery, setProductQuery] = useState(fromProduct);
  const [sheetList] = useStore<CostSheet[]>(SHEETS_KEY, noSheetList);
  const sheetCount = sheetList.length;

  const [site, setSite] = useStore<SiteSync>(SITE_KEY, noSite);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [linkInput, setLinkInput] = useState(site.url);
  const [editingLink, setEditingLink] = useState(!site.url);

  // Moeda e plano da loja na Shopify (quando a loja está ligada na Profit Sheet).
  const [shopInfo, setShopInfo] = useState<ShopInfo | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/shopify/shop-info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ store: activeStoreId() }) })
      .then((r) => (r.ok ? (r.json() as Promise<ShopInfo>) : { linked: false }))
      .catch(() => ({ linked: false }))
      .then((info) => alive && setShopInfo(info));
    return () => { alive = false; };
  }, []);
  // As taxas seguem o plano da loja na Shopify (o valor fixo passa para euros), a não ser que estejam em "Personalizado".
  useEffect(() => {
    const plan = planFromShopify(shopInfo?.plan ?? null);
    if (!plan || feePlan.plan === "custom") return;
    const base = FEE_PLANS.find((x) => x.key === plan)!;
    const fixed = Math.round(base.fixed * (shopInfo?.rate ?? 1) * 100) / 100;
    if (feePlan.plan !== plan || feePlan.pct !== base.pct || feePlan.fixed !== fixed) setFeePlan({ plan, pct: base.pct, fixed });
  }, [shopInfo, feePlan, setFeePlan]);

  async function sync(url: string) {
    setSyncing(true);
    setSyncError(null);
    try {
      const cur = shopInfo?.currency ? `&currency=${shopInfo.currency}` : "";
      const res = await fetch(`/api/shopify/collections?store=${encodeURIComponent(url)}${cur}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Não foi possível ler a loja.");
      setSite({ url, syncedAt: new Date().toISOString(), data: body as SyncResult });
      setEditingLink(false);
    } catch (e) {
      setSyncError(e instanceof Error ? e.message : "Não foi possível ler a loja.");
    } finally {
      setSyncing(false);
    }
  }

  // Atualiza sozinho quando passaram 4 dias desde a última leitura.
  const autoTried = useRef(false);
  useEffect(() => {
    if (autoTried.current || !site.url || !shopInfo) return;
    autoTried.current = true;
    const age = site.syncedAt ? Date.now() - Date.parse(site.syncedAt) : Infinity;
    // Lê outra vez se passaram 4 dias ou se os preços ainda não estão em euros.
    if (age > REFRESH_DAYS * 864e5 || !site.data?.currency) void Promise.resolve().then(() => sync(site.url));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site.url, shopInfo]);

  // Produtos do site da loja + os importados por CSV (juntos pelo handle).
  const csvItems = groupProducts(products);
  const merged = new Map(csvItems.map((i) => [i.key, i]));
  for (const p of site.data?.products ?? []) {
    merged.set(p.handle, { key: p.handle, title: p.title, image: p.image, price: p.price, variants: p.variants });
  }
  const items = [...merged.values()].sort((a, b) => a.title.localeCompare(b.title, "pt"));
  // Produtos com o mesmo nome partilham o Custo do COG.
  const cogsShared = shareByTitle(cogs, items);
  const byKey = new Map(items.map((i) => [i.key, i]));
  const siteCollections: (Collection & { fromSite: true })[] = (site.data?.collections ?? []).map((c) => ({
    id: `site:${c.handle}`,
    name: c.title,
    productIds: c.products,
    fromSite: true,
  }));
  const allCollections: (Collection & { fromSite?: boolean })[] = [...siteCollections, ...collections];
  const itemsOf = (c: Collection) => c.productIds.map((k) => byKey.get(k)).filter((i): i is Item => !!i);
  const missing = (list: Item[]) => list.filter((i) => cogsShared[i.key] === undefined).length;

  const open = openId === ALL_PRODUCTS ? { id: ALL_PRODUCTS, name: "Todos os produtos", productIds: items.map((i) => i.key), fromSite: true } : allCollections.find((c) => c.id === openId);

  const form = editing && (
    <CollectionForm
      initial={editing === "new" ? null : editing}
      items={items}
      onCancel={() => setEditing(null)}
      onSave={(c) => {
        setCollections((prev) => (prev.some((p) => p.id === c.id) ? prev.map((p) => (p.id === c.id ? c : p)) : [...prev, c]));
        setEditing(null);
        setOpenId(c.id);
      }}
    />
  );

  if (open) {
    const list = itemsOf(open);
    const q = productQuery.trim().toLowerCase();
    const wanted = missingFilter && open.id === ALL_PRODUCTS ? new Set(missingFilter.names.map((n) => n.toLowerCase().replace(/\s+/g, " ").trim())) : null;
    const byMissing = wanted ? list.filter((i) => wanted.has(i.title.toLowerCase().replace(/\s+/g, " ").trim())) : list;
    const shownItems = q ? byMissing.filter((i) => i.title.toLowerCase().includes(q) || i.key.toLowerCase().includes(q)) : byMissing;
    const notInFeed = wanted ? [...wanted].filter((n) => !list.some((i) => i.title.toLowerCase().replace(/\s+/g, " ").trim() === n)) : [];
    const real = open.id !== ALL_PRODUCTS && !open.fromSite;
    return (
      <div className="space-y-4">
        <button onClick={() => { setOpenId(null); setConfirmDelete(false); setEditing(null); setProductQuery(""); setMissingFilter(null); }} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" /> Coleções
        </button>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">{open.name}</h2>
            <p className="text-sm text-muted-foreground">
              {list.length} {list.length === 1 ? "produto" : "produtos"}
              {missing(list) > 0 && <span className="text-red-400"> · {missing(list)} sem Custo do COG</span>}
            </p>
          </div>
          {real && (
            <div className="flex gap-2">
              <button onClick={() => setEditing(open as Collection)} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-sm hover:bg-muted">
                <Pencil className="size-4" /> Editar coleção
              </button>
              <button aria-label="Apagar coleção" onClick={() => setConfirmDelete(true)} className="rounded-lg border border-border bg-card p-2 text-muted-foreground hover:bg-muted hover:text-red-400">
                <Trash2 className="size-4" />
              </button>
            </div>
          )}
        </div>

        {confirmDelete && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm">
            <span>Apagar a coleção &quot;{open.name}&quot;? Os produtos e os custos ficam guardados.</span>
            <button
              onClick={() => {
                setCollections((prev) => prev.filter((c) => c.id !== open.id));
                setOpenId(null);
                setConfirmDelete(false);
              }}
              className="rounded-lg bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-500"
            >
              Apagar
            </button>
            <button onClick={() => setConfirmDelete(false)} className="rounded-lg px-3 py-1.5 text-muted-foreground hover:bg-muted">Cancelar</button>
          </div>
        )}

        {form}

        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <VatSelect label="IVA incluído no preço" value={vat.price} onChange={(v) => setVat({ ...vat, price: v })} />
          <VatSelect label="IVA incluído nos custos" value={vat.costs} onChange={(v) => setVat({ ...vat, costs: v })} />
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">Taxas Shopify Payments</span>
            <select
              value={feePlan.plan}
              onChange={(e) => {
                const p = FEE_PLANS.find((x) => x.key === e.target.value)!;
                setFeePlan(p.key === "custom" ? { ...feePlan, plan: "custom" } : { plan: p.key, pct: p.pct, fixed: Math.round(p.fixed * (shopInfo?.rate ?? 1) * 100) / 100 });
              }}
              className="rounded-lg border border-border bg-background px-2 py-1.5 text-sm outline-none focus:border-primary"
            >
              {FEE_PLANS.map((p) => (
                <option key={p.key} value={p.key} className="bg-card">
                  {p.key === "custom" ? p.label : `${p.label.split(" · ")[0]} · ${String(p.pct).replace(".", ",")}% + ${String(Math.round(p.fixed * (shopInfo?.rate ?? 1) * 100) / 100).replace(".", ",")} €`}
                </option>
              ))}
            </select>
          </label>
          {shopInfo?.plan && <span className="text-xs text-muted-foreground">Plano da loja na Shopify: <b className="text-foreground">{shopInfo.plan}</b></span>}
          {site.data?.currency && site.data.currency !== "EUR" && (
            <span className="text-xs text-muted-foreground">Preços convertidos de {site.data.currency} para euros (1 {site.data.currency} = {String(site.data.rate ?? "").replace(".", ",")} €)</span>
          )}
          {feePlan.plan === "custom" && (
            <span className="flex items-center gap-1.5">
              <input aria-label="Percentagem da taxa" defaultValue={String(feePlan.pct).replace(".", ",")} onBlur={(e) => { const v = parseNumber(e.target.value); if (v !== null && v >= 0) setFeePlan({ ...feePlan, pct: v }); }} className="w-16 rounded-lg border border-border bg-background px-2 py-1.5 text-right text-sm" />
              <span className="text-muted-foreground">% +</span>
              <input aria-label="Valor fixo por encomenda" defaultValue={String(feePlan.fixed).replace(".", ",")} onBlur={(e) => { const v = parseNumber(e.target.value); if (v !== null && v >= 0) setFeePlan({ ...feePlan, fixed: v }); }} className="w-16 rounded-lg border border-border bg-background px-2 py-1.5 text-right text-sm" />
            </span>
          )}
          <span className="text-xs text-muted-foreground">Para não contar com o IVA, deixa os dois em &quot;Sem IVA&quot;.</span>
        </div>

        {wanted && missingFilter && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
            <div>
              <p className="font-medium text-amber-300">
                {missingFilter.names.length === 1 ? "1 produto vendido" : `${missingFilter.names.length} produtos vendidos`}
                {missingFilter.day ? ` a ${new Date(`${missingFilter.day}T12:00:00Z`).toLocaleDateString("pt-PT")}` : ""} sem Custo do COG
              </p>
              <p className="text-xs text-muted-foreground">
                Preenche o Custo do COG e carrega em Sincronizar na Profit Sheet para o COGS desse dia ficar completo.
                {notInFeed.length > 0 && ` Não estão nesta lista (o nome na encomenda é diferente do da loja): ${notInFeed.join(", ")}.`}
              </p>
            </div>
            <button onClick={() => setMissingFilter(null)} className="rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-muted">Ver todos os produtos</button>
          </div>
        )}

        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={productQuery}
            onChange={(e) => setProductQuery(e.target.value)}
            placeholder="Procurar produto pelo nome"
            aria-label="Procurar produto"
            className="w-full rounded-lg border border-border bg-card py-2 pl-9 pr-3 text-sm outline-none focus:border-primary"
          />
          {q && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{shownItems.length} de {list.length}</span>}
        </div>

        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[1000px] text-sm">
            <thead className="text-muted-foreground">
              <tr className="border-b border-border">
                <th className="px-4 py-2.5 text-left font-medium">Produto</th>
                <th className="px-3 py-2.5 text-right font-medium">Preço</th>
                <th className="w-32 px-2 py-2.5 text-left font-medium">Custo do COG</th>
                <th className="w-28 px-2 py-2.5 text-left font-medium">Envio</th>
                <th className="w-28 px-3 py-2.5 text-left font-medium" title="Taxa do Shopify Payments: % do preço + valor fixo por encomenda">Taxa Shopify</th>
                <th className="w-28 px-2 py-2.5 text-left font-medium">Outros</th>
                <th className="px-3 py-2.5 text-right font-medium">Custo total</th>
                <th className="px-4 py-2.5 text-right font-medium" title="Breakeven ROAS: receita ÷ (receita − custos totais), sem IVA">BER</th>
              </tr>
            </thead>
            <tbody>
              {list.length > 0 && shownItems.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">Nenhum produto com &quot;{productQuery.trim()}&quot; no nome.</td>
                </tr>
              )}
              {list.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">
                    {real ? <>Esta coleção ainda não tem produtos. <button onClick={() => setEditing(open as Collection)} className="text-primary hover:underline">Escolher produtos</button></> : "Ainda não há produtos nesta loja."}
                  </td>
                </tr>
              )}
              {shownItems.map((i) => {
                const cost = cogsShared[i.key];
                const extra = costs[i.key] ?? {};
                const fee = txFee(i.price, feePlan);
                const ber = breakevenRoas(i.price, cost, extra, vat, fee ?? 0);
                const total = cost === undefined ? null : cost + (extra.shipping ?? 0) + (fee ?? 0) + (extra.other ?? 0);
                return (
                  <tr key={i.key} className="border-b border-border align-top last:border-0">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        {i.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={i.image} alt="" className="size-10 shrink-0 rounded-md bg-muted object-cover" />
                        ) : (
                          <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted"><ImageOff className="size-4 text-muted-foreground" /></span>
                        )}
                        <div className="min-w-0">
                          <p className="line-clamp-2">{i.title || <span className="text-muted-foreground">Sem nome</span>}</p>
                          {i.variants > 1 && <p className="text-xs text-muted-foreground">{i.variants} variantes</p>}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{i.price === null ? "—" : fmtMoney(i.price)}</td>
                    <td className="px-2 py-3">
                      <MoneyInput
                        required
                        label="Custo do COG"
                        value={cost}
                        onChange={(v) =>
                          setCogs((prev) => {
                            const next = { ...prev };
                            for (const k of sameTitleKeys(i.key, items)) {
                              if (v === null) delete next[k];
                              else next[k] = v;
                            }
                            return next;
                          })
                        }
                      />
                      {cost === undefined && <p className="mt-1 text-xs text-red-400">Preenche o Custo do COG</p>}
                    </td>
                    <td className="px-2 py-3"><MoneyInput label="Envio" value={extra.shipping} onChange={(v) => setExtra(i.key, "shipping", v)} /></td>
                    <td className="px-3 py-3 tabular-nums text-muted-foreground" title={`${fmtPctFee(feePlan.pct)} do preço + ${fmtMoney(feePlan.fixed)} por encomenda`}>{fee === null ? "—" : fmtMoney(fee)}</td>
                    <td className="px-2 py-3"><MoneyInput label="Outros custos" value={extra.other} onChange={(v) => setExtra(i.key, "other", v)} /></td>
                    <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{total === null ? "" : fmtMoney(total)}</td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums">
                      {ber === null ? "" : ber === Infinity ? <span className="text-red-400">Sem margem</span> : <span className={berTone(ber)}>{fmtBer(ber)}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          BER (breakeven ROAS) = receita ÷ (receita − custos totais), com o IVA retirado conforme escolhido acima. Custos totais = COG + envio + taxa Shopify + outros. A taxa é a de uma encomenda só com este produto: com mais artigos na encomenda, o valor fixo divide-se e o custo por produto desce.
          Abaixo deste ROAS o produto dá prejuízo nos anúncios.
        </p>
      </div>
    );
  }

  const allMissing = missing(items);
  const host = site.url.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4">
        {editingLink ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (linkInput.trim()) void sync(linkInput.trim());
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <Globe className="size-4 text-muted-foreground" />
            <span className="text-sm text-muted-foreground">Link da loja</span>
            <input autoFocus value={linkInput} onChange={(e) => setLinkInput(e.target.value)} placeholder="ex.: gracewindsor.uk" className="w-64 max-w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm outline-none focus:border-primary" />
            <button disabled={!linkInput.trim() || syncing} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50">
              {syncing && <Loader2 className="size-4 animate-spin" />} {syncing ? "A ler a loja…" : "Ir buscar coleções"}
            </button>
            {site.url && <button type="button" onClick={() => { setEditingLink(false); setLinkInput(site.url); }} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>}
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            <Globe className="size-4 text-muted-foreground" />
            <a href={`https://${host}`} target="_blank" rel="noreferrer" className="font-medium hover:text-primary">{host}</a>
            <span className="text-muted-foreground">
              {syncing ? "A atualizar…" : site.syncedAt ? `Atualizado a ${new Date(site.syncedAt).toLocaleDateString("pt-PT")} · atualiza sozinho de ${REFRESH_DAYS} em ${REFRESH_DAYS} dias` : "Ainda não lido"}
            </span>
            <div className="ml-auto flex gap-2">
              <button onClick={() => void sync(site.url)} disabled={syncing} className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 hover:bg-muted disabled:opacity-50">
                <RefreshCw className={cn("size-3.5", syncing && "animate-spin")} /> Atualizar agora
              </button>
              <button onClick={() => setEditingLink(true)} className="rounded-lg px-2.5 py-1.5 text-muted-foreground hover:bg-muted">Mudar link</button>
            </div>
          </div>
        )}
        {syncError && <p className="mt-2 text-sm text-red-400">{syncError}</p>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Coleções</h2>
        {items.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setShowSheets((v) => !v)} className={cn("flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium", showSheets ? "border-primary bg-primary/10" : "border-border bg-card hover:bg-muted")}>
              <FileSpreadsheet className="size-4" /> Sheets de custos{sheetCount ? ` (${sheetCount})` : ""}
            </button>
            <button onClick={() => setEditing("new")} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-muted">
              <Plus className="size-4" /> Coleção própria
            </button>
          </div>
        )}
      </div>

      {showSheets && items.length > 0 && <CostSheets items={items} products={products} onClose={() => setShowSheets(false)} />}

      {form}

      {!items.length ? (
        <div className="rounded-xl border border-dashed border-border bg-card py-16 text-center text-muted-foreground">
          {syncing ? "A ler as coleções da loja…" : <>Põe o link da loja acima para ir buscar as coleções e os produtos. Também podes <button onClick={onImport} className="text-primary hover:underline">importar o CSV da Shopify</button>.</>}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <CollectionCard name="Todos os produtos" count={items.length} missing={allMissing} muted onClick={() => setOpenId(ALL_PRODUCTS)} />
          {allCollections.map((c) => {
            const list = itemsOf(c);
            return <CollectionCard key={c.id} name={c.name} count={list.length} missing={missing(list)} onClick={() => setOpenId(c.id)} />;
          })}
        </div>
      )}
    </div>
  );
}

function CollectionCard({ name, count, missing, muted, onClick }: { name: string; count: number; missing: number; muted?: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex min-h-28 flex-col justify-between rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/50">
      <div className="flex items-center gap-3">
        <span className={cn("flex size-9 items-center justify-center rounded-lg", muted ? "bg-muted text-muted-foreground" : "bg-primary/15 text-primary")}><Layers className="size-4" /></span>
        <p className="font-semibold">{name}</p>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">
        {count} {count === 1 ? "produto" : "produtos"}
        {missing > 0 && <span className="text-red-400"> · {missing} sem Custo do COG</span>}
      </p>
    </button>
  );
}

function VatSelect({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-2">
      <span className="text-muted-foreground">{label}</span>
      <select value={value} onChange={(e) => onChange(Number(e.target.value))} className="rounded-lg border border-border bg-background px-2 py-1.5 text-sm outline-none focus:border-primary">
        {VAT_RATES.map((r) => <option key={r} value={r} className="bg-card">{r === 0 ? "Sem IVA" : `${r}%`}</option>)}
      </select>
    </label>
  );
}

function MoneyInput({ value, onChange, required, label }: { value: number | undefined; onChange: (v: number | null) => void; required?: boolean; label: string }) {
  const [text, setText] = useState(value === undefined ? "" : String(value).replace(".", ","));
  return (
    <div className="relative">
      <input
        aria-label={label}
        inputMode="decimal"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const v = text.trim() ? parseNumber(text) : null;
          onChange(v);
          setText(v === null ? "" : String(v).replace(".", ","));
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className={cn(
          "w-full rounded-lg border bg-background py-1.5 pl-2.5 pr-6 text-right text-sm tabular-nums outline-none focus:border-primary",
          required && value === undefined ? "border-red-500/50" : "border-border",
        )}
      />
      <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">€</span>
    </div>
  );
}

function CollectionForm({ initial, items, onSave, onCancel }: { initial: Collection | null; items: Item[]; onSave: (c: Collection) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [picked, setPicked] = useState<Set<string>>(new Set(initial?.productIds ?? []));
  const [query, setQuery] = useState("");
  const shown = items.filter((i) => !query || i.title.toLowerCase().includes(query.toLowerCase()));
  const toggle = (k: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        onSave({ id: initial?.id ?? `col${Date.now().toString(36)}`, name: name.trim(), productIds: items.map((i) => i.key).filter((k) => picked.has(k)) });
      }}
      className="space-y-4 rounded-xl border border-border bg-card p-5"
    >
      <h3 className="font-semibold">{initial ? "Editar coleção" : "Nova coleção"}</h3>
      <label className="flex max-w-md flex-col gap-1 text-sm">
        <span className="text-muted-foreground">Nome da coleção *</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Vestidos" className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary" />
      </label>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">Produtos ({picked.size} escolhidos)</p>
          <label className="flex items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm">
            <Search className="size-4 text-muted-foreground" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Procurar produto" className="w-36 bg-transparent outline-none" />
          </label>
        </div>
        <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {shown.map((i) => (
            <label key={i.key} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted">
              <input type="checkbox" checked={picked.has(i.key)} onChange={() => toggle(i.key)} className="size-4 accent-[var(--color-primary)]" />
              <span className="min-w-0 flex-1 truncate">{i.title || i.key}</span>
              <span className="tabular-nums text-muted-foreground">{i.price === null ? "" : fmtMoney(i.price)}</span>
            </label>
          ))}
          {shown.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted-foreground">Nenhum produto encontrado.</p>}
        </div>
      </div>
      <div className="flex gap-2">
        <button disabled={!name.trim()} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Guardar</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </form>
  );
}
