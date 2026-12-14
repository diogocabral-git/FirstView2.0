"use client";

// Armazenamento de demonstração no browser (localStorage), partilhado entre páginas.
// Quando o Supabase estiver ligado, estas funções passam a ler/gravar na base de dados.

import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

// ---------- lojas ----------
// Cada loja tem os seus próprios dados. A loja "main" (a primeira) usa as chaves antigas,
// para não perder o que já foi preenchido; as outras usam "fv.v2.s.<id>.…".

export type Store = { id: string; name: string };
export const STORES_KEY = "fv.v2.stores";
export const ACTIVE_STORE_KEY = "fv.v2.activeStore";
/** Chaves partilhadas por todas as lojas. */
export const COMPANIES_KEY = "fv.v2.companies";
export const BRAND_COMPANIES_KEY = "fv.v2.brands.companies";
export const BRAND_STORES_KEY = "fv.v2.brands.stores";
const GLOBAL_KEYS = new Set([STORES_KEY, ACTIVE_STORE_KEY, COMPANIES_KEY, "fv.v2.competitors", BRAND_COMPANIES_KEY, BRAND_STORES_KEY, "fv.v2.tasks", "fv.v2.team", "fv.v2.workhours", "fv.v2.research", "fv.v2.learning.notes", "fv.v2.expenses", "fv.v2.subscriptions", "fv.v2.accounts.debts", "fv.v2.accounts.supplierRefunds", "fv.v2.accounts.capital"]);

/** Empresa concorrente: agrupa as lojas dela (ex.: Art Prestige LLC → Grace, Ingrid). */
export type Company = { id: string; name: string; url?: string; niche?: string; country?: string; notes?: string; googleAdsUrl?: string; archived?: boolean };

export function activeStoreId() {
  if (typeof window === "undefined") return "main";
  try {
    const raw = localStorage.getItem(ACTIVE_STORE_KEY);
    return raw ? (JSON.parse(raw) as string) : "main";
  } catch {
    return "main";
  }
}

/** Id especial: vista combinada de todas as lojas (só leitura). */
export const ALL_STORES = "all";

const isScoped = (key: string) => !GLOBAL_KEYS.has(key) && key.startsWith("fv.v2.");
const keyFor = (key: string, id: string) => (id === "main" ? key : key.replace("fv.v2.", `fv.v2.s.${id}.`));

function scoped(key: string) {
  if (!isScoped(key)) return key;
  return keyFor(key, activeStoreId());
}

export function isAllStores() {
  return activeStoreId() === ALL_STORES;
}

function storeIds(): string[] {
  try {
    const raw = localStorage.getItem(STORES_KEY);
    const list = raw ? (JSON.parse(raw) as Store[]) : [];
    return list.length ? list.map((s) => s.id) : ["main"];
  } catch {
    return ["main"];
  }
}

/** Junta os valores de uma chave de cada loja (vista "Todas as lojas"). */
type Merger = (key: string, perStore: { id: string; value: unknown }[]) => unknown;
const mergers: { prefix: string; merge: Merger }[] = [];
export function registerMerger(prefix: string, merge: Merger) {
  if (!mergers.some((m) => m.prefix === prefix)) mergers.push({ prefix, merge });
}

function defaultMerge(values: unknown[]): unknown {
  if (values.every(Array.isArray)) return (values as unknown[][]).flat();
  if (values.every((v) => v && typeof v === "object")) return Object.assign({}, ...(values as object[]));
  return values[0];
}

/** Lê a chave de uma loja concreta (sem fusão). */
export function readStoreFor<T>(logicalKey: string, id: string, fallback: () => T): T {
  const raw = localStorage.getItem(keyFor(logicalKey, id));
  try {
    return raw === null ? fallback() : (JSON.parse(raw) as T);
  } catch {
    return fallback();
  }
}

