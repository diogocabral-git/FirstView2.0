"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, ShieldCheck, Store, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { blankMonth, monthStorageKey, type DayInput } from "@/lib/profit-sheet";
import { readStore, writeStore } from "@/lib/store";
import { addDays } from "@/lib/dates";

// Ligação só de leitura à Shopify: preenche receita bruta, descontos, reembolsos, encomendas e sessões.
// As credenciais vão direto para o servidor e ficam encriptadas; o browser nunca as volta a ver.

type LinkInfo = {
  shop: string; mode: "credentials" | "oauth" | "token"; lastSyncedAt: string | null; lastError: string | null; currency: string | null; timezone: string | null;
  pending: boolean; authorizeUrl: string | null; redirectUri: string | null;
};
type Status = { canManage: boolean; link: LinkInfo | null };
type SyncedDay = { date: string; gross: number; discounts: number; reversals: number; orders: number; sessions: number | null; atc?: number | null; aov?: number | null; cogs?: number | null; cogsMissing?: string[]; cogsMissingOrders?: Record<string, string[]> };

const when = new Intl.DateTimeFormat("pt-PT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("pt-PT", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtDay = (iso: string) => dayFmt.format(new Date(`${iso}T12:00:00Z`));

/** Grava no browser os mesmos valores que o servidor já gravou na base de dados. */
function applyShopifyDays(days: SyncedDay[]) {
  const byMonth = new Map<string, SyncedDay[]>();
  for (const d of days) byMonth.set(d.date.slice(0, 7), [...(byMonth.get(d.date.slice(0, 7)) ?? []), d]);
  for (const [ym, list] of byMonth) {
    const y = +ym.slice(0, 4);
    const m = +ym.slice(5, 7) - 1;
    const key = monthStorageKey(y, m);
    const patch = new Map(list.map((d) => [d.date, d]));
    writeStore(key, readStore<DayInput[]>(key, () => blankMonth(y, m)).map((d) => {
      const p = patch.get(d.date);
      if (!p) return d;
      const aov = p.orders > 0 && typeof p.aov === "number" ? p.aov : p.orders > 0 ? Math.round(((p.gross - p.discounts) / p.orders) * 100) / 100 : d.aov;
      return { ...d, gross: p.gross, discounts: p.discounts, reversals: p.reversals, orders: p.orders, aov, ...(p.sessions !== null ? { sessions: p.sessions } : {}), ...(p.atc !== undefined && p.atc !== null ? { atc: p.atc } : {}), ...(p.cogs !== undefined && p.cogs !== null ? { cogs: p.cogs, cogsMissing: p.cogsMissing ?? [], cogsMissingOrders: p.cogsMissingOrders ?? {} } : {}) };
    }));
  }
}

async function call<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, { ...init, headers: { "Content-Type": "application/json" } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || `Erro ${res.status}`);
  return body;
}

const RETURNED: Record<string, string> = {
  "ligado": "Loja autorizada e ligada. Carrega em \"Sincronizar\" para preencher a Profit Sheet.",
  "expirado": "O link de autorização expirou. Carrega outra vez em \"Autorizar na Shopify\".",
  "erro-permissoes": "A app pediu permissões de escrita. Na versão da app deixa só read_orders e read_reports e autoriza outra vez.",
  "erro-assinatura": "A resposta da Shopify não confirmou. Verifica se o Client secret está certo.",
};

