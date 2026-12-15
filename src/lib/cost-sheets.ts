"use client";

// Sheets de custos do Product Feed: leitura, ligação das linhas aos produtos da loja e atualização das cotações.
// Funciona com sheets simples (produto + custo) e com as sheets de encomendas do fornecedor
// (产品名称 = nome do produto, 产品总数 = quantidade, price = custo da linha, 付款时间 = data).
// A parte sem browser está em cost-sheets-core.ts (também usada pela leitura diária no servidor).

import { readStore, readStoreFor, writeStore, writeStoreFor, STORES_KEY, type Store } from "./store";
import { FEED_KEY, type FeedProduct } from "./product-feed";
import {
  COGS_KEY, COSTS_KEY, ORDER_ITEMS_KEY, RECHECK_DAYS, SHEETS_KEY, SITE_KEY, SUPPLIER_REFUNDS_KEY, applySupplierRefunds, cellText, itemsOf, mergeCosts, multiOrderNames, recheckWith,
  type Applied, type CostSheet, type SupplierRefundEntry, type ExtraCosts, type OrderItems, type QuoteChange, type Tab,
} from "./cost-sheets-core";

export * from "./cost-sheets-core";

/** Grava os custos e devolve as cotações que mudaram. */
export function applyCosts(storeId: string, applied: Applied[], titles: Map<string, string>): QuoteChange[] {
  const r = mergeCosts(
    readStoreFor<Record<string, number>>(COGS_KEY, storeId, () => ({})),
    readStoreFor<Record<string, ExtraCosts>>(COSTS_KEY, storeId, () => ({})),
    applied,
    titles,
  );
  writeStoreFor(COGS_KEY, storeId, r.cogs);
  writeStoreFor(COSTS_KEY, storeId, r.costs);
  return r.changes;
}

/** Todas as abas de um ficheiro Excel. */
export async function readXlsxTabs(input: Blob): Promise<Tab[]> {
  const { default: readXlsxFile } = await import("read-excel-file/browser");
  const tabs = await readXlsxFile(input as File);
  return tabs.map((t) => ({ name: t.sheet, data: t.data.map((r) => r.map(cellText)) }));
}

/** Todas as abas de uma Google Sheet partilhada. */
export async function fetchSheetTabs(url: string): Promise<Tab[]> {
  const res = await fetch(`/api/sheets?url=${encodeURIComponent(url)}`);
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Não foi possível ler a sheet.");
  return readXlsxTabs(await res.blob());
}

/** Produtos da loja (site + CSV), para ligar às linhas das sheets. */
export function storeItems(storeId: string) {
  const products = readStoreFor<FeedProduct[]>(FEED_KEY, storeId, () => []);
  const site = readStoreFor<{ data: { products: { handle: string; title: string }[] } | null }>(SITE_KEY, storeId, () => ({ data: null }));
  return { items: itemsOf(products, site), products };
}

/**
 * Produtos e quantidades das encomendas com vários produtos (lidos da Shopify e guardados).
 * Sem a Shopify ligada, devolve só o que já estava guardado.
 */
export async function loadOrderItems(storeId: string, sheet: Pick<CostSheet, "rows" | "mapping" | "header">): Promise<OrderItems> {
  const cache = { ...readStoreFor<OrderItems>(ORDER_ITEMS_KEY, storeId, () => ({})) };
  const need = multiOrderNames(sheet).filter((n) => !cache[n]);
  if (!need.length) return cache;
  try {
    const res = await fetch("/api/shopify/order-items", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ store: storeId, names: need }) });
    const body = (await res.json().catch(() => ({}))) as { items?: OrderItems };
    if (res.ok && body.items && Object.keys(body.items).length) {
      Object.assign(cache, body.items);
      writeStoreFor(ORDER_ITEMS_KEY, storeId, cache);
    }
  } catch {
    // Sem ligação: segue só com o que já havia.
  }
  return cache;
}

/** Volta a ler uma sheet com link e atualiza as cotações da loja. */
export async function recheckSheet(storeId: string, sheet: CostSheet): Promise<CostSheet> {
  const tabs = sheet.url ? await fetchSheetTabs(sheet.url) : null;
  const { items, products } = storeItems(storeId);
  const cogs = readStoreFor<Record<string, number>>(COGS_KEY, storeId, () => ({}));
  const costs = readStoreFor<Record<string, ExtraCosts>>(COSTS_KEY, storeId, () => ({}));
  // Primeiro as linhas novas, para saber que encomendas ir buscar à Shopify.
  const first = recheckWith(sheet, tabs, products, items, cogs, costs);
  const orderItems = await loadOrderItems(storeId, first.sheet);
  const r = recheckWith(sheet, tabs, products, items, cogs, costs, orderItems);
  writeStoreFor(COGS_KEY, storeId, r.cogs);
  writeStoreFor(COSTS_KEY, storeId, r.costs);
  return syncSupplierRefunds(storeId, r.sheet);
}

/** Passa os blocos "refund" da sheet para a Gestão de Contas e devolve a sheet com os ids registados. */
export function syncSupplierRefunds(storeId: string, sheet: CostSheet): CostSheet {
  const r = applySupplierRefunds(readStore<SupplierRefundEntry[]>(SUPPLIER_REFUNDS_KEY, () => []), sheet, storeId);
  if (r.changed) writeStore(SUPPLIER_REFUNDS_KEY, r.entries);
  return r.sheet;
}

let running = false;
/** Em cada loja, lê outra vez as sheets com link que não são lidas há um dia ou mais. */
export async function recheckDueSheets() {
  if (running) return;
  running = true;
  try {
    const stores = readStoreFor<Store[]>(STORES_KEY, "main", () => [{ id: "main", name: "" }]);
    for (const store of stores.length ? stores : [{ id: "main", name: "" }]) {
      const sheets = readStoreFor<CostSheet[]>(SHEETS_KEY, store.id, () => []);
      const due = sheets.filter((s) => s.url && Date.now() - Date.parse(s.checkedAt ?? s.addedAt) >= RECHECK_DAYS * 864e5);
      if (!due.length) continue;
      const updated = new Map<string, CostSheet>();
      for (const s of due) {
        try {
          updated.set(s.id, await recheckSheet(store.id, s));
        } catch {
          // Sem acesso à sheet: tenta outra vez na próxima visita.
        }
      }
      const fresh = readStoreFor<CostSheet[]>(SHEETS_KEY, store.id, () => []);
      writeStoreFor(SHEETS_KEY, store.id, fresh.map((s) => updated.get(s.id) ?? s));
    }
  } finally {
    running = false;
  }
}
