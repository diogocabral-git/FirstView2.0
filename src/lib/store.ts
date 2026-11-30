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
const GLOBAL_KEYS = new Set([STORES_KEY, ACTIVE_STORE_KEY, "fv.v2.tasks"]);

export function activeStoreId() {
  if (typeof window === "undefined") return "main";
  try {
    const raw = localStorage.getItem(ACTIVE_STORE_KEY);
    return raw ? (JSON.parse(raw) as string) : "main";
  } catch {
    return "main";
  }
}

function scoped(key: string) {
  if (GLOBAL_KEYS.has(key) || !key.startsWith("fv.v2.")) return key;
  const id = activeStoreId();
  return id === "main" ? key : key.replace("fv.v2.", `fv.v2.s.${id}.`);
}

export function setActiveStore(id: string) {
  localStorage.setItem(ACTIVE_STORE_KEY, JSON.stringify(id));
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

export function writeStore<T>(logicalKey: string, value: T) {
  const key = scoped(logicalKey);
  localStorage.setItem(key, JSON.stringify(value));
  cache.delete(key);
  listeners.forEach((l) => l());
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
  return (stores.find((s) => s.id === active) ?? stores[0])?.name ?? "A minha loja";
}
const defaultStores = (): Store[] => [{ id: "main", name: "A minha loja" }];
const defaultActive = () => "main";
