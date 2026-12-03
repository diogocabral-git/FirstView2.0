"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Check, ChevronDown, Layers, Pencil, Plus, Store as StoreIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { ACTIVE_STORE_KEY, ALL_STORES, setActiveStore, STORES_KEY, useMounted, useStore, type Store } from "@/lib/store";

const storesFallback = (): Store[] => [{ id: "main", name: "A minha loja" }];
const activeFallback = () => "main";

/** Páginas com dados comuns a todas as lojas: aí o seletor não aparece. */
const SHARED_PAGES = ["/competitors", "/brands", "/tasks"];
const isSharedPage = (path: string) => SHARED_PAGES.some((p) => path === p || path.startsWith(`${p}/`));

/** Seletor de loja: escolher a loja ativa, adicionar e mudar o nome. */
export function StoreSwitcher() {
  const mounted = useMounted();
  const pathname = usePathname();
  if (isSharedPage(pathname)) return null;
  if (!mounted) return <div className="h-8 w-44 rounded-lg border border-border bg-card" />;
  return <Switcher />;
}

function Switcher() {
  const [stores, setStores] = useStore<Store[]>(STORES_KEY, storesFallback);
  const [active] = useStore<string>(ACTIVE_STORE_KEY, activeFallback);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const all = active === ALL_STORES;
  const current = all ? { id: ALL_STORES, name: "Todas as lojas" } : (stores.find((s) => s.id === active) ?? stores[0]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function close() {
    setOpen(false);
    setAdding(false);
    setEditing(null);
    setName("");
  }

  function choose(id: string) {
    setActiveStore(id);
    close();
  }

  function add() {
    const n = name.trim();
    if (!n) return;
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    setStores((prev) => [...prev, { id, name: n }]);
    setActiveStore(id);
    close();
  }

  function rename(id: string) {
    const n = name.trim();
    if (n) setStores((prev) => prev.map((s) => (s.id === id ? { ...s, name: n } : s)));
    setEditing(null);
    setName("");
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => (open ? close() : setOpen(true))}
        className="flex max-w-[55vw] items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium hover:bg-muted md:max-w-none"
      >
        {all ? <Layers className="size-4 text-muted-foreground" /> : <StoreIcon className="size-4 text-muted-foreground" />}
        <span className="truncate">{current.name}</span>
        <ChevronDown className="size-4 text-muted-foreground" />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border border-border bg-card p-1.5 shadow-xl">
          <button onClick={() => choose(ALL_STORES)} className={cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-muted", all && "bg-muted")}>
            <Check className={cn("size-4 text-primary", !all && "invisible")} />
            Todas as lojas
            <span className="ml-auto text-xs text-muted-foreground">combinado</span>
          </button>
          <p className="mt-1 border-t border-border px-2.5 pb-1 pt-2 text-xs font-medium uppercase text-muted-foreground">Lojas</p>
          {stores.map((s) =>
            editing === s.id ? (
              <form key={s.id} onSubmit={(e) => { e.preventDefault(); rename(s.id); }} className="flex gap-1.5 p-1">
                <input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-sm outline-none focus:border-primary" />
                <button className="rounded-md bg-primary px-2.5 text-sm font-medium text-primary-foreground">OK</button>
              </form>
            ) : (
              <div key={s.id} className={cn("group flex items-center rounded-lg hover:bg-muted", s.id === current.id && "bg-muted")}>
                <button onClick={() => choose(s.id)} className="flex flex-1 items-center gap-2 px-2.5 py-2 text-left text-sm">
                  <Check className={cn("size-4 text-primary", s.id !== current.id && "invisible")} />
                  {s.name}
                </button>
                <button
                  aria-label={`Mudar o nome de ${s.name}`}
                  onClick={() => { setEditing(s.id); setName(s.name); setAdding(false); }}
                  className="mr-1 rounded p-1.5 text-muted-foreground hover:text-foreground md:opacity-0 md:group-hover:opacity-100"
                >
                  <Pencil className="size-3.5" />
                </button>
              </div>
            ),
          )}
          <div className="mt-1 border-t border-border pt-1">
            {adding ? (
              <form onSubmit={(e) => { e.preventDefault(); add(); }} className="flex gap-1.5 p-1">
                <input autoFocus placeholder="Nome da loja" value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-sm outline-none focus:border-primary" />
                <button className="rounded-md bg-primary px-2.5 text-sm font-medium text-primary-foreground">Adicionar</button>
              </form>
            ) : (
              <button onClick={() => { setAdding(true); setEditing(null); setName(""); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-primary hover:bg-muted">
                <Plus className="size-4" /> Adicionar loja
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Aviso ao lado do seletor quando a vista combinada está ativa. */
export function AllStoresNotice() {
  const mounted = useMounted();
  const [active] = useStore<string>(ACTIVE_STORE_KEY, activeFallback);
  const pathname = usePathname();
  if (!mounted || active !== ALL_STORES || isSharedPage(pathname)) return null;
  return (
    <span className="truncate rounded-md bg-amber-500/15 px-2.5 py-1 text-xs text-amber-300">
      <span className="md:hidden">Só leitura</span>
      <span className="hidden md:inline">Vista combinada, só para consultar. Para editar, escolhe uma loja.</span>
    </span>
  );
}
