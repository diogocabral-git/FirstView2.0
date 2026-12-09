import { NextResponse } from "next/server";
import { sheetExportUrl } from "@/lib/cost-sheets-core";

// Lê uma Google Sheet partilhada ("qualquer pessoa com o link") como Excel, com todas as abas.
// Corre no servidor porque o browser não pode pedir o ficheiro diretamente à Google.
// Só aceita links de docs.google.com/spreadsheets.

export const maxDuration = 30;

export async function GET(req: Request) {
  const target = sheetExportUrl(new URL(req.url).searchParams.get("url"));
  if (!target) return NextResponse.json({ error: "O link tem de ser de uma Google Sheet (docs.google.com/spreadsheets/…)." }, { status: 400 });
  try {
    const res = await fetch(target, { redirect: "follow", cache: "no-store" });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || type.includes("text/html")) {
      return NextResponse.json({ error: "Não foi possível abrir a sheet. Confirma que está partilhada como \"Qualquer pessoa com o link\"." }, { status: 400 });
    }
    const body = await res.arrayBuffer();
    if (body.byteLength > 20_000_000) return NextResponse.json({ error: "A sheet é demasiado grande." }, { status: 400 });
    return new NextResponse(body, {
      headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    });
  } catch {
    return NextResponse.json({ error: "Não foi possível ler a sheet." }, { status: 502 });
  }
}
