import { NextResponse } from "next/server";
import { shopifyAccess } from "@/lib/shopify-auth";
import { encrypt, normalizeShop, testShopify, type ShopifyLinkRow } from "@/lib/shopify-sync";

// Ligação só de leitura à Shopify de uma loja da plataforma.
// As credenciais entram aqui e ficam encriptadas na base de dados: nunca voltam ao browser.

export const maxDuration = 30;

export async function GET(request: Request) {
  const a = await shopifyAccess(new URL(request.url).searchParams.get("store"));
  if ("error" in a) return a.error;
  const { data } = await a.db.from("shopify_links")
    .select("shop_domain, client_id, last_synced_at, last_error, currency, timezone")
    .eq("owner_id", a.ownerId).eq("store_id", a.storeId).maybeSingle();
  return NextResponse.json({
    canManage: a.canManage,
    link: data ? { shop: data.shop_domain, mode: data.client_id ? "app" : "token", lastSyncedAt: data.last_synced_at, lastError: data.last_error, currency: data.currency, timezone: data.timezone } : null,
  });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store?: string; shop?: string; clientId?: string; secret?: string };
  const a = await shopifyAccess(body.store ?? null);
  if ("error" in a) return a.error;
  if (!a.canManage) return NextResponse.json({ error: "Só o dono ou um administrador pode ligar a Shopify." }, { status: 403 });

  const shop = normalizeShop(body.shop ?? "");
  const secret = (body.secret ?? "").trim();
  const clientId = (body.clientId ?? "").trim() || null;
  if (!shop) return NextResponse.json({ error: "Endereço da loja inválido. Usa o nome .myshopify.com (ex.: grace-windsor.myshopify.com)." }, { status: 400 });
  if (secret.length < 10 || secret.length > 500) return NextResponse.json({ error: "Falta o Client secret (ou o token de acesso)." }, { status: 400 });
  if (!clientId && !secret.startsWith("shpat_")) return NextResponse.json({ error: "Falta o Client ID da app." }, { status: 400 });

  const row: ShopifyLinkRow = {
    owner_id: a.ownerId, store_id: a.storeId, shop_domain: shop, client_id: clientId,
    secret_enc: encrypt(secret), token_enc: null, token_expires_at: null,
    currency: null, timezone: null, last_synced_at: null, last_error: null,
  };
  // Testa antes de guardar: se falhar, nada fica gravado.
  try {
    await a.db.from("shopify_links").upsert(row, { onConflict: "owner_id,store_id" });
    const info = await testShopify(row, a.db);
    await a.db.from("shopify_links").update({ currency: info.currencyCode, timezone: info.ianaTimezone })
      .eq("owner_id", a.ownerId).eq("store_id", a.storeId);
    return NextResponse.json({ ok: true, name: info.name, shop });
  } catch (e) {
    await a.db.from("shopify_links").delete().eq("owner_id", a.ownerId).eq("store_id", a.storeId);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível ligar à Shopify." }, { status: 422 });
  }
}

export async function DELETE(request: Request) {
  const a = await shopifyAccess(new URL(request.url).searchParams.get("store"));
  if ("error" in a) return a.error;
  if (!a.canManage) return NextResponse.json({ error: "Só o dono ou um administrador pode desligar a Shopify." }, { status: 403 });
  await a.db.from("shopify_links").delete().eq("owner_id", a.ownerId).eq("store_id", a.storeId);
  return NextResponse.json({ ok: true });
}
