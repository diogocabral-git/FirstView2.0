import { NextResponse } from "next/server";

// Câmbio para euros num dia (taxas de referência do BCE, via frankfurter.dev). Usado nas Despesas.
const CURRENCIES_FX = ["GBP", "USD", "CHF", "SEK", "DKK", "NOK", "PLN", "CZK", "AUD", "CAD"];

export async function GET(request: Request) {
  const url = new URL(request.url);
  const from = (url.searchParams.get("from") ?? "").toUpperCase();
  const date = url.searchParams.get("date") ?? "";
  if (from === "EUR") return NextResponse.json({ rate: 1, date });
  if (!CURRENCIES_FX.includes(from)) return NextResponse.json({ error: "Moeda não suportada." }, { status: 400 });
  const today = new Date().toISOString().slice(0, 10);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today ? date : "latest";
  const get = async (d: string) => {
    const res = await fetch(`https://api.frankfurter.dev/v1/${d}?base=${from}&symbols=EUR`, { signal: AbortSignal.timeout(15000) }).catch(() => null);
    return res?.ok ? ((await res.json()) as { date?: string; rates?: { EUR?: number } }) : null;
  };
  const fx = (await get(day)) ?? (day !== "latest" ? await get("latest") : null);
  const rate = fx?.rates?.EUR;
  if (!rate) return NextResponse.json({ error: "Não foi possível obter o câmbio." }, { status: 502 });
  return NextResponse.json({ rate, date: fx?.date ?? day });
}
