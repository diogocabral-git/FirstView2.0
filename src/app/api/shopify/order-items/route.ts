import { NextResponse } from "next/server";
import { shopifyAccess } from "@/lib/shopify-auth";
import { fetchOrderItems, type ShopifyLinkRow } from "@/lib/shopify-sync";

// Produtos e quantidades das encomendas referidas nas sheets de custos (só leitura na Shopify).

export const maxDuration = 60;

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store?: string; names?: unknown };
  const a = await shopifyAccess(body.store ?? null, "/product-feed");
  if ("error" in a) return a.error;
  const names = (Array.isArray(body.names) ? body.names : []).filter((n): n is string => typeof n === "string" && /^#\S{1,40}$/.test(n)).slice(0, 1000);
  const { data: link } = await a.db.from("shopify_links").select("*").eq("owner_id", a.ownerId).eq("store_id", a.storeId).maybeSingle();
  if (!link || (link as ShopifyLinkRow).pending) return NextResponse.json({ items: {}, linked: false });
  try {
    return NextResponse.json({ items: await fetchOrderItems(link as ShopifyLinkRow, a.db, names), linked: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível ler as encomendas." }, { status: 502 });
  }
}
