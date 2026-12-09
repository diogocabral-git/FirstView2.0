import { NextResponse } from "next/server";
import { shopifyAccess } from "@/lib/shopify-auth";
import { fetchRefundDetails, type ShopifyLinkRow } from "@/lib/shopify-sync";

// Reembolsos feitos aos clientes num período, com os produtos (só leitura na Shopify).

export const maxDuration = 60;

const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store?: string; from?: unknown; to?: unknown };
  const a = await shopifyAccess(body.store ?? null, "/refunds");
  if ("error" in a) return a.error;
  if (!isDay(body.from) || !isDay(body.to) || body.from > body.to) return NextResponse.json({ error: "Período inválido." }, { status: 400 });
  const { data: link } = await a.db.from("shopify_links").select("*").eq("owner_id", a.ownerId).eq("store_id", a.storeId).maybeSingle();
  if (!link || (link as ShopifyLinkRow).pending) return NextResponse.json({ refunds: [], currency: null, linked: false });
  try {
    return NextResponse.json({ ...(await fetchRefundDetails(link as ShopifyLinkRow, a.db, body.from, body.to)), linked: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível ler os reembolsos." }, { status: 502 });
  }
}
