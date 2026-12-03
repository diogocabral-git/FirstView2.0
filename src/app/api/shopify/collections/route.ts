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

export type SyncedProduct = { handle: string; title: string; image: string; price: number | null; variants: number };
export type SyncedCollection = { handle: string; title: string; products: string[] };
export type SyncResult = { collections: SyncedCollection[]; products: SyncedProduct[] };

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
  const origin = storeOrigin(new URL(request.url).searchParams.get("store"));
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

  const result: SyncResult = {
    collections: collections.filter((c) => c.handle !== "all"),
    products: [...products.values()],
  };
  return NextResponse.json(result);
}
