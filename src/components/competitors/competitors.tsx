"use client";

import { createContext, useContext, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Archive, ArchiveRestore, ChevronLeft, Eye, ExternalLink, Pencil, Plus, Search, Store as StoreIcon, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { BRAND_COMPANIES_KEY, BRAND_STORES_KEY, COMPANIES_KEY, useMounted, useStore, type Company } from "@/lib/store";
import { dayShort, todayInLisbon } from "@/lib/dates";

type WatchedProduct = { id: string; name: string; url: string; price: number | null };
type WatchedCollection = { id: string; name: string; url: string };

type Competitor = {
  id: string;
  /** Empresa concorrente a que a loja pertence. */
  companyId?: string;
  name: string;
  url: string;
  niche: string;
  country: string;
  notes: string;
  archived: boolean;
  lastChecked: string | null;
  products: WatchedProduct[];
  /** Coleções best sellers da loja. */
  collections?: WatchedCollection[];
};

/** A mesma página serve para Competitors e Brands, cada uma com os seus dados. */
export type Kind = "competitors" | "brands";
const CFG = {
  competitors: {
    companiesKey: COMPANIES_KEY,
    storesKey: "fv.v2.competitors",
    base: "/competitors",
    title: "Competitors",
    subtitle: "As empresas concorrentes que acompanhas. Abre uma para ver as lojas dela.",
    back: "Empresas concorrentes",
    newCompany: "Nova empresa concorrente",
    newStore: "Nova loja concorrente",
    editStore: "Editar loja concorrente",
  },
  brands: {
    companiesKey: BRAND_COMPANIES_KEY,
    storesKey: BRAND_STORES_KEY,
    base: "/brands",
    title: "Brands",
    subtitle: "As marcas que acompanhas. Abre uma para ver as lojas dela.",
    back: "Brands",
    newCompany: "Nova empresa",
    newStore: "Nova loja",
    editStore: "Editar loja",
  },
} as const;
type Cfg = (typeof CFG)[Kind];
const CfgCtx = createContext<Cfg>(CFG.competitors);
const useCfg = () => useContext(CfgCtx);
const empty = (): Competitor[] => [];
const uid = () => Math.random().toString(36).slice(2, 10);

function domainOf(url: string) {
  try {
    return new URL(url.startsWith("http") ? url : `https://${url}`).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const href = (url: string) => (url.startsWith("http") ? url : `https://${url}`);
/** Google Ads Transparency Center, pesquisa pelo domínio em "Qualquer local". */
const googleAds = (domain: string) => `https://adstransparency.google.com/?region=anywhere&domain=${encodeURIComponent(domain)}`;
const adLibrary = (q: string) =>
  `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&search_type=keyword_unordered&q=${encodeURIComponent(q)}`;

export function Competitors({ kind = "competitors" }: { kind?: Kind }) {
  const mounted = useMounted();
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return (
    <CfgCtx.Provider value={CFG[kind]}>
      <Inner key={kind} />
    </CfgCtx.Provider>
  );
}

const companiesFallback = (): Company[] => [];
const NO_COMPANY = "sem-empresa";

const staleDate = (today: string) => new Date(Date.parse(today) - 7 * 864e5).toISOString().slice(0, 10);

/** Lista de concorrentes de uma empresa (as lojas sem empresa ficam em "Sem empresa"). */
function useCompanyData() {
  const cfg = useCfg();
  const [companies, setCompanies] = useStore<Company[]>(cfg.companiesKey, companiesFallback);
  const [list, setList] = useStore<Competitor[]>(cfg.storesKey, empty);
  const known = new Set(companies.map((c) => c.id));
  const storesOf = (id: string) => list.filter((c) => (id === NO_COMPANY ? !c.companyId || !known.has(c.companyId) : c.companyId === id));
  const orphans = storesOf(NO_COMPANY);
  const all: Company[] = [...companies, ...(orphans.length ? [{ id: NO_COMPANY, name: "Sem empresa" }] : [])];
  return { companies, setCompanies, list, setList, storesOf, all };
}

/* ---------------- página inicial: só as empresas ---------------- */

function Inner() {
  const cfg = useCfg();
  const [today] = useState(todayInLisbon);
  const { setCompanies, setList, storesOf, all } = useCompanyData();
  const [editing, setEditing] = useState<Company | "new" | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [query, setQuery] = useState("");

  const visible = all
    .filter((c) => !!c.archived === showArchived)
    .filter((c) => !query || `${c.name} ${c.url ?? ""} ${c.niche ?? ""} ${c.country ?? ""} ${storesOf(c.id).map((s) => s.name).join(" ")}`.toLowerCase().includes(query.toLowerCase()));
  const activeCount = all.filter((c) => !c.archived).length;

  const updateCompany = (id: string, patch: Partial<Company>) => setCompanies((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{cfg.title}</h1>
          <p className="text-muted-foreground">{cfg.subtitle}</p>
        </div>
        <button onClick={() => setEditing("new")} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
          <Plus className="size-4" /> Nova empresa
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-lg border border-border bg-card p-0.5 text-sm">
          <button onClick={() => setShowArchived(false)} className={cn("rounded-md px-3 py-1.5", !showArchived ? "bg-muted font-medium" : "text-muted-foreground")}>A seguir ({activeCount})</button>
          <button onClick={() => setShowArchived(true)} className={cn("rounded-md px-3 py-1.5", showArchived ? "bg-muted font-medium" : "text-muted-foreground")}>Arquivadas ({all.length - activeCount})</button>
        </div>
        <label className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-sm">
          <Search className="size-4 text-muted-foreground" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Procurar" className="w-28 bg-transparent outline-none sm:w-40" />
        </label>
      </div>

      {editing && (
        <CompanyForm
          initial={editing === "new" ? null : editing}
          onCancel={() => setEditing(null)}
          onSave={(c) => {
            setCompanies((prev) => (prev.some((p) => p.id === c.id) ? prev.map((p) => (p.id === c.id ? c : p)) : [...prev, c]));
            setEditing(null);
          }}
        />
      )}

      {visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card py-16 text-center text-muted-foreground">
          {showArchived ? "Nenhuma empresa arquivada." : (
            <>Ainda não acompanhas nenhuma empresa. <button onClick={() => setEditing("new")} className="text-primary hover:underline">Adicionar empresa</button></>
          )}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {visible.map((c) => (
            <CompanyCard
              key={c.id}
              c={c}
              stores={storesOf(c.id)}
              today={today}
              onEdit={c.id === NO_COMPANY ? undefined : () => setEditing(c)}
              onArchive={c.id === NO_COMPANY ? undefined : () => updateCompany(c.id, { archived: !c.archived })}
              onDelete={c.id === NO_COMPANY ? undefined : () => {
                const n = storesOf(c.id).length;
                if (n > 0 && !window.confirm(`Apagar ${c.name} e as ${n} lojas dela?`)) return;
                setCompanies((prev) => prev.filter((p) => p.id !== c.id));
                setList((prev) => prev.filter((s) => s.companyId !== c.id));
              }}
            />
          ))}
        </div>
      )}
          </div>
  );
}

function Logo({ name, url }: { name: string; url?: string }) {
  const domain = url ? domainOf(url) : "";
  return domain ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`https://www.google.com/s2/favicons?domain=${domain}&sz=64`} alt="" className="size-10 shrink-0 rounded-lg bg-muted" />
  ) : (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-lg font-semibold text-primary">{name.trim().charAt(0).toUpperCase() || "?"}</span>
  );
}

function CompanyCard({ c, stores, today, onEdit, onArchive, onDelete }: {
  c: Company;
  stores: Competitor[];
  today: string;
  onEdit?: () => void;
  onArchive?: () => void;
  onDelete?: () => void;
}) {
  const following = stores.filter((s) => !s.archived);
  const stale = following.filter((s) => !s.lastChecked || s.lastChecked < staleDate(today)).length;
  const link = `${useCfg().base}/empresa#${c.id}`;
  return (
    <div className="flex flex-col rounded-xl border border-border bg-card transition-colors hover:border-primary/50">
      <div className="flex items-start justify-between gap-3 border-b border-border p-4">
        <Link href={link} className="flex min-w-0 items-center gap-3">
          <Logo name={c.name} url={c.url} />
          <div className="min-w-0">
            <p className="truncate font-semibold hover:text-primary">{c.name}</p>
            {c.url ? (
              <span className="block truncate text-sm text-muted-foreground">{domainOf(c.url)}</span>
            ) : (
              <span className="block truncate text-sm text-muted-foreground">{following.length === 1 ? "1 loja" : `${following.length} lojas`}</span>
            )}
          </div>
        </Link>
        {(onEdit || onArchive || onDelete) && (
          <div className="flex shrink-0 gap-1">
            {onEdit && <button aria-label="Editar" onClick={onEdit} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil className="size-4" /></button>}
            {onArchive && (
              <button aria-label={c.archived ? "Voltar a seguir" : "Arquivar"} onClick={onArchive} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                {c.archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
              </button>
            )}
            {onDelete && <button aria-label="Apagar" onClick={onDelete} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-red-400"><Trash2 className="size-4" /></button>}
          </div>
        )}
      </div>

      <div className="space-y-3 p-4 text-sm">
        <div className="flex flex-wrap gap-2">
          {c.niche && <span className="rounded bg-muted px-2 py-0.5 text-xs">{c.niche}</span>}
          {c.country && <span className="rounded bg-muted px-2 py-0.5 text-xs">{c.country}</span>}
          <span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">{following.length === 1 ? "1 loja" : `${following.length} lojas`}</span>
          {stale > 0 && <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs text-amber-400">{stale} por ver há +7 dias</span>}
        </div>
        {c.notes && <p className="line-clamp-2 whitespace-pre-wrap text-muted-foreground">{c.notes}</p>}
        <div className="flex flex-wrap gap-2">
          <Link href={link} className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 hover:bg-muted">
            <StoreIcon className="size-3.5" /> Ver lojas
          </Link>
          {c.id !== NO_COMPANY && <GoogleAdsCompanyButton c={c} />}
        </div>
      </div>

      {following.length > 0 && (
        <div className="mt-auto border-t border-border px-4 py-3">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Lojas</p>
          <div className="flex flex-wrap gap-1.5">
            {following.map((s) => (
              <Link key={s.id} href={link} className="rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground">{s.name}</Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Anúncios da empresa no Google Ads Transparency, pelo nome do anunciante.
 *  O Google não aceita o nome no endereço: se a empresa tiver o link da página de anunciante guardado
 *  abre-o diretamente; senão abre a pesquisa em "Qualquer local" e copia o nome para colar. */
function GoogleAdsCompanyButton({ c }: { c: Company }) {
  const [copied, setCopied] = useState(false);
  const cls = "flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 hover:bg-muted";
  if (c.googleAdsUrl) {
    return (
      <a href={withAnywhere(c.googleAdsUrl)} target="_blank" rel="noreferrer" className={cls}>
        Anúncios no Google <ExternalLink className="size-3" />
      </a>
    );
  }
  return (
    <a
      href="https://adstransparency.google.com/?region=anywhere"
      target="_blank"
      rel="noreferrer"
      onClick={() => {
        navigator.clipboard?.writeText(c.name).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 4000);
        }, () => {});
      }}
      title={`Abre o Google Ads Transparency e copia "${c.name}" para colares na pesquisa`}
      className={cls}
    >
      {copied ? `"${c.name}" copiado, cola na pesquisa` : "Anúncios no Google"} <ExternalLink className="size-3" />
    </a>
  );
}

/** Garante o filtro "Qualquer local" num link do Google Ads Transparency. */
function withAnywhere(url: string) {
  try {
    const u = new URL(href(url));
    u.searchParams.set("region", "anywhere");
    return u.toString();
  } catch {
    return url;
  }
}

function CompanyForm({ initial, onSave, onCancel }: { initial: Company | null; onSave: (c: Company) => void; onCancel: () => void }) {
  const cfg = useCfg();
  const [v, setV] = useState({
    name: initial?.name ?? "",
    url: initial?.url ?? "",
    niche: initial?.niche ?? "",
    country: initial?.country ?? "",
    notes: initial?.notes ?? "",
    googleAdsUrl: initial?.googleAdsUrl ?? "",
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!v.name.trim()) return;
        onSave({
          ...(initial ?? {}),
          id: initial?.id ?? `co${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
          name: v.name.trim(),
          url: v.url.trim() || undefined,
          niche: v.niche.trim() || undefined,
          country: v.country.trim() || undefined,
          notes: v.notes.trim() || undefined,
          googleAdsUrl: v.googleAdsUrl.trim() || undefined,
        });
      }}
      className="space-y-4 rounded-xl border border-border bg-card p-5"
    >
      <h3 className="font-semibold">{initial ? "Editar empresa" : cfg.newCompany}</h3>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Nome da empresa *</span><input autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Ex.: Art Prestige LLC" className={inputCls} /></label>
        <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Site</span><input value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} placeholder="empresa.com" className={inputCls} /></label>
        <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Nicho</span><input value={v.niche} onChange={(e) => setV({ ...v, niche: e.target.value })} placeholder="Ex.: roupa" className={inputCls} /></label>
        <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Mercado</span><input value={v.country} onChange={(e) => setV({ ...v, country: e.target.value })} placeholder="Ex.: Estados Unidos" className={inputCls} /></label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2 lg:col-span-4">
          <span className="text-muted-foreground">Página da empresa no Google Ads Transparency (opcional)</span>
          <input value={v.googleAdsUrl} onChange={(e) => setV({ ...v, googleAdsUrl: e.target.value })} placeholder="https://adstransparency.google.com/advertiser/AR…" className={inputCls} />
          <span className="text-xs text-muted-foreground">Pesquisa o nome da empresa no Google Ads Transparency, abre o anunciante e cola aqui o link. O botão passa a abrir diretamente os anúncios dela.</span>
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2 lg:col-span-4"><span className="text-muted-foreground">Notas</span><textarea rows={2} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} placeholder="Como trabalham, que mercados, ofertas…" className={inputCls} /></label>
      </div>
      <div className="flex gap-2">
        <button disabled={!v.name.trim()} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Guardar</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </form>
  );
}

/* ---------------- página da empresa: as lojas dela ---------------- */

const subscribeHash = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

export function CompanyPage({ kind = "competitors" }: { kind?: Kind }) {
  const mounted = useMounted();
  const id = useSyncExternalStore(subscribeHash, () => decodeURIComponent(window.location.hash.slice(1)), () => "");
  if (!mounted) return <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />;
  return (
    <CfgCtx.Provider value={CFG[kind]}>
      <CompanyInner key={`${kind}:${id}`} id={id} />
    </CfgCtx.Provider>
  );
}

function CompanyInner({ id }: { id: string }) {
  const [today] = useState(todayInLisbon);
  const { companies, setCompanies, setList, storesOf, all } = useCompanyData();
  const company = all.find((c) => c.id === id);
  const [editing, setEditing] = useState<Competitor | "new" | null>(null);
  const [editingCompany, setEditingCompany] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [query, setQuery] = useState("");

  if (!company) {
    return (
      <div className="space-y-4">
        <BackLink />
        <div className="rounded-xl border border-dashed border-border bg-card py-16 text-center text-muted-foreground">Esta empresa já não existe.</div>
      </div>
    );
  }

  const stores = storesOf(company.id);
  const visible = stores
    .filter((c) => c.archived === showArchived)
    .filter((c) => !query || `${c.name} ${c.url} ${c.niche} ${c.country}`.toLowerCase().includes(query.toLowerCase()));
  const activeCount = stores.filter((c) => !c.archived).length;
  const stale = stores.filter((c) => !c.archived && (!c.lastChecked || c.lastChecked < staleDate(today))).length;
  const update = (sid: string, patch: Partial<Competitor>) => setList((prev) => prev.map((c) => (c.id === sid ? { ...c, ...patch } : c)));
  const real = company.id !== NO_COMPANY;

  return (
    <div className="space-y-6">
      <BackLink />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <Logo name={company.name} url={company.url} />
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-2xl font-semibold">
              <span className="truncate">{company.name}</span>
              {real && (
                <button aria-label="Editar empresa" onClick={() => setEditingCompany((x) => !x)} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil className="size-4" /></button>
              )}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {company.url && (
                <a href={href(company.url)} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-primary">{domainOf(company.url)} <ExternalLink className="size-3" /></a>
              )}
              {company.niche && <span className="rounded bg-muted px-2 py-0.5 text-xs text-foreground">{company.niche}</span>}
              {company.country && <span className="rounded bg-muted px-2 py-0.5 text-xs text-foreground">{company.country}</span>}
              <span>{activeCount === 1 ? "1 loja" : `${activeCount} lojas`}</span>
            </div>
          </div>
        </div>
        <button onClick={() => setEditing("new")} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
          <Plus className="size-4" /> Adicionar loja
        </button>
      </div>
      {company.notes && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{company.notes}</p>}

      {editingCompany && real && (
        <CompanyForm
          initial={company}
          onCancel={() => setEditingCompany(false)}
          onSave={(c) => {
            setCompanies((prev) => prev.map((p) => (p.id === c.id ? c : p)));
            setEditingCompany(false);
          }}
        />
      )}

      {editing && (
        <CompetitorForm
          initial={editing === "new" ? null : editing}
          companies={companies}
          companyId={real ? company.id : (companies[0]?.id ?? "")}
          onCancel={() => setEditing(null)}
          onSave={(c) => {
            setList((prev) => (prev.some((p) => p.id === c.id) ? prev.map((p) => (p.id === c.id ? c : p)) : [...prev, c]));
            setEditing(null);
          }}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-lg border border-border bg-card p-0.5 text-sm">
          <button onClick={() => setShowArchived(false)} className={cn("rounded-md px-3 py-1.5", !showArchived ? "bg-muted font-medium" : "text-muted-foreground")}>A seguir ({activeCount})</button>
          <button onClick={() => setShowArchived(true)} className={cn("rounded-md px-3 py-1.5", showArchived ? "bg-muted font-medium" : "text-muted-foreground")}>Arquivadas ({stores.length - activeCount})</button>
        </div>
        <div className="flex items-center gap-3">
          {stale > 0 && !showArchived && <span className="text-sm text-amber-400">{stale} por ver há mais de 7 dias</span>}
          <label className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-sm">
            <Search className="size-4 text-muted-foreground" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Procurar" className="w-28 bg-transparent outline-none sm:w-40" />
          </label>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card py-16 text-center text-muted-foreground">
          {showArchived ? "Nenhuma loja arquivada." : (
            <>{company.name} ainda não tem lojas. <button onClick={() => setEditing("new")} className="text-primary hover:underline">Adicionar loja</button></>
          )}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {visible.map((c) => (
            <div key={c.id} id={c.id} className="scroll-mt-20">
              <CompetitorCard
                c={c}
                today={today}
                onEdit={() => setEditing(c)}
                onDelete={() => setList((prev) => prev.filter((p) => p.id !== c.id))}
                onUpdate={(patch) => update(c.id, patch)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function BackLink() {
  const cfg = useCfg();
  return (
    <Link href={cfg.base} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ChevronLeft className="size-4" /> {cfg.back}
    </Link>
  );
}

function CompetitorCard({ c, today, onEdit, onDelete, onUpdate }: {
  c: Competitor;
  today: string;
  onEdit: () => void;
  onDelete: () => void;
  onUpdate: (patch: Partial<Competitor>) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [p, setP] = useState({ name: "", url: "" });
  const domain = domainOf(c.url);
  const collections = c.collections ?? [];

  return (
    <div className="flex flex-col rounded-xl border border-border bg-card">
      <div className="flex items-start justify-between gap-3 border-b border-border p-4">
        <div className="flex min-w-0 items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`https://www.google.com/s2/favicons?domain=${domain}&sz=64`} alt="" className="size-9 rounded-lg bg-muted" />
          <div className="min-w-0">
            <p className="truncate font-semibold">{c.name}</p>
            <a href={href(c.url)} target="_blank" rel="noreferrer" className="flex items-center gap-1 truncate text-sm text-muted-foreground hover:text-primary">
              {domain} <ExternalLink className="size-3" />
            </a>
          </div>
        </div>
        <div className="flex shrink-0 gap-1">
          <button aria-label="Editar" onClick={onEdit} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil className="size-4" /></button>
          <button aria-label={c.archived ? "Voltar a seguir" : "Arquivar"} onClick={() => onUpdate({ archived: !c.archived })} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
            {c.archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
          </button>
          <button aria-label="Apagar" onClick={onDelete} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-red-400"><Trash2 className="size-4" /></button>
        </div>
      </div>

      <div className="space-y-3 p-4 text-sm">
        <dl className="grid grid-cols-2 gap-2">
          <div className="rounded-lg bg-muted/60 px-3 py-2">
            <dt className="text-xs text-muted-foreground">Nicho</dt>
            <dd className="truncate font-medium">{c.niche || <span className="text-muted-foreground/60">—</span>}</dd>
          </div>
          <div className="rounded-lg bg-muted/60 px-3 py-2">
            <dt className="text-xs text-muted-foreground">Mercado</dt>
            <dd className="truncate font-medium">{c.country || <span className="text-muted-foreground/60">—</span>}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-2">
          <span className={cn("rounded px-2 py-0.5 text-xs", c.lastChecked === today ? "bg-emerald-500/15 text-emerald-400" : "bg-muted text-muted-foreground")}>
            {c.lastChecked ? `Visto ${c.lastChecked === today ? "hoje" : `a ${dayShort(c.lastChecked)}`}` : "Nunca visto"}
          </span>
        </div>
        {c.notes && <p className="whitespace-pre-wrap text-muted-foreground">{c.notes}</p>}
        <div className="flex flex-wrap gap-2">
          <a href={adLibrary(domain)} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 hover:bg-muted">
            Anúncios na Meta <ExternalLink className="size-3" />
          </a>
          <a href={googleAds(domain)} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 hover:bg-muted">
            Anúncios no Google <ExternalLink className="size-3" />
          </a>
          <button onClick={() => onUpdate({ lastChecked: today })} className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 hover:bg-muted">
            <Eye className="size-3.5" /> Marcar como visto
          </button>
        </div>
      </div>

      <div className="mt-auto border-t border-border">
        <p className="px-4 pt-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Coleções best sellers</p>
        <ul className="divide-y divide-border text-sm">
          {collections.map((col) => (
            <li key={col.id} className="group flex items-center justify-between gap-2 px-4 py-2">
              <a href={href(col.url)} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1.5 hover:text-primary">
                <span className="truncate">{col.name || col.url}</span> <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
              </a>
              <button aria-label="Remover coleção" onClick={() => onUpdate({ collections: collections.filter((x) => x.id !== col.id) })} className="shrink-0 text-muted-foreground hover:text-red-400 md:invisible md:group-hover:visible"><X className="size-3.5" /></button>
            </li>
          ))}
        </ul>
        {adding ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!p.url.trim()) return;
              onUpdate({ collections: [...collections, { id: uid(), name: p.name.trim(), url: p.url.trim() }] });
              setP({ name: "", url: "" });
              setAdding(false);
            }}
            className="grid gap-2 p-3 sm:grid-cols-[1fr_1.4fr_auto]"
          >
            <input autoFocus placeholder="Nome (ex.: Vestidos)" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} className={inputCls} />
            <input placeholder="Link da coleção *" value={p.url} onChange={(e) => setP({ ...p, url: e.target.value })} className={inputCls} />
            <div className="flex gap-1">
              <button className="rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground">OK</button>
              <button type="button" onClick={() => setAdding(false)} className="rounded-lg px-2 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
            </div>
          </form>
        ) : (
          <button onClick={() => setAdding(true)} className="flex w-full items-center justify-center gap-1.5 py-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
            <Plus className="size-3.5" /> Adicionar coleção
          </button>
        )}
      </div>
    </div>
  );
}

const inputCls = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

function CompetitorForm({ initial, companies, companyId, onSave, onCancel }: {
  initial: Competitor | null;
  companies: Company[];
  companyId: string;
  onSave: (c: Competitor) => void;
  onCancel: () => void;
}) {
  const cfg = useCfg();
  const [company, setCompany] = useState(initial?.companyId && companies.some((c) => c.id === initial.companyId) ? initial.companyId : companyId);
  const [v, setV] = useState({
    name: initial?.name ?? "",
    url: initial?.url ?? "",
    niche: initial?.niche ?? "",
    country: initial?.country ?? "",
    notes: initial?.notes ?? "",
  });
  const valid = v.name.trim() && v.url.trim() && company;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        onSave({
          id: initial?.id ?? uid(),
          companyId: company,
          archived: initial?.archived ?? false,
          lastChecked: initial?.lastChecked ?? null,
          products: initial?.products ?? [],
          name: v.name.trim(),
          url: v.url.trim(),
          niche: v.niche.trim(),
          country: v.country.trim(),
          notes: v.notes.trim(),
        });
      }}
      className="space-y-4 rounded-xl border border-border bg-card p-5"
    >
      <h3 className="font-semibold">{initial ? cfg.editStore : cfg.newStore}</h3>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Empresa *</span>
          <select value={company} onChange={(e) => setCompany(e.target.value)} className={inputCls}>
            {companies.length === 0 && <option value="">Cria primeiro uma empresa</option>}
            {companies.map((c) => <option key={c.id} value={c.id} className="bg-card">{c.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Nome da loja *</span><input autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Ex.: Grace" className={inputCls} /></label>
        <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Site *</span><input value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} placeholder="loja.com" className={inputCls} /></label>
        <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Nicho</span><input value={v.niche} onChange={(e) => setV({ ...v, niche: e.target.value })} placeholder="Ex.: vestidos" className={inputCls} /></label>
        <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Mercado</span><input value={v.country} onChange={(e) => setV({ ...v, country: e.target.value })} placeholder="Ex.: França" className={inputCls} /></label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2 lg:col-span-3"><span className="text-muted-foreground">Notas</span><textarea rows={2} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} placeholder="Ofertas, ângulos de anúncio, preços…" className={inputCls} /></label>
      </div>
      <div className="flex gap-2">
        <button disabled={!valid} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Guardar</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
      </div>
    </form>
  );
}