export function ShopifyLink({ storeId, storeName, returned, onClose, onSynced }: {
  storeId: string; storeName: string; returned?: string | null; onClose: () => void; onSynced: (from: string, to: string) => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(() => (returned && returned !== "ligado" ? RETURNED[returned] ?? "A autorização na Shopify não terminou. Tenta outra vez." : null));
  const [done, setDone] = useState<string | null>(() => (returned === "ligado" ? RETURNED.ligado : null));

  // Tira o ?shopify=… do endereço depois de o ler.
  useEffect(() => {
    if (returned) window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
  }, [returned]);
  const [form, setForm] = useState({ shop: "", clientId: "", secret: "" });

  const [version, setVersion] = useState(0);
  const load = useCallback(async () => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    call<Status>(`/api/shopify/link?store=${encodeURIComponent(storeId)}`)
      .then((s) => !cancelled && setStatus(s))
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Não foi possível ver a ligação.");
        setStatus({ canManage: false, link: null });
      });
    return () => {
      cancelled = true;
    };
  }, [storeId, version]);

  async function run(kind: string, fn: () => Promise<void>) {
    setBusy(kind);
    setError(null);
    setDone(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Algo correu mal.");
    } finally {
      setBusy(null);
    }
  }

  const connect = () => run("connect", async () => {
    const r = await call<{ name?: string; shop: string; pending?: boolean }>("/api/shopify/link", { method: "POST", body: JSON.stringify({ store: storeId, ...form }) });
    setForm({ shop: "", clientId: "", secret: "" });
    setDone(r.pending ? "Credenciais guardadas. Falta autorizar a app na loja (passos abaixo)." : `Ligado a ${r.name} (${r.shop}). Agora carrega em "Sincronizar".`);
    await load();
  });

  // Atualiza todos os dias, do primeiro com dados até ontem, um mês de cada vez.
  const sync = () => run("sync", async () => {
    const plan = await call<{ from: string; to: string }>("/api/shopify/sync", { method: "POST", body: JSON.stringify({ store: storeId, plan: true }) });
    type Res = { from: string; to: string; days: SyncedDay[]; source: "reports" | "orders"; sessions: boolean; converted: string | null; cogs: { days: number; missing: string[] } | null };
    const chunks: { from: string; to: string }[] = [];
    for (let start = plan.from; start <= plan.to; ) {
      const monthEnd = addDays(`${addDays(`${start.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);
      const end = monthEnd < plan.to ? monthEnd : plan.to;
      chunks.push({ from: start, to: end });
      start = addDays(end, 1);
    }
    let r: Res | null = null;
    const missing = new Set<string>();
    let total = 0;
    for (const [i, c] of chunks.entries()) {
      setDone(`A sincronizar ${fmtDay(c.from)} a ${fmtDay(c.to)} (${i + 1} de ${chunks.length})…`);
      r = await call<Res>("/api/shopify/sync", { method: "POST", body: JSON.stringify({ store: storeId, ...c }) });
      applyShopifyDays(r.days);
      total += r.days.length;
      r.cogs?.missing.forEach((m) => missing.add(m));
    }
    if (!r) return;
    r = { ...r, from: plan.from, cogs: r.cogs ? { ...r.cogs, missing: [...missing].sort() } : null };
    const notes = [
      !r.cogs ? "COGS não preenchido (ainda não há custos no Product Feed)" : r.cogs.missing.length ? `COGS sem custo para: ${r.cogs.missing.slice(0, 5).join(", ")}${r.cogs.missing.length > 5 ? ` e mais ${r.cogs.missing.length - 5}` : ""}` : null,
      r.converted ? `valores convertidos de ${r.converted} para EUR ao câmbio de cada dia (BCE)` : null,
      r.source === "orders" ? "valores calculados a partir das encomendas (a app não tem acesso aos relatórios)" : null,
      r.sessions ? null : "sem sessões (falta a permissão read_reports)",
    ].filter(Boolean);
    setDone(`${total} dias atualizados (${fmtDay(r.from)} a ${fmtDay(r.to)})${notes.length ? ` · ${notes.join(" · ")}` : ""}.`);
    onSynced(r.from, r.to);
    await load();
  });

  const disconnect = () => run("delete", async () => {
    await call(`/api/shopify/link?store=${encodeURIComponent(storeId)}`, { method: "DELETE" });
    setDone("Ligação removida. Os valores já sincronizados ficam na Profit Sheet.");
    await load();
  });

  const link = status?.link;
  const input = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">Shopify · {storeName}</h3>
          <p className="text-sm text-muted-foreground">
            Preenche receita bruta, descontos, reembolsos, encomendas, AOV, sessões, ATC e COGS (produtos vendidos × custos do Product Feed), sempre em euros. Anúncios e notas não mudam.
          </p>
        </div>
        <button aria-label="Fechar" onClick={onClose} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
      </div>

      <p className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" />
        Só leitura: a plataforma nunca altera produtos, preços, tema ou feed. A loja e o Google Merchant Center ficam iguais.
      </p>

      {!status ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> A verificar a ligação…</div>
      ) : link?.pending ? (
        <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm">
          <p className="font-medium text-amber-300">Falta autorizar a app na loja {link.shop}</p>
          {status.canManage ? (
            <>
              <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                <li>
                  No Dev Dashboard, abre a app → <b>Configuration</b> (ou na versão) → <b>Allowed redirection URL(s)</b>, adiciona este endereço e faz <b>Release</b>:
                  <code className="mt-1 block break-all rounded bg-background px-2 py-1 text-foreground">{link.redirectUri}</code>
                </li>
                <li>Carrega em <b>Autorizar na Shopify</b>. A Shopify mostra que a app só <b>lê</b> encomendas e relatórios. Aceita.</li>
              </ol>
              <div className="flex flex-wrap items-center gap-2">
                {link.authorizeUrl && (
                  <a href={link.authorizeUrl} className="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground">Autorizar na Shopify</a>
                )}
                <button onClick={() => link.redirectUri && navigator.clipboard?.writeText(link.redirectUri)} className="rounded-lg border border-border px-3 py-1.5 hover:bg-muted">Copiar endereço</button>
                <button onClick={disconnect} disabled={!!busy} className="rounded-lg px-3 py-1.5 text-muted-foreground hover:bg-muted hover:text-red-400">Cancelar</button>
              </div>
            </>
          ) : (
            <p className="text-muted-foreground">Pede ao dono ou a um administrador para terminar a autorização.</p>
          )}
        </div>
      ) : link ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
          <Store className="size-4 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">{link.shop}</p>
            <p className="text-sm text-muted-foreground">
              {link.lastSyncedAt ? `Última sincronização: ${when.format(new Date(link.lastSyncedAt))}` : "Ainda não sincronizado"} · cada dia é preenchido às 00:10 do dia seguinte
            </p>
            {link.lastError && <p className="mt-1 text-sm text-red-400">Último erro: {link.lastError}</p>}
          </div>
          <button onClick={sync} disabled={!!busy} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50">
            <RefreshCw className={cn("size-3.5", busy === "sync" && "animate-spin")} /> Sincronizar todos os dias
          </button>
          {status.canManage && (
            <button aria-label="Desligar a Shopify" onClick={disconnect} disabled={!!busy} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-red-400"><Trash2 className="size-4" /></button>
          )}
        </div>
      ) : !status.canManage ? (
        <p className="text-sm text-muted-foreground">Esta loja ainda não está ligada à Shopify. Pede ao dono ou a um administrador para a ligar.</p>
      ) : (
        <form
          className="grid gap-3 sm:grid-cols-3"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Loja (.myshopify.com)</span>
            <input className={input} placeholder="a-minha-loja.myshopify.com" value={form.shop} onChange={(e) => setForm({ ...form, shop: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Client ID</span>
            <input className={input} value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Client secret</span>
            <input className={input} type="password" autoComplete="new-password" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} />
          </label>
          <div className="flex items-center gap-3 sm:col-span-3">
            <button type="submit" disabled={!!busy || !form.shop || !form.secret} className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
              {busy === "connect" && <Loader2 className="size-4 animate-spin" />} Ligar e testar
            </button>
            <span className="text-xs text-muted-foreground">As credenciais ficam encriptadas no servidor e não voltam a aparecer aqui.</span>
          </div>
        </form>
      )}

      {error && <p className="text-sm text-red-400">{error}</p>}
      {done && <p className="text-sm text-emerald-400">{done}</p>}
    </div>
  );
}
