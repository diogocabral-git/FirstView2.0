import { NextResponse } from "next/server";
import { shopifyAccess } from "@/lib/shopify-auth";
import { SCOPES, ShopifyError, encrypt, normalizeShop, sign, testShopify, type ShopifyLinkRow } from "@/lib/shopify-sync";

const appOrigin = (request: Request) => process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
export const callbackUrl = (request: Request) => `${appOrigin(request)}/api/shopify/callback`;

/** Link para a pessoa autorizar a app na loja (válido 1 hora). */
function authorizeUrl(request: Request, link: { owner_id: string; store_id: string; shop_domain: string; client_id: string | null }) {
  const payload = Buffer.from(JSON.stringify({ o: link.owner_id, s: link.store_id, exp: Date.now() + 3_600_000 })).toString("base64url");
  const url = new URL(`https://${link.shop_domain}/admin/oauth/authorize`);
  url.searchParams.set("client_id", link.client_id ?? "");
  url.searchParams.set("scope", SCOPES);
  url.searchParams.set("redirect_uri", callbackUrl(request));
  url.searchParams.set("state", `${payload}.${sign(payload)}`);
  return url.toString();
}

// Ligação só de leitura à Shopify de uma loja da plataforma.
// As credenciais entram aqui e ficam encriptadas na base de dados: nunca voltam ao browser.

export const maxDuration = 30;

export async function GET(request: Request) {
  const a = await shopifyAccess(new URL(request.url).searchParams.get("store"));
  if ("error" in a) return a.error;
  const { data } = await a.db.from("shopify_links")
    .select("owner_id, store_id, shop_domain, client_id, last_synced_at, last_error, currency, timezone, pending, auth_mode")
    .eq("owner_id", a.ownerId).eq("store_id", a.storeId).maybeSingle();
  return NextResponse.json({
    canManage: a.canManage,
    link: data ? {
      shop: data.shop_domain, mode: data.auth_mode, lastSyncedAt: data.last_synced_at, lastError: data.last_error, currency: data.currency, timezone: data.timezone,
      pending: data.pending, authorizeUrl: data.pending && a.canManage ? authorizeUrl(request, data) : null, redirectUri: data.pending ? callbackUrl(request) : null,
    } : null,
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
    auth_mode: clientId ? "credentials" : "token", pending: false,
  };
  // Testa antes de guardar: se falhar, nada fica gravado.
  try {
    await a.db.from("shopify_links").upsert(row, { onConflict: "owner_id,store_id" });
    const info = await testShopify(row, a.db);
    await a.db.from("shopify_links").update({ currency: info.currencyCode, timezone: info.ianaTimezone })
      .eq("owner_id", a.ownerId).eq("store_id", a.storeId);
    return NextResponse.json({ ok: true, name: info.name, shop });
  } catch (e) {
    // A loja não está na organização da app: fica à espera da autorização por link.
    if (e instanceof ShopifyError && e.code === "not_permitted" && clientId) {
      await a.db.from("shopify_links").update({ auth_mode: "oauth", pending: true, token_enc: null, token_expires_at: null })
        .eq("owner_id", a.ownerId).eq("store_id", a.storeId);
      return NextResponse.json({ ok: true, pending: true, authorizeUrl: authorizeUrl(request, row), redirectUri: callbackUrl(request), shop });
    }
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
