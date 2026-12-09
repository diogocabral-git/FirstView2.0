"use client";

// Sheets de custos do Product Feed: leitura, ligação das linhas aos produtos da loja e atualização das cotações.
// Funciona com sheets simples (produto + custo) e com as sheets de encomendas do fornecedor
// (产品名称 = nome do produto, 产品总数 = quantidade, price = custo da linha, 付款时间 = data).
// A parte sem browser está em cost-sheets-core.ts (também usada pela leitura diária no servidor).

import { readStoreFor, writeStoreFor, STORES_KEY, type Store } from "./store";
import { FEED_KEY, type FeedProduct } from "./product-feed";
import {
  COGS_KEY, COSTS_KEY, RECHECK_DAYS, SHEETS_KEY, SITE_KEY, cellText, itemsOf, mergeCosts, recheckWith,
  type Applied, type CostSheet, type ExtraCosts, type QuoteChange, type Tab,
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

/** Volta a ler uma sheet com link e atualiza as cotações da loja. */
export async function recheckSheet(storeId: string, sheet: CostSheet): Promise<CostSheet> {
  const tabs = sheet.url ? await fetchSheetTabs(sheet.url) : null;
  const { items, products } = storeItems(storeId);
  const r = recheckWith(
    sheet, tabs, products, items,
    readStoreFor<Record<string, number>>(COGS_KEY, storeId, () => ({})),
    readStoreFor<Record<string, ExtraCosts>>(COSTS_KEY, storeId, () => ({})),
  );
  writeStoreFor(COGS_KEY, storeId, r.cogs);
  writeStoreFor(COSTS_KEY, storeId, r.costs);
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
