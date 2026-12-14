import type { Tab } from "@/lib/cost-sheets-core";

// Sheets de reembolsos da equipa de CS (ex.: "CS Refund Tracker"): cada aba tem uma linha de cabeçalho
// com Order Number, Order Value, Refund %, Refund Amount, Refund Date, Actual Refund e Notes.
// As linhas viram casos de Reembolso já concluídos e ficam guardadas na plataforma.

export const REFUND_SHEETS_KEY = "fv.v2.refunds.sheets";
/** Reembolsos lidos das sheets, guardados na loja. */
export const SHEET_REFUNDS_KEY = "fv.v2.refunds.sheetRows";
export type RefundSheet = { id: string; url: string; name: string; addedAt: string; checkedAt: string; rows: number };

type Col = "order" | "value" | "pct" | "amount" | "date" | "actual" | "notes";
const COLS: { key: Col; test: RegExp }[] = [
  { key: "order", test: /order ?(number|n[ºo]|#)|^order$|encomenda/ },
  { key: "value", test: /order value|valor da encomenda|^value$/ },
  { key: "pct", test: /refund ?%|% ?(de )?reembolso|percent/ },
  { key: "actual", test: /actual refund|reembolso real/ },
  { key: "amount", test: /refund amount|valor do reembolso/ },
  { key: "date", test: /refund date|^date$|^data/ },
  { key: "notes", test: /notes?|notas?/ },
];

export type SheetRefund = {
  key: string;
  order: string;
  date: string;
  currency: string | null;
  orderValue: number;
  pct: number | null;
  refunded: number | null;
  notes: string;
  tab: string;
  source?: string;
};

const lower = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export function num(raw: string): number | null {
  let s = raw.replace(/[£€$\s]|GBP|EUR|USD/gi, "");
  if (!s) return null;
  const pct = s.endsWith("%");
  s = s.replace("%", "");
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const v = Number(s);
  if (!Number.isFinite(v)) return null;
  return pct ? v / 100 : v;
}

function currencyOf(raw: string) {
  if (raw.includes("£") || /gbp/i.test(raw)) return "GBP";
  if (raw.includes("€") || /eur/i.test(raw)) return "EUR";
  if (raw.includes("$") || /usd/i.test(raw)) return "USD";
  return null;
}

function isoDate(raw: string): string | null {
  const t = raw.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return null;
}

/** Lê todas as abas que tenham a coluna do nº da encomenda. */
export function readRefundTabs(tabs: Tab[]): { refunds: SheetRefund[]; tabs: string[] } {
  const out: SheetRefund[] = [];
  const used: string[] = [];
  for (const t of tabs) {
    const hi = t.data.findIndex((r) => r.some((c) => COLS[0].test.test(lower(c))) && r.filter((c) => c.trim()).length >= 3);
    if (hi < 0) continue;
    const header = t.data[hi].map(lower);
    const at: Partial<Record<Col, number>> = {};
    for (const c of COLS) {
      const i = header.findIndex((h, idx) => h && c.test.test(h) && !Object.values(at).includes(idx));
      if (i >= 0) at[c.key] = i;
    }
    if (at.order === undefined || (at.value === undefined && at.amount === undefined)) continue;
    used.push(t.name);
    const cell = (r: string[], k: Col) => (at[k] === undefined ? "" : String(r[at[k]!] ?? "").trim());
    for (const r of t.data.slice(hi + 1)) {
      const order = cell(r, "order");
      if (!order || /^total/i.test(order)) continue;
      const valueRaw = cell(r, "value");
      const amount = num(cell(r, "amount"));
      const actual = num(cell(r, "actual"));
      let pct = num(cell(r, "pct"));
      if (pct !== null && pct <= 1 && !cell(r, "pct").includes("%")) pct = pct * 100;
      else if (pct !== null && cell(r, "pct").includes("%")) pct = pct * 100;
      const orderValue = num(valueRaw) ?? (pct ? (amount ?? 0) / (pct / 100) : amount) ?? 0;
      if (!orderValue && amount === null && actual === null) continue;
      const date = isoDate(cell(r, "date"));
      if (!date) continue;
      if (pct === null && orderValue > 0 && (actual ?? amount) !== null) pct = (((actual ?? amount) as number) / orderValue) * 100;
      out.push({
        key: `${order.toUpperCase()}|${date}`,
        order,
        date,
        currency: currencyOf(valueRaw) ?? currencyOf(cell(r, "amount")),
        orderValue: Math.round(orderValue * 100) / 100,
        pct: pct === null ? null : Math.round(pct * 100) / 100,
        refunded: actual ?? amount,
        notes: cell(r, "notes"),
        tab: t.name,
      });
    }
  }
  return { refunds: out, tabs: used };
}

/** Motivo a partir das notas (fica "Outro" quando não se percebe). */
export function reasonFromNotes(notes: string) {
  const n = lower(notes);
  if (/nao (foi )?entregue|nao recebid|not (received|delivered)|extraviad|perdid|sem o produto|without shipment/.test(n)) return "Não recebido";
  if (/numera|tamanho|size|pequen|grande/.test(n)) return "Tamanho errado";
  if (/defeit|danific|partid|rasgad|damag|broken/.test(n)) return "Defeito / danificado";
  if (/qualidade|descri|diferente|fotos?|quality|fie(i)?s|site/.test(n)) return "Não corresponde à descrição";
  if (/atras|demor|delay|late|prazo|entrega|envio|advent|calend/.test(n)) return "Atraso na entrega";
  if (/errad|wrong/.test(n)) return "Produto errado";
  if (/devolv|devolu|mudou de ideia|return/.test(n)) return "Mudou de ideias";
  return "Outro";
}

/** Junta as linhas lidas às guardadas: entram as novas e atualizam-se as que mudaram na sheet. */
export function mergeRows(saved: SheetRefund[], rows: SheetRefund[]) {
  const byKey = new Map(saved.map((r) => [r.key, r]));
  let added = 0;
  let updated = 0;
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.key)) continue;
    seen.add(r.key);
    const prev = byKey.get(r.key);
    if (!prev) added++;
    else if (JSON.stringify({ ...prev, source: undefined }) !== JSON.stringify({ ...r, source: undefined })) updated++;
    else continue;
    byKey.set(r.key, { ...r, source: prev?.source ?? r.source });
  }
  const list = [...byKey.values()].sort((a, b) => b.date.localeCompare(a.date) || b.order.localeCompare(a.order));
  return { list, added, updated };
}
