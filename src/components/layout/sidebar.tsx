"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Eye, Menu, X } from "lucide-react";
import { navigation } from "@/lib/nav";
import { APPROVALS_HREF, canSee, useAccess } from "@/lib/access";
import { PendingBadge } from "@/components/cases/approvals";
import { BerBadge } from "@/components/product-feed/ber-alerts";
import { cn } from "@/lib/utils";
import { AccountMenu } from "./account-menu";

function Brand() {
  return (
    <div className="flex h-16 items-center gap-2 px-5">
      <Eye className="size-6 text-primary" />
      <span className="text-lg font-semibold">BCBase</span>
    </div>
  );
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const access = useAccess();
  const groups = navigation
    .map((g) => ({ ...g, items: g.items.filter((i) => canSee(access, i.href)) }))
    .filter((g) => g.items.length > 0);
  return (
    <nav className="flex-1 overflow-y-auto px-3 pb-4">
      {groups.map((group) => (
        <div key={group.label} className="mt-4">
          <p className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{group.label}</p>
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-2 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:py-1.5",
                      active && "bg-muted font-medium text-foreground",
                    )}
                  >
                    <item.icon className="size-4" />
                    {item.label}
                    {item.href === APPROVALS_HREF && <PendingBadge />}
                    {item.href === "/ber-alerts" && <BerBadge />}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Menu lateral fixo (computador). */
export function Sidebar() {
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-card md:flex">
      <Brand />
      <NavLinks />
      <AccountMenu />
    </aside>
  );
}

/** Botão ☰ e menu deslizante (telemóvel). */
export function MobileNav() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <>
      <button aria-label="Abrir menu" onClick={() => setOpen(true)} className="-ml-1 rounded-lg p-2 text-muted-foreground hover:bg-muted md:hidden">
        <Menu className="size-5" />
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-border bg-card shadow-2xl">
            <div className="flex items-center justify-between pr-3">
              <Brand />
              <button aria-label="Fechar menu" onClick={() => setOpen(false)} className="rounded-lg p-2 text-muted-foreground hover:bg-muted">
                <X className="size-5" />
              </button>
            </div>
            <NavLinks onNavigate={() => setOpen(false)} />
            <AccountMenu />
          </aside>
        </div>,
        document.body,
      )}
    </>
  );
}
