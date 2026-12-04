import { NextResponse } from "next/server";

// Lê uma Google Sheet partilhada ("qualquer pessoa com o link") como CSV.
// Corre no servidor porque o browser não pode pedir o ficheiro diretamente à Google.
// Só aceita links de docs.google.com/spreadsheets.

export const maxDuration = 30;

function exportUrl(raw: string | null) {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" || url.hostname !== "docs.google.com") return null;
    const id = url.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)?.[1];
    if (!id) return null;
    const gid = url.searchParams.get("gid") ?? url.hash.match(/gid=(\d+)/)?.[1] ?? "0";
    return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${encodeURIComponent(gid)}`;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const target = exportUrl(new URL(req.url).searchParams.get("url"));
  if (!target) return NextResponse.json({ error: "O link tem de ser de uma Google Sheet (docs.google.com/spreadsheets/…)." }, { status: 400 });
  try {
    const res = await fetch(target, { redirect: "follow", cache: "no-store" });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || type.includes("text/html")) {
      return NextResponse.json({ error: "Não foi possível abrir a sheet. Confirma que está partilhada como \"Qualquer pessoa com o link\"." }, { status: 400 });
    }
    const text = await res.text();
    if (text.length > 5_000_000) return NextResponse.json({ error: "A sheet é demasiado grande." }, { status: 400 });
    return new NextResponse(text, { headers: { "content-type": "text/csv; charset=utf-8" } });
  } catch {
    return NextResponse.json({ error: "Não foi possível ler a sheet." }, { status: 502 });
  }
}
