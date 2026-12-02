import { Suspense } from "react";
import { Eye } from "lucide-react";
import { Card } from "@/components/ui/card";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2">
          <Eye className="size-6 text-primary" />
          <span className="text-lg font-semibold">FirstView</span>
        </div>
        {!isSupabaseConfigured && (
          <p className="mb-4 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
            Modo demo: a base de dados ainda não está ligada, por isso o login está desligado.
          </p>
        )}
        <Suspense>
          <LoginForm enabled={isSupabaseConfigured} />
        </Suspense>
      </Card>
    </div>
  );
}
