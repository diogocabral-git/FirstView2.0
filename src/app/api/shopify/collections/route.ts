import { NextResponse } from "next/server";

// Lê as coleções e os produtos de uma loja Shopify a partir do site público
// (/collections.json e /collections/<handle>/products.json). Não precisa de login na Shopify.
// Corre no servidor porque o browser não pode pedir estes ficheiros diretamente a outro domínio.

export const maxDuration = 60;

type ShopifyProduct = {
  handle: string;
  title: string;
  images?: { src: string }[];
  variants?: { price: string }[];
};
type ShopifyCollection = { handle: string; title: string };

/** price em euros (convertido da moeda da loja); priceOriginal na moeda da loja. */
export type SyncedProduct = {
  handle: string; title: string; image: string; price: number | null; variants: number; priceOriginal?: number | null;
  /** Dia em que deixou de aparecer no site (fica na Product Feed até ser apagado à mão). */
  missingSince?: string;
  /** Confirmado em rascunho na Shopify: fica na Product Feed sem aviso. */
  draft?: boolean;
};
export type SyncedCollection = { handle: string; title: string; products: string[] };
export type SyncResult = { collections: SyncedCollection[]; products: SyncedProduct[]; currency?: string; rate?: number };

/** Moeda do site: a que a loja indicou (Shopify ligada) ou a do carrinho público (/cart.js). */
async function siteCurrency(origin: string, given: string | null) {
  if (given && /^[A-Z]{3}$/.test(given)) return given;
  const cart = await getJson<{ currency?: string }>(`${origin}/cart.js`).catch(() => null);
  return cart?.currency && /^[A-Z]{3}$/.test(cart.currency) ? cart.currency : null;
}

/** Câmbio de hoje para euros (1 se já for EUR). */
async function eurRate(currency: string) {
  if (currency === "EUR") return 1;
  const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(currency)}&symbols=EUR`, { signal: AbortSignal.timeout(15000) });
  const body = res.ok ? ((await res.json()) as { rates?: { EUR?: number } }) : null;
  const rate = body?.rates?.EUR;
  if (!rate || !Number.isFinite(rate)) throw new Error(`Não consegui obter o câmbio ${currency} → EUR. Tenta outra vez mais tarde.`);
  return rate;
}

const MAX_PAGES = 20;
const MAX_COLLECTIONS = 150;

function storeOrigin(raw: string | null) {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim().startsWith("http") ? raw.trim() : `https://${raw.trim()}`);
    const host = url.hostname.toLowerCase();
    // Só domínios públicos (nada de localhost nem IPs).
    if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) || host.endsWith(".local") || host.endsWith(".internal")) return null;
    return `https://${host}`;
  } catch {
    return null;
  }
}

async function getJson<T>(url: string): Promise<T | null> {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; BCBase/1.0)" },
    signal: AbortSignal.timeout(15000),
    redirect: "follow",
  });
  if (!res.ok) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function allPages<T>(base: string, key: "collections" | "products"): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await getJson<Record<string, T[]>>(`${base}${base.includes("?") ? "&" : "?"}limit=250&page=${page}`);
    const list = data?.[key] ?? [];
    out.push(...list);
    if (list.length < 250) break;
  }
  return out;
}

const toItem = (p: ShopifyProduct): SyncedProduct => {
  const prices = (p.variants ?? []).map((v) => Number(v.price)).filter((n) => Number.isFinite(n));
  return { handle: p.handle, title: p.title, image: p.images?.[0]?.src ?? "", price: prices.length ? Math.min(...prices) : null, variants: p.variants?.length ?? 1 };
};

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const origin = storeOrigin(params.get("store"));
  if (!origin) return NextResponse.json({ error: "Link da loja inválido." }, { status: 400 });

  const test = await getJson<{ collections?: unknown[] }>(`${origin}/collections.json?limit=1`).catch(() => null);
  if (!test?.collections) {
    return NextResponse.json({ error: "Não consegui ler as coleções deste site. Confirma que é uma loja Shopify e que o link está certo." }, { status: 422 });
  }

  const products = new Map<string, SyncedProduct>();
  const collectionsRaw = (await allPages<ShopifyCollection>(`${origin}/collections.json`, "collections")).slice(0, MAX_COLLECTIONS);

  const collections: SyncedCollection[] = [];
  // Algumas de cada vez, para não sobrecarregar a loja.
  for (let i = 0; i < collectionsRaw.length; i += 4) {
    const batch = collectionsRaw.slice(i, i + 4);
    const results = await Promise.all(
      batch.map(async (c) => {
        const list = await allPages<ShopifyProduct>(`${origin}/collections/${encodeURIComponent(c.handle)}/products.json`, "products").catch(() => []);
        list.forEach((p) => products.set(p.handle, toItem(p)));
        return { handle: c.handle, title: c.title, products: list.map((p) => p.handle) };
      }),
    );
    collections.push(...results);
  }

  // Produtos que não estão em nenhuma coleção também contam para "Todos os produtos".
  const all = await allPages<ShopifyProduct>(`${origin}/products.json`, "products").catch(() => []);
  all.forEach((p) => products.set(p.handle, toItem(p)));

  // Preços em euros: converte da moeda da loja com o câmbio do dia.
  const currency = await siteCurrency(origin, (params.get("currency") ?? "").toUpperCase() || null);
  let rate = 1;
  try {
    rate = currency ? await eurRate(currency) : 1;
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sem câmbio." }, { status: 502 });
  }
  const converted = [...products.values()].map((p) => ({ ...p, priceOriginal: p.price, price: p.price === null ? null : Math.round(p.price * rate * 100) / 100 }));

  const result: SyncResult = {
    collections: collections.filter((c) => c.handle !== "all"),
    products: converted,
    currency: currency ?? "EUR",
    rate,
  };
  return NextResponse.json(result);
}
