import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";

const PROFIT_SHEET = "/profit-sheet";

/**
 * Quem está a pedir e o que pode fazer com a ligação Shopify desta loja.
 * Dono e administrador ligam/desligam; quem tem acesso à Profit Sheet e à loja pode sincronizar.
 */
export async function shopifyAccess(storeId: string | null, page: string = PROFIT_SHEET) {
  if (!storeId || !/^[\w-]{1,64}$/.test(storeId) || storeId === "all") {
    return { error: NextResponse.json({ error: "Loja inválida." }, { status: 400 }) } as const;
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { error: NextResponse.json({ error: "O servidor ainda não está configurado (SUPABASE_SERVICE_ROLE_KEY)." }, { status: 503 }) } as const;
  }
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { error: NextResponse.json({ error: "Sessão expirada. Volta a entrar." }, { status: 401 }) } as const;

  const db = createServiceClient();
  const { data: member } = await db.from("team_members").select("owner_id, active, admin, allowed, stores").eq("member_id", auth.user.id).maybeSingle();
  if (!member) return { db, ownerId: auth.user.id, storeId, canManage: true } as const;

  const stores = member.stores as string[] | null;
  const allowed = (member.allowed as string[] | null) ?? [];
  const ok = member.active && (member.admin || allowed.includes(page)) && (stores === null || stores.includes(storeId));
  if (!ok) return { error: NextResponse.json({ error: "Não tens acesso a esta loja." }, { status: 403 }) } as const;
  return { db, ownerId: member.owner_id as string, storeId, canManage: !!member.admin } as const;
}
