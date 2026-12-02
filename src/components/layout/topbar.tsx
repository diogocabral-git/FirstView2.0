import { Bell, Search } from "lucide-react";
import { MobileNav } from "./sidebar";
import { AllStoresNotice, StoreSwitcher } from "./store-switcher";

export function Topbar() {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-border bg-background/80 px-3 backdrop-blur md:h-16 md:px-6">
      <div className="flex min-w-0 items-center gap-2 md:gap-3">
        <MobileNav />
        <StoreSwitcher />
        <AllStoresNotice />
      </div>
      <div className="flex items-center gap-1 md:gap-2">
        <button aria-label="Pesquisar" className="rounded-lg p-2 text-muted-foreground hover:bg-muted">
          <Search className="size-4" />
        </button>
        <button aria-label="Notificações" className="rounded-lg p-2 text-muted-foreground hover:bg-muted">
          <Bell className="size-4" />
        </button>
      </div>
    </header>
  );
}
