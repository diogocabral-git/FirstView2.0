"use client";

import { useMemo } from "react";
import { readStoreFor } from "@/lib/store";
import { FEED_KEY, FEED_SETTINGS_KEY, defaultFeedSettings, type FeedProduct, type FeedSettings } from "@/lib/product-feed";
import { dayShort } from "@/lib/dates";
import { StoreCards, domainOf, useStores, type CardData } from "@/components/cases/store-overview";
import { COGS_KEY, COLLECTIONS_KEY, SITE_KEY, groupProducts, noSite, type Collection, type SiteSync } from "./collections";
import { shareByTitle } from "@/lib/cost-sheets-core";

const noProducts = (): FeedProduct[] => [];
const noCollections = (): Collection[] => [];
const noCogs = (): Record<string, number> => ({});
const feedDefaults = () => defaultFeedSettings;

/** Primeiro ecrã do Product Feed: um cartão por loja com produtos, coleções e Custo do COG. */
export function FeedStores() {
  const { tick, stores } = useStores();
  const cards = useMemo<CardData[]>(() => {
    void tick;
    return stores.map((store) => {
      const products = readStoreFor<FeedProduct[]>(FEED_KEY, store.id, noProducts);
      const site = readStoreFor<SiteSync>(SITE_KEY, store.id, noSite);
      const own = readStoreFor<Collection[]>(COLLECTIONS_KEY, store.id, noCollections);
      const cogs = readStoreFor<Record<string, number>>(COGS_KEY, store.id, noCogs);
      const feed = readStoreFor<FeedSettings>(FEED_SETTINGS_KEY, store.id, feedDefaults);
      // Mesma conta da página: produtos do CSV + do site, juntos pelo handle.
      const titles = new Map(groupProducts(products).map((i) => [i.key, i.title]));
      for (const p of site.data?.products ?? []) titles.set(p.handle, p.title);
      const keys = new Set(titles.keys());
      const shared = shareByTitle(cogs, [...titles].map(([key, title]) => ({ key, title })));
      const missing = [...keys].filter((k) => shared[k] === undefined).length;
      const collections = (site.data?.collections?.length ?? 0) + own.length;
      const google = products.filter((p) => p.google).length;
      const meta = products.filter((p) => p.meta).length;
      return {
        store,
        domain: domainOf(site.url || feed.storeUrl || ""),
        badge: missing ? `${missing} sem Custo do COG` : undefined,
        bigLabel: "Produtos",
        big: String(keys.size),
        sub: site.syncedAt ? `Atualizado a ${dayShort(site.syncedAt.slice(0, 10))}` : site.url ? "Ainda não atualizado" : "Sem link da loja",
        cells: [
          { label: "Coleções", value: String(collections) },
          { label: "Com Custo do COG", value: String(keys.size - missing), tone: keys.size && !missing ? "success" : undefined },
          { label: "Sem Custo do COG", value: String(missing), tone: missing ? "destructive" : undefined },
          { label: "No feed Google", value: String(google) },
          { label: "No feed Meta", value: String(meta) },
        ],
      };
    });
  }, [tick, stores]);
  return <StoreCards title="Product Feed" subtitle="Escolha uma loja para ver as coleções e os produtos dela." cta="Abrir Product Feed" cards={cards} />;
}
