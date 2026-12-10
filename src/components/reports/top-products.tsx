"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { ALL_STORES, activeStoreId } from "@/lib/store";
import { useStores } from "@/components/cases/store-overview";
import { collectionsFinder } from "@/components/learning/learning-sheet";
import { fmtMoney } from "@/components/profit-sheet/format";
import type { TopProduct } from "@/lib/shopify-sync";

// Produtos mais vendidos no dia (Daily Reports) ou na semana (Week Reports), com as coleções de cada um.

type Row = TopProduct & { collections: string[]; store?: string };
type Res = { products?: TopProduct[]; linked?: boolean; error?: string };

export function TopProducts({ from, to, page, label }: { from: string; to: string; page: "/daily-reports" | "/week-reports"; label: string }) {
  const active = activeStoreId();
  const { stores } = useStores();
  const ids = active === ALL_STORES ? stores.map((s) => s.id) : [active];
  const key = `${ids.join(",")}|${from}|${to}`;
  const [state, setState] = useState<{ key: string; rows: Row[]; linked: number; error: string | null } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [collection, setCollection] = useState("");

  useEffect(() => {
    let alive = true;
    Promise.all(ids.map(async (id) => {
      const res = await fetch("/api/shopify/top-products", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ store: id, from, to, page }) })
        .then((r) => r.json() as Promise<Res>)
        .catch(() => ({ error: "Não foi possível ligar ao servidor." }) as Res);
      const find = collectionsFinder(id);
      const name = stores.find((s) => s.id === id)?.name;
      return { res, rows: (res.products ?? []).map((p) => ({ ...p, collections: find.of(p.title), store: ids.length > 1 ? name : undefined })) };
    })).then((all) => {
      if (!alive) return;
      const rows = all.flatMap((x) => x.rows).sort((a, b) => b.units - a.units || b.sales - a.sales);
      setState({ key, rows, linked: all.filter((x) => x.res.linked).length, error: all.find((x) => x.res.error)?.res.error ?? null });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const ready = state?.key === key;
  const allRows = ready ? state.rows : [];
  // Coleções dos produtos vendidos no período, das que venderam mais unidades para as que venderam menos.
  const collectionUnits = new Map<string, number>();
  for (const r of allRows) for (const c of r.collections.length ? r.collections : ["Sem coleção"]) collectionUnits.set(c, (collectionUnits.get(c) ?? 0) + r.units);
  const collectionList = [...collectionUnits.entries()].sort((a, b) => b[1] - a[1]);
  const chosen = collectionUnits.has(collection) ? collection : "";
  const rows = chosen ? allRows.filter((r) => (r.collections.length ? r.collections : ["Sem coleção"]).includes(chosen)) : allRows;
  const visible = showAll ? rows : rows.slice(0, 10);
  const max = Math.max(...rows.map((r) => r.units), 1);

  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">Produtos mais vendidos</h3>
        <div className="flex flex-wrap items-center gap-3">
          {collectionList.length > 0 && (
            <select value={chosen} onChange={(e) => setCollection(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-1.5 text-sm">
              <option value="">Todas as coleções</option>
              {collectionList.map(([c, u]) => <option key={c} value={c}>{c} ({u})</option>)}
            </select>
          )}
          <span className="text-xs text-muted-foreground">{label} · unidades vendidas e vendas líquidas</span>
        </div>
      </div>
      {!ready ? (
        <div className="flex h-32 items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" /> A ler as vendas da Shopify…</div>
      ) : state.error && !allRows.length ? (
        <p className="text-sm text-red-400">{state.error}</p>
      ) : !state.linked ? (
        <p className="text-sm text-muted-foreground">Esta loja ainda não está ligada à Shopify. Liga-a na Profit Sheet para veres os produtos mais vendidos.</p>
      ) : !allRows.length ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Sem vendas neste período.</p>
      ) : (
        <>
          <ul className="space-y-3">
            {visible.map((r) => (
              <li key={`${r.store ?? ""}|${r.title}`} title={`${r.title}: ${r.units} unidades · ${fmtMoney(r.sales)} · ${r.orders} encomendas`}>
                <div className="mb-1 flex justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <div className="truncate">{r.title}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {r.store && <span className="mr-1 rounded bg-muted px-1.5 py-0.5">{r.store}</span>}
                      {r.collections.length ? r.collections.join(" · ") : "Sem coleção"}
                    </div>
                  </div>
                  <span className="shrink-0 tabular-nums text-muted-foreground"><span className="font-medium text-foreground">{fmtMoney(r.sales)}</span> · {r.units}</span>
                </div>
                <div className="h-2 rounded-full bg-muted">
                  <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.max(2, (r.units / max) * 100)}%` }} />
                </div>
              </li>
            ))}
          </ul>
          {rows.length > 10 && (
            <button onClick={() => setShowAll((v) => !v)} className="mt-4 text-sm text-primary hover:underline">{showAll ? "Mostrar só os 10 primeiros" : `Ver todos (${rows.length})`}</button>
          )}
        </>
      )}
    </section>
  );
}
