import { NextResponse } from "next/server";
import { shopifyAccess } from "@/lib/shopify-auth";
import { WhopError, fetchWhopDisputes } from "@/lib/whop-disputes";

// Chargebacks do Whop (só leitura). A página dos Chargebacks junta-os aos casos.
// A chave fica só no servidor: WHOP_API_KEY (uma conta) ou WHOP_API_KEY_<ID_DA_LOJA> (uma conta por loja).

export const maxDuration = 60;

export async function GET(request: Request) {
  const a = await shopifyAccess(new URL(request.url).searchParams.get("store"), "/chargebacks");
  if ("error" in a) return a.error;
  const perStore = `WHOP_API_KEY_${a.storeId.replace(/[^\w]/g, "_").toUpperCase()}`;
  const key = process.env[perStore] || process.env.WHOP_API_KEY;
  if (!key) return NextResponse.json({ error: "O Whop ainda não está ligado (falta a WHOP_API_KEY no Vercel).", notConfigured: true }, { status: 503 });
  try {
    const disputes = await fetchWhopDisputes(key, process.env[`WHOP_ACCOUNT_${a.storeId.replace(/[^\w]/g, "_").toUpperCase()}`] || null);
    return NextResponse.json({ disputes });
  } catch (e) {
    if (e instanceof WhopError && (e.status === 401 || e.status === 403)) {
      return NextResponse.json({ error: "A chave do Whop não tem acesso às disputas (precisa da permissão payment:dispute:read)." }, { status: 502 });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não consegui ler os chargebacks do Whop." }, { status: 502 });
  }
}