function readAll<T>(logicalKey: string, fallback: () => T): T {
  const ids = storeIds();
  const raws = ids.map((id) => localStorage.getItem(keyFor(logicalKey, id)));
  const sig = JSON.stringify(raws);
  const cacheKey = `all:${logicalKey}`;
  const hit = cache.get(cacheKey);
  if (hit && hit.raw === sig) return hit.value as T;
  const perStore = ids.map((id) => ({ id, value: readStoreFor(logicalKey, id, fallback) as unknown }));
  const m = [...mergers].sort((a, b) => b.prefix.length - a.prefix.length).find((x) => logicalKey.startsWith(x.prefix));
  const value = (m ? m.merge(logicalKey, perStore) : defaultMerge(perStore.map((p) => p.value))) as T;
  cache.set(cacheKey, { raw: sig, value });
  return value;
}

// ---------- lojas a que o utilizador tem acesso ----------
// null = todas. Com restrição, a lista de lojas só mostra essas e não é gravada na base de dados
// (senão apagava as lojas que a pessoa não vê); a loja ativa também fica só neste browser.
let allowedStores: string[] | null = null;
export const storesLocked = () => allowedStores !== null;

/** Aplica as lojas permitidas aos dados que já estão no browser. */
export function setAllowedStores(ids: string[] | null) {
  allowedStores = ids;
  if (ids === null) return;
  try {
    const raw = localStorage.getItem(STORES_KEY);
    const list = raw ? (JSON.parse(raw) as Store[]) : [{ id: "main", name: "A minha loja" }];
    const mine = list.filter((s) => ids.includes(s.id));
    localStorage.setItem(STORES_KEY, JSON.stringify(mine));
    const active = activeStoreId();
    if (active !== ALL_STORES && !ids.includes(active) && mine[0]) localStorage.setItem(ACTIVE_STORE_KEY, JSON.stringify(mine[0].id));
  } catch {
    // dados locais inválidos: fica como está
  }
  cache.clear();
  listeners.forEach((l) => l());
}

const syncs = (key: string) => !(allowedStores !== null && (key === STORES_KEY || key === ACTIVE_STORE_KEY));

