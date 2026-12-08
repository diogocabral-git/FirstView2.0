// Chargebacks e pedidos de informação do Shopify Payments (só leitura, só no servidor).

import type { SupabaseClient } from "@supabase/supabase-js";
import { accessToken, client, type ShopifyLinkRow } from "@/lib/shopify-sync";

export type ShopifyDispute = {
  id: string;
  status: string; // NEEDS_RESPONSE, UNDER_REVIEW, WON, LOST, ACCEPTED, CHARGE_REFUNDED
  type: string; // CHARGEBACK, INQUIRY
  amount: number;
  currency: string;
  reason: string; // FRAUDULENT, PRODUCT_NOT_RECEIVED…
  networkReasonCode: string | null;
  initiatedAt: string;
  evidenceDueBy: string | null;
  evidenceSentOn: string | null;
  finalizedOn: string | null;
  order: {
    name: string;
    createdAt: string | null;
    total: number | null;
    customer: string | null;
    email: string | null;
    products: string[];
    tracking: { number: string | null; company: string | null } | null;
    fulfilledAt: string | null;
    deliveredAt: string | null;
    adminUrl: string | null;
  } | null;
};

type Node = {
  id: string;
  legacyResourceId: string;
  status: string;
  type: string;
  amount: { amount: string; currencyCode: string };
  initiatedAt: string;
  evidenceDueBy: string | null;
  evidenceSentOn: string | null;
  finalizedOn: string | null;
  reasonDetails: { reason: string; networkReasonCode: string | null };
  order: {
    legacyResourceId: string;
    name: string;
    createdAt: string;
    email: string | null;
    currentTotalPriceSet: { shopMoney: { amount: string } } | null;
    customer: { displayName: string } | null;
    lineItems: { nodes: { name: string }[] };
    fulfillments: { createdAt: string; deliveredAt: string | null; trackingInfo: { number: string | null; company: string | null }[] }[];
  } | null;
};

// Usa o campo de topo "disputes" (só precisa de read_shopify_payments_disputes). O caminho antigo,
// shopifyPaymentsAccount.disputes, exige também read_shopify_payments_accounts e devolvia vazio sem erro.
const QUERY = `query($after: String, $q: String) {
    disputes(first: 50, after: $after, query: $q, reverse: true) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id legacyResourceId status type
        amount { amount currencyCode }
        initiatedAt evidenceDueBy evidenceSentOn finalizedOn
        reasonDetails { reason networkReasonCode }
        order {
          legacyResourceId name createdAt email
          currentTotalPriceSet { shopMoney { amount } }
          customer { displayName }
          lineItems(first: 5) { nodes { name } }
          fulfillments(first: 3) { createdAt deliveredAt trackingInfo(first: 1) { number company } }
        }
      }
    }
}`;

/** Chargebacks dos últimos ~12 meses (até 200), mais recentes primeiro. */
export async function fetchDisputes(link: ShopifyLinkRow, db: SupabaseClient): Promise<ShopifyDispute[]> {
  const gql = client(link.shop_domain, await accessToken(link, db));
  const out: ShopifyDispute[] = [];
  const since = Date.now() - 400 * 86_400_000;
  let after: string | null = null;
  for (let page = 0; page < 4; page++) {
    type R = { disputes: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Node[] } | null };
    const q = `initiated_at:>=${new Date(since).toISOString().slice(0, 10)}`;
    const data: R = await gql<R>(QUERY, { after, q });
    const conn = data.disputes;
    if (!conn) throw new Error("A Shopify não devolveu os chargebacks (falta a permissão read_shopify_payments_disputes?).");
    for (const n of conn.nodes) out.push(toDispute(n, link.shop_domain));
    const last = conn.nodes[conn.nodes.length - 1];
    if (!conn.pageInfo.hasNextPage || !last || Date.parse(last.initiatedAt) < since) break;
    after = conn.pageInfo.endCursor;
  }
  return out;
}

function toDispute(n: Node, shop: string): ShopifyDispute {
  const o = n.order;
  const f = o?.fulfillments?.[0];
  const store = shop.replace(/\.myshopify\.com$/, "");
  return {
    id: n.legacyResourceId,
    status: n.status,
    type: n.type,
    amount: Number(n.amount.amount) || 0,
    currency: n.amount.currencyCode,
    reason: n.reasonDetails?.reason ?? "",
    networkReasonCode: n.reasonDetails?.networkReasonCode ?? null,
    initiatedAt: n.initiatedAt,
    evidenceDueBy: n.evidenceDueBy,
    evidenceSentOn: n.evidenceSentOn,
    finalizedOn: n.finalizedOn,
    order: o
      ? {
          name: o.name,
          createdAt: o.createdAt,
          total: o.currentTotalPriceSet ? Number(o.currentTotalPriceSet.shopMoney.amount) : null,
          customer: o.customer?.displayName ?? null,
          email: o.email ?? null,
          products: (o.lineItems?.nodes ?? []).map((l) => l.name),
          tracking: f?.trackingInfo?.[0] ?? null,
          fulfilledAt: f?.createdAt ?? null,
          deliveredAt: f?.deliveredAt ?? null,
          adminUrl: `https://admin.shopify.com/store/${store}/orders/${o.legacyResourceId}`,
        }
      : null,
  };
}
