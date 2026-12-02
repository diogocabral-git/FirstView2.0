"use client";

import { useSyncExternalStore } from "react";
import { useUsername } from "@/lib/supabase/use-username";

function greetingFor(hour: number) {
  if (hour < 6) return "Boa noite";
  if (hour < 12) return "Bom dia";
  if (hour < 20) return "Boa tarde";
  return "Boa noite";
}

// Calculado no browser, com a hora local do utilizador.
export function Greeting() {
  const text = useSyncExternalStore(
    () => () => {},
    () => greetingFor(new Date().getHours()),
    () => "Olá",
  );
  const name = useUsername();
  const who = name ? `, ${name.charAt(0).toUpperCase()}${name.slice(1)}` : "";
  return <h1 className="text-3xl font-semibold">{text}{who} 👋</h1>;
}
