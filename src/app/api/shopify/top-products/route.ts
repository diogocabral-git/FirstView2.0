import { NextResponse } from "next/server";
import { shopifyAccess } from "@/lib/shopify-auth";
import { fetchTopProducts, type ShopifyLinkRow } from "@/lib/shopify-sync";

// Produtos mais vendidos num dia ou semana (Daily e Week Reports). Só leitura na Shopify.

export const maxDuration = 60;
const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store?: string; from?: unknown; to?: unknown; page?: unknown };
  const page = body.page === "/week-reports" ? "/week-reports" : "/daily-reports";
  const a = await shopifyAccess(body.store ?? null, page);
  if ("error" in a) return a.error;
  if (!isDay(body.from) || !isDay(body.to) || body.from > body.to) return NextResponse.json({ error: "Período inválido." }, { status: 400 });
  const { data: link } = await a.db.from("shopify_links").select("*").eq("owner_id", a.ownerId).eq("store_id", a.storeId).maybeSingle();
  if (!link || (link as ShopifyLinkRow).pending) return NextResponse.json({ products: [], linked: false });
  try {
    return NextResponse.json({ ...(await fetchTopProducts(link as ShopifyLinkRow, a.db, body.from, body.to)), linked: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível ler as vendas." }, { status: 502 });
  }
}
