import type { RefundDetail } from "./shopify-sync";

// Reembolsos da Shopify guardados na plataforma, para aparecerem logo na página de Reembolsos.
// O cron diário (e a própria página, se tiverem mais de 24h) volta a lê-los.

export const SHOP_REFUNDS_KEY = "fv.v2.refunds.shopify";
export const SHOP_REFUNDS_DAYS = 90;
export const SHOP_REFUNDS_STALE_MS = 24 * 60 * 60 * 1000;

export type ShopRefundsCache = {
  fetchedAt: string;
  from: string;
  to: string;
  currency: string | null;
  linked: boolean;
  refunds: RefundDetail[];
};

/** Janela guardada: os últimos 90 dias até `today` (inclusive). */
export function shopRefundsWindow(today: string) {
  const from = new Date(Date.parse(`${today}T12:00:00Z`) - (SHOP_REFUNDS_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  return { from, to: today };
}

export const isStale = (c: ShopRefundsCache | null) => !c || Date.now() - Date.parse(c.fetchedAt) > SHOP_REFUNDS_STALE_MS;
