import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { shopifyAccess } from "@/lib/shopify-auth";
import { lastFullDay, syncLink, type ShopifyLinkRow } from "@/lib/shopify-sync";

// "Sincronizar agora": lê os dias pedidos na Shopify (só leitura) e grava-os na Profit Sheet.

export const maxDuration = 60;

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store?: string; from?: string; to?: string; plan?: boolean };
  const a = await shopifyAccess(body.store ?? null);
  if ("error" in a) return a.error;
  const { data: link } = await a.db.from("shopify_links").select("*").eq("owner_id", a.ownerId).eq("store_id", a.storeId).maybeSingle();
  if (!link) return NextResponse.json({ error: "Esta loja ainda não está ligada à Shopify." }, { status: 404 });

  // Só dias completos: hoje fica de fora (é preenchido às 00:10 de amanhã).
  const last = lastFullDay((link as ShopifyLinkRow).timezone);
  // "Sincronizar tudo": devolve o período a atualizar (do primeiro dia com dados até ontem).
  if (body.plan) return NextResponse.json({ from: await firstFilledDay(a.db, a.ownerId, a.storeId, last), to: last });
  let from = isDate(body.from) ? body.from : last.slice(0, 8) + "01";
  let to = isDate(body.to) && body.to < last ? body.to : last;
  if (from > last) return NextResponse.json({ error: "Este período ainda não tem dias completos. Cada dia é preenchido às 00:10 do dia seguinte." }, { status: 400 });
  if (from > to) [from, to] = [to, from];
  // No máximo ~1 ano por pedido.
  const min = new Date(Date.parse(`${to}T12:00:00Z`) - 366 * 86_400_000).toISOString().slice(0, 10);
  if (from < min) from = min;

  try {
    const r = await syncLink(a.db, link as ShopifyLinkRow, from, to);
    return NextResponse.json({ from, to, source: r.source, sessions: r.sessions, converted: r.converted, cogs: r.cogs, days: r.days });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "A sincronização falhou." }, { status: 502 });
  }
}

/** Primeiro dia com valores na Profit Sheet desta loja (ou o 1.º dia do mês, se ainda não houver nada). */
async function firstFilledDay(db: SupabaseClient, ownerId: string, storeId: string, last: string) {
  const prefix = storeId === "main" ? "fv.v2.ps." : `fv.v2.s.${storeId}.ps.`;
  const { data } = await db.from("user_data").select("key, value").eq("user_id", ownerId).like("key", `${prefix}____-__`);
  let first: string | null = null;
  for (const row of data ?? []) {
    for (const d of Array.isArray(row.value) ? (row.value as Record<string, unknown>[]) : []) {
      const date = String(d.date ?? "");
      const filled = ["gross", "orders", "reversals", "cogs", "sessions"].some((k) => d[k] !== null && d[k] !== undefined);
      if (filled && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= last && (!first || date < first)) first = date;
    }
  }
  return first ?? last.slice(0, 8) + "01";
}