export function setActiveStore(id: string) {
  localStorage.setItem(ACTIVE_STORE_KEY, JSON.stringify(id));
  if (syncs(ACTIVE_STORE_KEY)) writeHook?.(ACTIVE_STORE_KEY, JSON.stringify(id));
  cache.clear();
  listeners.forEach((l) => l());
}
const cache = new Map<string, { raw: string | null; value: unknown }>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = () => {
    cache.clear();
    tick++;
    cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function readStore<T>(logicalKey: string, fallback: () => T): T {
  if (isScoped(logicalKey) && isAllStores()) return readAll(logicalKey, fallback);
  const key = scoped(logicalKey);
  const raw = localStorage.getItem(key);
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return hit.value as T;
  let value: T;
  try {
    value = raw === null ? fallback() : (JSON.parse(raw) as T);
  } catch {
    value = fallback();
  }
  cache.set(key, { raw, value });
  return value;
}

// ---------- sincronização com a base de dados (contas de utilizador) ----------
// Quando há sessão, cada gravação local é também enviada para o Supabase (ver UserDataSync).

type WriteHook = (key: string, raw: string) => void;
let writeHook: WriteHook | null = null;
export function setWriteHook(hook: WriteHook | null) {
  writeHook = hook;
}

type DeleteHook = (keys: string[]) => void;
let deleteHook: DeleteHook | null = null;
export function setDeleteHook(hook: DeleteHook | null) {
  deleteHook = hook;
}

/** Apaga uma loja e todos os dados dela. Não apaga a última loja. */
export function deleteStore(id: string) {
  if (storesLocked()) return;
  const raw = localStorage.getItem(STORES_KEY);
  const list = raw ? (JSON.parse(raw) as Store[]) : [{ id: "main", name: "A minha loja" }];
  const rest = list.filter((s) => s.id !== id);
  if (!rest.length) return;
  const keys = Object.keys(localStorage).filter((k) =>
    id === "main" ? isScoped(k) && !k.startsWith("fv.v2.s.") : k.startsWith(`fv.v2.s.${id}.`),
  );
  for (const k of keys) localStorage.removeItem(k);
  if (keys.length) deleteHook?.(keys);
  const restRaw = JSON.stringify(rest);
  localStorage.setItem(STORES_KEY, restRaw);
  writeHook?.(STORES_KEY, restRaw);
  cache.clear();
  if (activeStoreId() === id) setActiveStore(rest[0].id);
  else listeners.forEach((l) => l());
}

/** Substitui os dados locais pelos que vieram da base de dados. */
export function hydrateStore(entries: { key: string; raw: string }[], clearFirst: boolean) {
  if (clearFirst) {
    for (const k of Object.keys(localStorage)) if (k.startsWith("fv.v2.")) localStorage.removeItem(k);
  }
  for (const e of entries) localStorage.setItem(e.key, e.raw);
  cache.clear();
  listeners.forEach((l) => l());
}

export function localEntries() {
  return Object.keys(localStorage)
    .filter((k) => k.startsWith("fv.v2."))
    .map((key) => ({ key, raw: localStorage.getItem(key)! }));
}

export function writeStore<T>(logicalKey: string, value: T) {
  if (isScoped(logicalKey) && isAllStores()) return; // "Todas as lojas" é só para ver
  const key = scoped(logicalKey);
  const raw = JSON.stringify(value);
  localStorage.setItem(key, raw);
  if (syncs(key)) writeHook?.(key, raw);
  cache.delete(key);
  listeners.forEach((l) => l());
}

/** Grava a chave de uma loja concreta, independentemente da loja ativa. */
export function writeStoreFor<T>(logicalKey: string, id: string, value: T) {
  const key = keyFor(logicalKey, id);
  const raw = JSON.stringify(value);
  localStorage.setItem(key, raw);
  writeHook?.(key, raw);
  cache.delete(key);
  cache.delete(`for:${key}`);
  listeners.forEach((l) => l());
}

function readCachedFor<T>(logicalKey: string, id: string, fallback: () => T): T {
  const key = keyFor(logicalKey, id);
  const raw = localStorage.getItem(key);
  const hit = cache.get(`for:${key}`);
  if (hit && hit.raw === raw) return hit.value as T;
  const value = readStoreFor(logicalKey, id, fallback);
  cache.set(`for:${key}`, { raw, value });
  return value;
}

/** Como useStore, mas para uma loja escolhida (não a ativa). */
export function useStoreFor<T>(key: string, id: string, fallback: () => T) {
  const value = useSyncExternalStore(
    subscribe,
    () => readCachedFor(key, id, fallback),
    () => {
      const k = `for:${key}:${id}`;
      if (!serverCache.has(k)) serverCache.set(k, fallback());
      return serverCache.get(k) as T;
    },
  );
  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      const prev = readStoreFor(key, id, fallback);
      writeStoreFor(key, id, typeof next === "function" ? (next as (p: T) => T)(prev) : next);
    },
    [key, id, fallback],
  );
  return [value, set] as const;
}

const serverCache = new Map<string, unknown>();

export function useStore<T>(key: string, fallback: () => T) {
  const value = useSyncExternalStore(
    subscribe,
    () => readStore(key, fallback),
    () => {
      if (!serverCache.has(key)) serverCache.set(key, fallback());
      return serverCache.get(key) as T;
    },
  );
  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      const prev = readStore(key, fallback);
      writeStore(key, typeof next === "function" ? (next as (p: T) => T)(prev) : next);
    },
    [key, fallback],
  );
  return [value, set] as const;
}

let tick = 0;
listeners.add(() => {
  tick++;
});

/** Número que muda sempre que algum valor guardado muda: usar como dependência de useMemo
 *  em páginas que leem várias chaves com readStore. */
export function useStoreTick() {
  return useSyncExternalStore(subscribe, () => tick, () => 0);
}

const noop = () => () => {};
/** true só no browser, depois da hidratação. */
export function useMounted() {
  return useSyncExternalStore(noop, () => true, () => false);
}

/** Nome da loja ativa. */
export function useActiveStoreName() {
  const [stores] = useStore<Store[]>(STORES_KEY, defaultStores);
  const [active] = useStore<string>(ACTIVE_STORE_KEY, defaultActive);
  if (active === ALL_STORES) return "Todas as lojas";
  return (stores.find((s) => s.id === active) ?? stores[0])?.name ?? "A minha loja";
}
const defaultStores = (): Store[] => [{ id: "main", name: "A minha loja" }];
const defaultActive = () => "main";
