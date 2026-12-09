import { NextResponse } from "next/server";
import { shopifyAccess } from "@/lib/shopify-auth";
import { fetchProductSalesByCountry, type ShopifyLinkRow } from "@/lib/shopify-sync";

// Vendas por produto e país num mês, para a Learning sheet (só leitura na Shopify).

export const maxDuration = 60;

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store?: string; month?: unknown };
  const a = await shopifyAccess(body.store ?? null, "/learning-sheet");
  if ("error" in a) return a.error;
  if (typeof body.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.month)) return NextResponse.json({ error: "Mês inválido." }, { status: 400 });
  const [y, m] = body.month.split("-").map(Number);
  const from = `${body.month}-01`;
  const to = `${body.month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  const { data: link } = await a.db.from("shopify_links").select("*").eq("owner_id", a.ownerId).eq("store_id", a.storeId).maybeSingle();
  if (!link || (link as ShopifyLinkRow).pending) return NextResponse.json({ sales: [], currency: null, linked: false });
  try {
    return NextResponse.json({ ...(await fetchProductSalesByCountry(link as ShopifyLinkRow, a.db, from, to)), linked: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível ler as vendas." }, { status: 502 });
  }
}
