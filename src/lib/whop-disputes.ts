// Chargebacks e pedidos de informação do Whop (só leitura, só no servidor).
// API: GET https://api.whop.com/api/v1/disputes — precisa de uma chave com payment:dispute:read.

import type { SyncedDispute } from "@/lib/chargebacks";

type WhopDispute = {
  id: string;
  status: string;
  inquiry: boolean | null;
  amount: number;
  currency: string;
  reason: string | null;
  reason_code: string | null;
  evidence_due_at: string | null;
  evidence_submitted_at: string | null;
  created_at: string;
  updated_at: string | null;
  line_items?: { product_title?: string | null; variant_title?: string | null; label?: string | null }[] | null;
  buyer?: { name?: string | null; username?: string | null; email?: string | null } | null;
  payment?: { id?: string | null; amount?: number | string | null; created_at?: string | null; card_brand?: string | null; card_last4?: string | null; payment_method_type?: string | null } | null;
};

export class WhopError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Estado do Whop → estado no formato do Shopify (é esse que a página dos Chargebacks entende). */
function status(s: string) {
  switch (s) {
    case "needs_response":
    case "warning_needs_response":
      return "NEEDS_RESPONSE";
    case "under_review":
    case "warning_under_review":
    case "generating_response":
      return "UNDER_REVIEW";
    case "won":
    case "prevented":
    case "warning_closed":
      return "WON";
    case "lost":
      return "LOST";
    default:
      return s.toUpperCase();
  }
}

const REASON: Record<string, string> = {
  fraudulent: "FRAUDULENT",
  unrecognized: "UNRECOGNIZED",
  product_not_received: "PRODUCT_NOT_RECEIVED",
  product_unacceptable: "PRODUCT_UNACCEPTABLE",
  subscription_canceled: "SUBSCRIPTION_CANCELED",
  credit_not_processed: "CREDIT_NOT_PROCESSED",
  duplicate: "DUPLICATE",
};

function toDispute(d: WhopDispute): SyncedDispute {
  const p = d.payment;
  const card = p?.card_brand ? `${p.card_brand[0].toUpperCase()}${p.card_brand.slice(1)}${p.card_last4 ? ` terminado em ${p.card_last4}` : ""}` : p?.payment_method_type ?? null;
  const products = (d.line_items ?? []).map((l) => l.product_title || l.label || l.variant_title || "").filter(Boolean);
  const finalized = ["won", "lost", "prevented", "warning_closed"].includes(d.status) ? d.updated_at : null;
  return {
    source: "whop",
    id: d.id,
    status: status(d.status),
    type: d.inquiry || d.status.startsWith("warning_") ? "INQUIRY" : "CHARGEBACK",
    amount: Number(d.amount) || 0,
    currency: (d.currency || "").toUpperCase(),
    reason: (d.reason && REASON[d.reason]) || "OTHER",
    networkReasonCode: d.reason_code,
    initiatedAt: d.created_at,
    evidenceDueBy: d.evidence_due_at,
    evidenceSentOn: d.evidence_submitted_at,
    finalizedOn: finalized,
    buyer: { name: d.buyer?.name || d.buyer?.username || null, email: d.buyer?.email ?? null, paymentMethod: card },
    order: products.length || p
      ? {
          name: "",
          createdAt: p?.created_at ?? null,
          total: p?.amount != null ? Number(p.amount) : null,
          customer: null,
          email: null,
          products,
          tracking: null,
          fulfilledAt: null,
          deliveredAt: null,
          adminUrl: null,
        }
      : null,
  };
}

/** Disputas dos últimos ~400 dias (até 400), mais recentes primeiro. */
export async function fetchWhopDisputes(apiKey: string, accountId?: string | null): Promise<SyncedDispute[]> {
  const out: SyncedDispute[] = [];
  const since = new Date(Date.now() - 400 * 86_400_000).toISOString();
  let after: string | null = null;
  for (let page = 0; page < 4; page++) {
    const url = new URL("https://api.whop.com/api/v1/disputes");
    url.searchParams.set("first", "100");
    url.searchParams.set("order", "created_at");
    url.searchParams.set("direction", "desc");
    url.searchParams.set("created_after", since);
    if (accountId) url.searchParams.set("account_id", accountId);
    if (after) url.searchParams.set("after", after);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" }, cache: "no-store" });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } | string; message?: string } | null;
      const msg = typeof body?.error === "string" ? body.error : body?.error?.message ?? body?.message ?? `Whop respondeu ${res.status}.`;
      throw new WhopError(msg, res.status);
    }
    const body = (await res.json()) as { data?: WhopDispute[]; page_info?: { has_next_page?: boolean; end_cursor?: string | null } };
    // Resposta sem lista: não fingir que não há disputas.
    if (!Array.isArray(body.data)) throw new WhopError("O Whop respondeu num formato inesperado (sem lista de disputas).", 502);
    for (const d of body.data) out.push(toDispute(d));
    if (!body.page_info?.has_next_page || !body.page_info.end_cursor) break;
    after = body.page_info.end_cursor;
  }
  return out;
}
