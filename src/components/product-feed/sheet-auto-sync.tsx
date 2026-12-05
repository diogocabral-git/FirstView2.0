"use client";

import { useEffect } from "react";
import { recheckDueSheets } from "@/lib/cost-sheets";

/** Ao abrir a plataforma (e de hora a hora com ela aberta), lê outra vez as sheets de custos com 3 dias ou mais. */
export function SheetAutoSync() {
  useEffect(() => {
    const run = () => void recheckDueSheets();
    const first = window.setTimeout(run, 4000);
    const timer = window.setInterval(run, 60 * 60 * 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);
  return null;
}
