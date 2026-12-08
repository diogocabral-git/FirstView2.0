import { DialogHost } from "@/components/ui/dialog";
import { SheetAutoSync } from "@/components/product-feed/sheet-auto-sync";
import { PasswordPrompt } from "@/components/layout/password-prompt";
import { Sidebar } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";
import { UserDataSync } from "@/components/layout/user-data-sync";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="min-w-0 flex-1 p-4 md:p-6">
          <UserDataSync>{children}</UserDataSync>
          <DialogHost />
          <SheetAutoSync />
          <PasswordPrompt />
        </main>
      </div>
    </div>
  );
}
