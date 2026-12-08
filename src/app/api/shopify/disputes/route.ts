import { NextResponse } from "next/server";
import { shopifyAccess } from "@/lib/shopify-auth";
import { ShopifyError, type ShopifyLinkRow } from "@/lib/shopify-sync";
import { fetchDisputes } from "@/lib/shopify-disputes";

// Chargebacks da loja no Shopify Payments (só leitura). A página dos Chargebacks junta-os aos casos.

export const maxDuration = 60;

export async function GET(request: Request) {
  const a = await shopifyAccess(new URL(request.url).searchParams.get("store"), "/chargebacks");
  if ("error" in a) return a.error;
  const { data: link } = await a.db.from("shopify_links").select("*").eq("owner_id", a.ownerId).eq("store_id", a.storeId).maybeSingle();
  if (!link) return NextResponse.json({ error: "Esta loja ainda não está ligada à Shopify (liga-a na Profit Sheet)." }, { status: 404 });
  try {
    const disputes = await fetchDisputes(link as ShopifyLinkRow, a.db);
    return NextResponse.json({ disputes, shop: (link as ShopifyLinkRow).shop_domain });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Não consegui ler os chargebacks.";
    const scope = /permiss|access denied|read_shopify_payments_disputes|shopifyPaymentsAccount/i.test(msg);
    return NextResponse.json(
      { error: scope ? "A app da Shopify ainda não tem permissão para ler chargebacks (read_shopify_payments_disputes). Adiciona essa permissão à app e volta a autorizar a loja na Profit Sheet." : msg, scope },
      { status: e instanceof ShopifyError ? 502 : 500 },
    );
  }
}
