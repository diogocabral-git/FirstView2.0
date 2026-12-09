import { NextResponse } from "next/server";
import { shopifyAccess } from "@/lib/shopify-auth";
import { fetchShopInfo, type ShopifyLinkRow } from "@/lib/shopify-sync";

// Moeda e plano Shopify da loja (para as taxas e a conversão de preços no Product Feed). Só leitura.

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store?: string };
  const a = await shopifyAccess(body.store ?? null, "/product-feed");
  if ("error" in a) return a.error;
  const { data: link } = await a.db.from("shopify_links").select("*").eq("owner_id", a.ownerId).eq("store_id", a.storeId).maybeSingle();
  if (!link || (link as ShopifyLinkRow).pending) return NextResponse.json({ linked: false });
  try {
    const info = await fetchShopInfo(link as ShopifyLinkRow, a.db);
    let rate: number | null = info.currency === "EUR" ? 1 : null;
    if (rate === null) {
      const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(info.currency)}&symbols=EUR`, { signal: AbortSignal.timeout(15000) }).catch(() => null);
      const fx = res?.ok ? ((await res.json()) as { rates?: { EUR?: number } }) : null;
      rate = fx?.rates?.EUR ?? null;
    }
    return NextResponse.json({ linked: true, ...info, rate });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível ler a loja." }, { status: 502 });
  }
}
