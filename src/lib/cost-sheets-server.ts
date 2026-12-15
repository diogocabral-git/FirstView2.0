import type { SupabaseClient } from "@supabase/supabase-js";
import readXlsxFile from "read-excel-file/node";
import { FEED_KEY, type FeedProduct } from "./product-feed";
import { fetchOrderItems, type ShopifyLinkRow } from "./shopify-sync";
import {
  COGS_KEY, COSTS_KEY, ORDER_ITEMS_KEY, SHEETS_KEY, SITE_KEY, SUPPLIER_REFUNDS_KEY, applySupplierRefunds, cellText, itemsOf, multiOrderNames, recheckWith, sheetExportUrl,
  type CostSheet, type ExtraCosts, type SupplierRefundEntry, type OrderItems, type Tab,
} from "./cost-sheets-core";

// Leitura diária (no servidor, pelo cron) das sheets de custos com link, em todas as lojas.
// Atualiza o Custo do COG / envio / outros do Product Feed, como o botão "Ler outra vez".

const keyFor = (key: string, storeId: string) => (storeId === "main" ? key : key.replace("fv.v2.", `fv.v2.s.${storeId}.`));
const storeOfSheetsKey = (key: string) => (key === SHEETS_KEY ? "main" : key.match(/^fv\.v2\.s\.([^.]+)\.feed\.sheets$/)?.[1] ?? null);

async function readTabs(url: string): Promise<Tab[]> {
  const target = sheetExportUrl(url);
  if (!target) throw new Error("Link inválido.");
  const res = await fetch(target, { redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(30_000) });
  if (!res.ok || (res.headers.get("content-type") ?? "").includes("text/html")) throw new Error("Sheet sem acesso (tem de estar partilhada com o link).");
  const tabs = await readXlsxFile(Buffer.from(await res.arrayBuffer()));
  return tabs.map((t) => ({ name: t.sheet, data: t.data.map((r) => r.map(cellText)) }));
}

export async function recheckAllCostSheets(db: SupabaseClient) {
  const { data: rows, error } = await db.from("user_data").select("user_id, key, value").like("key", "fv.v2.%feed.sheets");
  if (error) throw new Error(error.message);
  const out: { owner: string; store: string; sheets: number; changes: number; errors: string[] }[] = [];
  for (const row of rows ?? []) {
    const store = storeOfSheetsKey(row.key as string);
    const sheets = (Array.isArray(row.value) ? row.value : []) as CostSheet[];
    if (!store || !sheets.some((s) => s.url)) continue;
    const keys = [COGS_KEY, COSTS_KEY, SITE_KEY, FEED_KEY, ORDER_ITEMS_KEY].map((k) => keyFor(k, store));
    const { data: vals } = await db.from("user_data").select("key, value").eq("user_id", row.user_id).in("key", keys);
    const get = (k: string) => (vals ?? []).find((v) => v.key === keyFor(k, store))?.value;
    let cogs = (get(COGS_KEY) ?? {}) as Record<string, number>;
    let costs = (get(COSTS_KEY) ?? {}) as Record<string, ExtraCosts>;
    const products = (Array.isArray(get(FEED_KEY)) ? get(FEED_KEY) : []) as FeedProduct[];
    const items = itemsOf(products, (get(SITE_KEY) ?? null) as never);
    let orderItems = (get(ORDER_ITEMS_KEY) ?? {}) as OrderItems;
    const before = Object.keys(orderItems).length;
    const { data: link } = await db.from("shopify_links").select("*").eq("owner_id", row.user_id).eq("store_id", store).eq("pending", false).maybeSingle();
    const errors: string[] = [];
    let changes = 0;
    const next: CostSheet[] = [];
    for (const s of sheets) {
      if (!s.url) {
        next.push(s);
        continue;
      }
      try {
        const tabs = await readTabs(s.url);
        // Quantidades de cada produto nas encomendas com vários produtos (da Shopify, se estiver ligada).
        const need = multiOrderNames(recheckWith(s, tabs, products, items, cogs, costs).sheet).filter((n) => !orderItems[n]);
        if (link && need.length) {
          orderItems = { ...orderItems, ...(await fetchOrderItems(link as ShopifyLinkRow, db, need).catch(() => ({}))) };
        }
        const r = recheckWith(s, tabs, products, items, cogs, costs, orderItems);
        ({ cogs, costs } = r);
        changes += r.changes.length;
        // Blocos "refund" da sheet → "Refund de fornecedor" na Gestão de Contas (chave global do dono).
        const { data: sr } = await db.from("user_data").select("value").eq("user_id", row.user_id).eq("key", SUPPLIER_REFUNDS_KEY).maybeSingle();
        const synced = applySupplierRefunds((Array.isArray(sr?.value) ? sr.value : []) as SupplierRefundEntry[], r.sheet, store);
        if (synced.changed) {
          const { error: srErr } = await db.from("user_data").upsert({ user_id: row.user_id, key: SUPPLIER_REFUNDS_KEY, value: synced.entries, updated_at: new Date().toISOString() }, { onConflict: "user_id,key" });
          if (srErr) errors.push(srErr.message);
        }
        next.push(synced.sheet);
      } catch (e) {
        errors.push(`${s.name}: ${e instanceof Error ? e.message : e}`);
        next.push(s);
      }
    }
    const now = new Date().toISOString();
    const { error: upErr } = await db.from("user_data").upsert(
      [
        { user_id: row.user_id, key: keyFor(COGS_KEY, store), value: cogs, updated_at: now },
        { user_id: row.user_id, key: keyFor(COSTS_KEY, store), value: costs, updated_at: now },
        { user_id: row.user_id, key: row.key, value: next, updated_at: now },
        ...(Object.keys(orderItems).length !== before ? [{ user_id: row.user_id, key: keyFor(ORDER_ITEMS_KEY, store), value: orderItems, updated_at: now }] : []),
      ],
      { onConflict: "user_id,key" },
    );
    if (upErr) errors.push(upErr.message);
    out.push({ owner: row.user_id as string, store, sheets: sheets.filter((s) => s.url).length, changes, errors });
  }
  return out;
}
