import { NextResponse } from "next/server";
import { shopifyAccess } from "@/lib/shopify-auth";

// Ficheiros dos casos (provas dos chargebacks) guardados no Supabase Storage, num bucket privado.
// Cada ficheiro fica em <dono>/<loja>/<caso>/<id>-<nome>. Só quem tem acesso à loja e à página
// Chargebacks consegue enviar, abrir ou apagar. Os ficheiros vão direto do browser para o Storage
// (link de envio assinado), por isso não há limite de tamanho do Vercel.

const BUCKET = "case-files";
const MAX_BYTES = 25 * 1024 * 1024;
const PAGE = "/chargebacks";

type Db = Exclude<Awaited<ReturnType<typeof shopifyAccess>>, { error: unknown }>["db"];

let bucketReady = false;
async function ensureBucket(db: Db) {
  if (bucketReady) return;
  const { data } = await db.storage.getBucket(BUCKET);
  if (!data) {
    const { error } = await db.storage.createBucket(BUCKET, { public: false, fileSizeLimit: MAX_BYTES });
    if (error && !/already exists/i.test(error.message)) throw new Error(error.message);
  }
  bucketReady = true;
}

const safeName = (n: string) =>
  n.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\w.\- ]+/g, "_").replace(/\s+/g, "_").slice(-120) || "ficheiro";
const validCase = (c: string | null) => !!c && /^[\w-]{1,80}$/.test(c);

/** Pede um link para enviar um ficheiro para um caso. */
export async function POST(request: Request) {
  const url = new URL(request.url);
  const a = await shopifyAccess(url.searchParams.get("store"), PAGE);
  if ("error" in a) return a.error;
  const body = (await request.json().catch(() => ({}))) as { caseId?: string; name?: string; size?: number };
  if (!validCase(body.caseId ?? null) || !body.name) return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  if (typeof body.size === "number" && body.size > MAX_BYTES) return NextResponse.json({ error: "O ficheiro tem mais de 25 MB." }, { status: 413 });
  try {
    await ensureBucket(a.db);
    const id = crypto.randomUUID().slice(0, 8);
    const path = `${a.ownerId}/${a.storeId}/${body.caseId}/${id}-${safeName(body.name)}`;
    const { data, error } = await a.db.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw new Error(error?.message ?? "sem link");
    return NextResponse.json({ path, token: data.token, bucket: BUCKET });
  } catch (e) {
    return NextResponse.json({ error: `Não consegui preparar o envio (${e instanceof Error ? e.message : "erro"}).` }, { status: 500 });
  }
}

/** Abre um ficheiro: redireciona para um link temporário (5 minutos). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const a = await shopifyAccess(url.searchParams.get("store"), PAGE);
  if ("error" in a) return a.error;
  const path = url.searchParams.get("path") ?? "";
  if (!path.startsWith(`${a.ownerId}/${a.storeId}/`) || path.includes("..")) return NextResponse.json({ error: "Ficheiro inválido." }, { status: 400 });
  const download = url.searchParams.get("download") === "1";
  const { data, error } = await a.db.storage.from(BUCKET).createSignedUrl(path, 300, download ? { download: path.split("/").pop()!.replace(/^[^-]+-/, "") } : undefined);
  if (error || !data) return NextResponse.json({ error: "Ficheiro não encontrado." }, { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}

/** Apaga um ficheiro (quando se apaga o documento). */
export async function DELETE(request: Request) {
  const url = new URL(request.url);
  const a = await shopifyAccess(url.searchParams.get("store"), PAGE);
  if ("error" in a) return a.error;
  const path = url.searchParams.get("path") ?? "";
  if (!path.startsWith(`${a.ownerId}/${a.storeId}/`) || path.includes("..")) return NextResponse.json({ error: "Ficheiro inválido." }, { status: 400 });
  await a.db.storage.from(BUCKET).remove([path]);
  return NextResponse.json({ ok: true });
}
