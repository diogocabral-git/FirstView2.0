import { NextResponse } from "next/server";
import { integrations, type IntegrationConnection } from "@/lib/integrations";
import { createServiceClient } from "@/lib/supabase/server";
import { fetchRefundDetails, lastFullDay, syncLink, todayIn, type ShopifyLinkRow } from "@/lib/shopify-sync";
import { SHOP_REFUNDS_KEY, shopRefundsWindow, type ShopRefundsCache } from "@/lib/shop-refunds-cache";
import { recheckAllCostSheets } from "@/lib/cost-sheets-server";

export const maxDuration = 300;

// Chamado pelo Vercel Cron (ver vercel.json). No plano Hobby só pode correr 1x por dia;
// no plano Pro pode passar a "0 * * * *" (de hora a hora).
// Para cada ligação ativa, sincroniza os últimos 3 dias (para apanhar correções e reembolsos).
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const supabase = createServiceClient();
  const { data: rows, error } = await supabase
    .from("integrations")
    .select("id, store_id, provider, external_account_id, access_token, refresh_token, expires_at")
    .eq("status", "connected");
  if (error) console.error("cron: integrations", error.message);

  const to = new Date();
  const from = new Date(to.getTime() - 3 * 24 * 60 * 60 * 1000);
  const range = { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };

  const results = await Promise.allSettled(
    (rows ?? []).map(async (row) => {
      const connection: IntegrationConnection = {
        id: row.id,
        storeId: row.store_id,
        provider: row.provider,
        externalAccountId: row.external_account_id,
        accessToken: row.access_token,
        refreshToken: row.refresh_token,
        expiresAt: row.expires_at,
      };
      const result = await integrations[connection.provider].sync(connection, range);
      await supabase.from("integrations").update({ last_synced_at: new Date().toISOString() }).eq("id", row.id);
      return result;
    }),
  );

  // Sheets de custos do Product Feed: lidas todos os dias, antes da Shopify, para o COGS usar os custos novos.
  const costSheets = await recheckAllCostSheets(supabase).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));

  // Profit Sheet ← Shopify (só leitura): últimos 3 dias de cada loja ligada, no fuso da loja.
  const { data: links } = await supabase.from("shopify_links").select("*").eq("pending", false);
  const shopify = await Promise.allSettled(
    ((links ?? []) as ShopifyLinkRow[]).map(async (link) => {
      // Corre às 00:10: preenche ontem (e volta a ler os 2 dias antes, para apanhar reembolsos e correções).
      const to = lastFullDay(link.timezone);
      const from = new Date(Date.parse(`${to}T12:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10);
      await syncLink(supabase, link, from, to);
      return { store: link.store_id, from, to };
    }),
  );

  // Reembolsos da Shopify (últimos 90 dias) guardados para a página de Reembolsos abrir logo.
  const refunds = await Promise.allSettled(
    ((links ?? []) as ShopifyLinkRow[]).map(async (link) => {
      const win = shopRefundsWindow(todayIn(link.timezone));
      const res = await fetchRefundDetails(link, supabase, win.from, win.to);
      const value: ShopRefundsCache = { fetchedAt: new Date().toISOString(), ...win, currency: res.currency, linked: true, refunds: res.refunds };
      const key = link.store_id === "main" ? SHOP_REFUNDS_KEY : SHOP_REFUNDS_KEY.replace("fv.v2.", `fv.v2.s.${link.store_id}.`);
      const { error: e } = await supabase.from("user_data").upsert({ user_id: link.owner_id, key, value, updated_at: value.fetchedAt }, { onConflict: "user_id,key" });
      if (e) throw new Error(e.message);
      return { store: link.store_id, refunds: res.refunds.length };
    }),
  );

  return NextResponse.json({
    range,
    refunds: refunds.map((r) => (r.status === "fulfilled" ? r.value : { error: String(r.reason) })),
    results: results.map((r) => (r.status === "fulfilled" ? r.value : { error: String(r.reason) })),
    costSheets,
    shopify: shopify.map((r) => (r.status === "fulfilled" ? r.value : { error: String(r.reason) })),
  });
}
