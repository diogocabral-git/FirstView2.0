import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { decrypt, requestToken, sign, testShopify, tokenColumns, type ShopifyLinkRow } from "@/lib/shopify-sync";

// Volta da Shopify depois de a pessoa autorizar a app (só leitura) na loja.
// Confirma a assinatura da Shopify e o "state" que nós próprios assinámos, e guarda o token encriptado.

const back = (request: Request, result: string) => {
  const origin = process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
  return NextResponse.redirect(`${origin}/profit-sheet?shopify=${encodeURIComponent(result)}#loja`);
};

const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  const shop = params.get("shop");
  const hmac = params.get("hmac");
  const state = params.get("state") ?? "";
  if (!code || !shop || !hmac) return back(request, "erro-pedido");

  const [payload, sig] = state.split(".");
  if (!payload || !sig || !safeEqual(sign(payload), sig)) return back(request, "erro-pedido");
  let st: { o: string; s: string; exp: number };
  try {
    st = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return back(request, "erro-pedido");
  }
  if (!st.exp || st.exp < Date.now()) return back(request, "expirado");

  const db = createServiceClient();
  const { data } = await db.from("shopify_links").select("*").eq("owner_id", st.o).eq("store_id", st.s).maybeSingle();
  const link = data as ShopifyLinkRow | null;
  if (!link || !link.client_id || link.shop_domain !== shop.toLowerCase()) return back(request, "erro-loja");

  // Assinatura da Shopify: HMAC-SHA256 de todos os parâmetros (menos hmac), ordenados, com o Client secret.
  const secret = decrypt(link.secret_enc);
  // A Shopify assina a query tal como a envia; conforme o parâmetro (ex.: host), os valores podem vir codificados.
  // Aceita-se a mensagem com os valores tal como chegaram (crus) ou descodificados.
  const raw = new URL(request.url).search.replace(/^\?/, "").split("&").filter((p) => p && !p.startsWith("hmac="));
  const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const candidates = [
    [...raw].sort(byKey).join("&"),
    [...params.entries()].filter(([k]) => k !== "hmac").sort(([a], [b]) => byKey(a, b)).map(([k, v]) => `${k}=${v}`).join("&"),
  ];
  const ok = candidates.some((m) => safeEqual(createHmac("sha256", secret).update(m).digest("hex"), hmac));
  if (!ok) {
    console.error("shopify callback hmac", shop, "params:", [...params.keys()].join(","));
    return back(request, "erro-assinatura");
  }

  // Tokens que expiram (obrigatório nas apps novas): 1 hora + refresh token de 90 dias.
  const r = await requestToken(link.shop_domain, { client_id: link.client_id, client_secret: secret, code, expiring: "1" });
  if (!r.ok) return back(request, "erro-token");
  // Só aceitamos permissões de leitura.
  if (r.token.scope && r.token.scope.split(",").some((s) => s.trim().startsWith("write_"))) return back(request, "erro-permissoes");

  const cols = tokenColumns(r.token);
  const where = { owner_id: link.owner_id, store_id: link.store_id };
  await db.from("shopify_links").update({ ...cols, pending: false, auth_mode: "oauth", last_error: null })
    .eq("owner_id", where.owner_id).eq("store_id", where.store_id);
  try {
    const info = await testShopify({ ...link, ...cols, pending: false, auth_mode: "oauth" }, db);
    await db.from("shopify_links").update({ currency: info.currencyCode, timezone: info.ianaTimezone }).eq("owner_id", where.owner_id).eq("store_id", where.store_id);
  } catch {
    return back(request, "erro-teste");
  }
  return back(request, "ligado");
}
