// Chargebacks: ler o texto dos PDFs dos casos na Drive, ofertas feitas ao cliente e provas em falta.

import { CHECK_SEP, checkedOf, type CaseConfig, type CaseRecord } from "@/lib/cases";
import { asDate } from "@/lib/dates";
import { parseNumber } from "@/components/profit-sheet/format";

/* ---------- Ofertas feitas ao cliente ---------- */

export const OFFER_ANSWERS = ["Sem resposta", "Aceitou", "Recusou", "Contraproposta"] as const;
export type Offer = { date: string; pct: number | null; amount: number | null; answer: string; note?: string };

export function offersOf(v: unknown): Offer[] {
  if (typeof v !== "string" || !v) return [];
  try {
    const arr = JSON.parse(v);
    return Array.isArray(arr) ? arr.filter((o) => o && typeof o === "object") : [];
  } catch {
    return [];
  }
}
export const offersToString = (list: Offer[]) => (list.length ? JSON.stringify(list) : "");

/** Valor de uma oferta: o valor indicado ou a % sobre o valor da encomenda. */
export function offerValue(o: Offer, orderValue: number | null) {
  if (typeof o.amount === "number") return o.amount;
  if (typeof o.pct === "number" && orderValue) return Math.round(orderValue * o.pct) / 100;
  return null;
}

/* ---------- Provas obrigatórias por motivo ---------- */

/** Provas a reunir para cada motivo (nomes iguais às opções de "Provas reunidas"). */
export const REQUIRED_EVIDENCE: Record<string, string[]> = {
  "Produto não recebido": ["Motivo oficial do chargeback", "Encomenda e pagamento", "Envio e tracking", "Emails com o cliente"],
  "Não corresponde à descrição": ["Motivo oficial do chargeback", "Encomenda e pagamento", "Envio e tracking", "Emails com o cliente", "Fotos / anexos do cliente", "Página / descrição do produto", "Política de devoluções", "Ofertas ao cliente"],
  "Produto não aceitável": ["Motivo oficial do chargeback", "Encomenda e pagamento", "Envio e tracking", "Emails com o cliente", "Fotos / anexos do cliente", "Página / descrição do produto", "Política de devoluções", "Ofertas ao cliente"],
  Fraude: ["Motivo oficial do chargeback", "Encomenda e pagamento", "Autorização do pagamento / fraude", "Envio e tracking"],
  "Não reconhecido": ["Motivo oficial do chargeback", "Encomenda e pagamento", "Autorização do pagamento / fraude", "Envio e tracking", "Emails com o cliente"],
  "Cobrança duplicada": ["Motivo oficial do chargeback", "Encomenda e pagamento"],
  "Crédito não processado": ["Motivo oficial do chargeback", "Encomenda e pagamento", "Política de devoluções", "Emails com o cliente"],
  "Subscrição cancelada": ["Motivo oficial do chargeback", "Encomenda e pagamento", "Política de devoluções", "Emails com o cliente"],
};

/* ---------- Documentos do caso ---------- */

export type CaseDocument = {
  id: string;
  name: string;
  /** Tipo de prova (as mesmas opções de "Provas reunidas"). */
  category: string;
  url?: string;
  /** Ficheiro carregado do computador (guardado no Supabase Storage, bucket privado). */
  file?: { path: string; name: string; size: number; type: string };
  /** Texto do documento (colado do PDF), para ler sem sair da plataforma. */
  text?: string;
  notes?: string;
  addedAt: string;
  addedBy?: string | null;
  updatedAt?: string;
};

export function documentsOf(v: unknown): CaseDocument[] {
  if (typeof v !== "string" || !v) return [];
  try {
    const arr = JSON.parse(v);
    return Array.isArray(arr) ? arr.filter((d) => d && typeof d === "object" && d.id) : [];
  } catch {
    return [];
  }
}
export const documentsToString = (list: CaseDocument[]) => (list.length ? JSON.stringify(list) : null);

/** Provas que faltam para o motivo do caso. Contam as marcadas, os documentos guardados de cada tipo
 *  e as ofertas registadas. */
export function missingEvidence(r: Record<string, unknown>) {
  const need = REQUIRED_EVIDENCE[String(r.reason ?? "")] ?? ["Motivo oficial do chargeback", "Encomenda e pagamento"];
  const have = new Set(checkedOf(r.evidence));
  for (const d of documentsOf(r.documents)) have.add(d.category);
  if (offersOf(r.offers).length) have.add("Ofertas ao cliente");
  return { need, missing: need.filter((x) => !have.has(x)) };
}

/* ---------- Datas e avisos ---------- */

export const RETURN_WINDOW_DAYS = 30;
export const daysBetween = (from: string, to: string) => Math.round((asDate(to).getTime() - asDate(from).getTime()) / 86400000);

export type Insight = { tone: "warning" | "good" | "bad" | "neutral"; text: string };

/** Contas feitas a partir das datas, ofertas e provas: o que ajuda (ou falta) para ganhar o caso. */
export function chargebackInsights(r: CaseRecord, today: string, money: (n: number) => string): Insight[] {
  const out: Insight[] = [];
  const s = (k: string) => (typeof r[k] === "string" && r[k] ? String(r[k]) : "");
  const delivered = s("deliveredAt");
  const shipped = s("fulfilledAt");
  const contact = s("firstContact");
  const base = delivered || shipped;

  if (contact && base) {
    const d = daysBetween(base, contact);
    const from = delivered ? "da entrega" : "do envio (sem data de entrega)";
    if (d > RETURN_WINDOW_DAYS)
      out.push({ tone: "good", text: `O cliente só reclamou ${d} dias depois ${from}, fora dos ${RETURN_WINDOW_DAYS} dias da política de devoluções. Usa isto na resposta.` });
    else out.push({ tone: "neutral", text: `O cliente reclamou ${d} dias depois ${from}, dentro dos ${RETURN_WINDOW_DAYS} dias da política de devoluções.` });
  }
  if (contact && r.date) {
    const d = daysBetween(contact, r.date);
    if (d > 0) out.push({ tone: "neutral", text: `Chargeback aberto ${d} dias depois do primeiro contacto com a loja.` });
  } else if (!contact && r.reason !== "Fraude" && r.reason !== "Não reconhecido") {
    out.push({ tone: "warning", text: "Sem data do primeiro contacto do cliente: cola o histórico de emails para a preencher." });
  }
  if (r.reason === "Produto não recebido" && !delivered) out.push({ tone: "bad", text: "Motivo é \"não recebido\" e ainda não há data de entrega no tracking." });

  const due = s("dueDate");
  const st = String(r.status);
  if (due && (st === "needs_response" || st === "gathering" || !st)) {
    const left = daysBetween(today, due);
    out.push(left < 0 ? { tone: "bad", text: `O prazo para provas passou há ${-left} dia${left === -1 ? "" : "s"}.` } : { tone: left <= 3 ? "warning" : "neutral", text: left === 0 ? "O prazo para provas termina hoje." : `Faltam ${left} dia${left === 1 ? "" : "s"} para o prazo das provas.` });
  }

  const offers = offersOf(r.offers);
  if (offers.length) {
    const ov = typeof r.orderValue === "number" ? r.orderValue : null;
    const refused = offers.filter((o) => o.answer === "Recusou" || o.answer === "Contraproposta").length;
    const best = offers.reduce<Offer | null>((a, o) => ((offerValue(o, ov) ?? 0) > (a ? offerValue(a, ov) ?? 0 : -1) ? o : a), null);
    const bv = best ? offerValue(best, ov) : null;
    out.push({ tone: "good", text: `${offers.length} oferta${offers.length === 1 ? "" : "s"} feita${offers.length === 1 ? "" : "s"} antes do chargeback${refused ? ` (${refused} recusada${refused === 1 ? "" : "s"})` : ""}${best ? `, a maior de ${best.pct != null ? `${best.pct}%` : ""}${bv != null ? `${best.pct != null ? " · " : ""}${money(bv)}` : ""}` : ""}. Mostra boa-fé da loja.` });
  }

  const { missing } = missingEvidence(r);
  if (missing.length) out.push({ tone: "warning", text: `Faltam provas para "${r.reason ?? "este motivo"}": ${missing.join(", ")}.` });
  else if (r.reason) out.push({ tone: "good", text: "Todas as provas para este motivo estão reunidas." });
  return out;
}

/* ---------- Ler o texto dos PDFs ---------- */

const plain = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const MONTHS: Record<string, number> = {
  jan: 1, january: 1, janeiro: 1, feb: 2, february: 2, fev: 2, fevereiro: 2, mar: 3, march: 3, marco: 3, apr: 4, april: 4, abr: 4, abril: 4,
  may: 5, mai: 5, maio: 5, jun: 6, june: 6, junho: 6, jul: 7, july: 7, julho: 7, aug: 8, august: 8, ago: 8, agosto: 8,
  sep: 9, sept: 9, september: 9, set: 9, setembro: 9, oct: 10, october: 10, out: 10, outubro: 10, nov: 11, november: 11, novembro: 11,
  dec: 12, december: 12, dez: 12, dezembro: 12,
};
/** "25 November 2026", "Nov 25, 2026", "25/11/2026" ou "2026-11-25" → "2026-11-25". */
export function parseDateText(raw: string): string {
  const t = plain(raw).replace(/,/g, " ");
  const pad = (n: number) => String(n).padStart(2, "0");
  const iso = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${pad(+iso[2])}-${pad(+iso[3])}`;
  const dmy = t.match(/(\d{1,2})[/.](\d{1,2})[/.](\d{4})/);
  if (dmy) return `${dmy[3]}-${pad(+dmy[2])}-${pad(+dmy[1])}`;
  const a = t.match(/(\d{1,2})(?:st|nd|rd|th)?\s+(?:de\s+)?([a-z]+)\.?\s+(?:de\s+)?(\d{4})/);
  if (a && MONTHS[a[2]]) return `${a[3]}-${pad(MONTHS[a[2]])}-${pad(+a[1])}`;
  const b = t.match(/([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s+(\d{4})/);
  if (b && MONTHS[b[1]]) return `${b[3]}-${pad(MONTHS[b[1]])}-${pad(+b[2])}`;
  return "";
}

type Message = { date: string; fromCustomer: boolean; body: string };
/** Mensagens do PDF "Complete Email History" (MESSAGE 01 17 August 2026, 14:57 / Nome | Customer). */
function parseHistory(t: string): Message[] {
  const parts = t.split(/\n\s*MESSAGE\s+\d+\s+/i).slice(1);
  return parts.map((p) => {
    const head = p.split("\n").slice(0, 4).join("\n");
    return { date: parseDateText(p.split("\n")[0]), fromCustomer: /\|\s*Customer\b/i.test(head), body: p };
  }).filter((m) => m.date);
}

/** Ofertas da loja (10%, 15%…) e a resposta do cliente a cada uma, tiradas do histórico de emails. */
function offersFromHistory(msgs: Message[]): Offer[] {
  const offers: Offer[] = [];
  const seen = new Set<number>();
  msgs.forEach((m, i) => {
    if (m.fromCustomer) return;
    const found = [...m.body.matchAll(/(\d{1,3})\s*%\s*(?:partial |goodwill )?refund/gi)]
      .filter((x) => !/(?:your|you) (?:proposed|suggested|requested)\s*$/i.test(m.body.slice(Math.max(0, x.index! - 30), x.index)))
      .map((x) => Number(x[1])).filter((n) => n > 0 && n < 100);
    // Numa mensagem pode aparecer a oferta anterior; a nova é a maior.
    const pct = found.length ? Math.max(...found) : null;
    if (pct === null || seen.has(pct)) return;
    seen.add(pct);
    // Respostas do cliente até a loja fazer uma oferta nova (repetir a mesma oferta não conta).
    const replies: Message[] = [];
    for (const n of msgs.slice(i + 1)) {
      if (!n.fromCustomer) {
        const pcts = [...n.body.matchAll(/(\d{1,3})\s*%\s*(?:partial |goodwill )?refund/gi)].map((x) => Number(x[1]));
        if (pcts.some((x) => x > pct && x < 100)) break;
        continue;
      }
      replies.push(n);
    }
    const txt = plain(replies.map((x) => x.body).join("\n"));
    const counter = replies.map((x) => x.body.match(/propose[^£€$\n]{0,40}([£€$]\s*\d+(?:[.,]\d{1,2})?)/i)).find(Boolean);
    const answer = counter ? "Contraproposta" : /decline|not acceptable|unacceptable|not to accept|refuse|recus/.test(txt) ? "Recusou" : /\baccept(ed)?\b|happy with|agree/.test(txt) ? "Aceitou" : "Sem resposta";
    offers.push({ date: m.date, pct, amount: null, answer, ...(counter ? { note: `Cliente propôs ${counter[1].replace(/\s+/g, "")}` } : {}) });
  });
  return offers;
}

/** Lê o texto dos PDFs dos casos na Drive (Official Chargeback Reason, Order Confirmation/Details,
 *  Email History, Evidence…) ou de uma disputa do Shopify. Podem colar-se vários de uma vez. */
export function parseChargeback(text: string, config: CaseConfig): Record<string, string> {
  const out: Record<string, string> = {};
  const t = text.replace(/\\#/g, "#").replace(/\\_/g, "_").replace(/\\!/g, "!").replace(/\\&/g, "&").replace(/[ \t]+/g, " ");
  const lower = plain(t);
  const option = (key: string, value: string) => (config.fields.find((x) => x.key === key)?.options?.includes(value) ? value : undefined);
  /** Valor de uma etiqueta, na mesma linha ("Opened 25 November 2026") ou na linha seguinte
   *  (texto copiado de PDF põe muitas vezes a etiqueta e o valor em linhas separadas). */
  const line = (labels: string, flags = "i") => {
    const m = t.match(new RegExp(`(?:^|\\n|\\|)[ \\t]*(?:${labels})[ \\t]*[:|\\-–]?[ \\t]*(?:\\n\\s*)?([^\\n]+)`, flags));
    return m ? m[1].trim() : "";
  };
  const money = (labels: string) => {
    const m = t.match(new RegExp(`(?:${labels})\\s*[:|]?\\s*\\n?\\s*[£€$]?\\s*(\\d+(?:[.,]\\d{1,2})?)`, "i"));
    if (!m) return "";
    const n = parseNumber(m[1]);
    return n === null ? "" : String(n).replace(".", ",");
  };
  const date = (labels: string) => parseDateText(line(labels));

  const order = t.match(/#\s*([A-Za-z]+\d+)/);
  if (order) out.order = `#${order[1].toUpperCase()}`;

  // Cliente: "Customer Rita Moore" ou "Order #X | Janet Smith | 4 December 2026".
  const cust = t.match(/(?:^|\n)[ \t]*Customer(?: name)?[ \t]*:?\s+([A-ZÀ-Ý][^\n|@:]{1,60})/);
  const header = t.match(/#[A-Za-z]+\d+\s*[|•·]\s*([^|•·\n]+?)\s*[|•·]/);
  const name = (cust && !/claim|states|alega|email/i.test(cust[1]) ? cust[1] : "") || (header ? header[1] : "");
  if (name) out.customer = name.replace(/\s+(?:Official|Opened|Status|Chargeback).*$/i, "").trim();

  const email = t.match(/[\w.+-]+@[\w-]+\.[\w.]+/);
  if (email) out.email = email[0].replace(/\.$/, "");

  if (/£|\bGBP\b/.test(t)) out.currency = "GBP";
  else if (/€|\bEUR\b/.test(t)) out.currency = "EUR";
  else if (/\$|\bUSD\b/.test(t)) out.currency = "USD";

  out.disputedAmount = money("Disputed amount|Amount disputed|Dispute amount|Valor (?:em )?disput(?:a|ado)|Chargeback amount");
  out.fee = money("Chargeback fee|Dispute fee|(?:^|\\n)\\s*Fee|Taxa(?: de chargeback)?");
  out.orderValue = money("Order total|Order value|Amount paid|Total recorded as paid|Valor da encomenda");

  out.date = date("Opened(?: on)?|Dispute opened|Aberto(?: em)?|Data de abertura");
  out.dueDate = date("Automatic submission|Submit (?:evidence )?by|Respond by|Response due|Evidence due by|Due (?:date|by)|Prazo(?: para provas)?");
  out.orderDate = date("Order date|Order placed|Data da encomenda");
  out.fulfilledAt = date("Fulfil?ment (?:date|recorded)|Fulfil?led on|Shipped on|Data de envio");

  const pm = t.match(/(Visa|Mastercard|Master Card|American Express|Amex|Maestro|Discover|Apple Pay|Google Pay)\s*(?:card\s*)?(?:ending(?: in)?|terminado em|•+|\*+|x+)?\s*(\d{4})?/i);
  if (pm) out.paymentMethod = pm[2] ? `${pm[1]} terminado em ${pm[2]}` : pm[1];

  if (/paypal/i.test(t) && !/shopify/i.test(t)) out.platform = option("platform", "PayPal") ?? "";
  else if (/shopify|exhibit a/i.test(t)) out.platform = option("platform", "Shopify Payments") ?? "";

  // Produto e variante (linhas "Product …" / "Variant …", com maiúscula para não apanhar cabeçalhos).
  const product = line("Product", "").replace(/^(not received|not as described|unacceptable).*$/i, "");
  const variant = line("Variant", "");
  if (product) out.product = variant ? `${product} · ${variant}` : product;
  const carrier = t.match(/Carrier\s*\/\s*tracking\s*:?\s*([^/\n]+?)\s*\//i) ?? t.match(/\b(YunExpress|Royal Mail|4PX|Yanwen|Cainiao|DPD|DHL|Evri|Hermes|UPS|FedEx|USPS|CTT)\b(?:\s+tracking)?/i);
  if (carrier) out.carrier = carrier[1].trim();

  // Pode haver um título "Official Chargeback Reason" antes da linha com o motivo: junta todas as linhas encontradas.
  const reasonLines = [...t.matchAll(/(?:^|\n|\|)\s*(?:Official (?:chargeback )?reason|Chargeback reason|Dispute reason|Reason|Motivo(?: oficial)?)\s*[:|\-–]?\s*\n?\s*([^\n]+)/gi)].map((m) => m[1]);
  const reasonText = plain(reasonLines.join(" "));
  const reason =
    /not received|nao recebid|never arrived/.test(reasonText) ? "Produto não recebido" :
    /fraud/.test(reasonText) ? "Fraude" :
    /unrecogni[sz]ed|nao reconhec/.test(reasonText) ? "Não reconhecido" :
    /not as described|significantly different|nao corresponde/.test(reasonText) ? "Não corresponde à descrição" :
    /unacceptable|defective|damaged|nao aceitavel/.test(reasonText) ? "Produto não aceitável" :
    /duplicate|duplicad/.test(reasonText) ? "Cobrança duplicada" :
    /credit not processed|refund not processed|credito nao processado/.test(reasonText) ? "Crédito não processado" :
    /subscription|subscri/.test(reasonText) ? "Subscrição cancelada" : "";
  if (reason && option("reason", reason)) out.reason = reason;

  const claim = t.match(/Customer claim(?: and response)?\s*\n+([\s\S]+?)(?:\n\s*\n|$)/i);
  if (claim) out.claim = claim[1].replace(/\s*\n\s*/g, " ").trim();

  const resp =
    /product (?:was )?delivered|delivered to the customer/.test(lower) ? "Produto entregue ao cliente" :
    /authori[sz]ed the (?:purchase|transaction)/.test(lower) ? "Compra autorizada pelo cliente" : "";
  if (resp && option("response", resp)) out.response = resp;

  const trk = t.match(/\b(4PX\d{10,}[A-Z]{0,2}|[A-Z]{2}\d{9}[A-Z]{2}|1Z[0-9A-Z]{16}|YT\d{16}|UUS\w{10,}|LP\d{12,})\b/);
  if (trk) out.trackingNumber = trk[1];
  const delivered = t.match(/deliver(?:y|ed)[^.\n]{0,80}?\bon\s+(\d{1,2}\s+[A-Za-z]+\s+\d{4})/i);
  if (delivered) out.deliveredAt = parseDateText(delivered[1]);

  const drive = t.match(/https:\/\/drive\.google\.com\/\S+/);
  if (drive) out.tracking = drive[0];

  // Histórico de emails: primeira reclamação e ofertas feitas.
  const msgs = parseHistory(t);
  if (msgs.length) {
    const fromCustomer = msgs.filter((m) => m.fromCustomer);
    const complaint = fromCustomer.find((m) => /refund|unhappy|disappoint|not (?:as|what)|damaged|faulty|wrong|dispute|bank|never (?:arrived|received)|not received/i.test(m.body)) ?? fromCustomer[0];
    if (complaint) out.firstContact = complaint.date;
    const offers = offersFromHistory(msgs);
    if (offers.length) out.offers = JSON.stringify(offers);
    if (!out.claim && complaint) {
      const lines = complaint.body.split("\n");
      const subj = lines.findIndex((l) => /^\s*Subject:/i.test(l));
      const body = lines.slice(subj >= 0 ? subj + 1 : 3).join(" ").replace(/\s+/g, " ").trim();
      out.claim = body.length > 400 ? `${body.slice(0, 400).replace(/\s+\S*$/, "")}…` : body;
    }
  }

  const ev = config.fields.find((f) => f.key === "evidence");
  if (ev?.options) {
    const got = [
      /official (?:chargeback )?reason|chargeback reason/i.test(t) && "Motivo oficial do chargeback",
      /order (?:and|&) payment|payment summary|order placed|order total|order confirmation|payment receipt/i.test(t) && "Encomenda e pagamento",
      /tracking|delivery evidence|fulfil/i.test(t) && "Envio e tracking",
      msgs.length > 0 && "Emails com o cliente",
      /customer photos|attachments recorded|photographs/i.test(t) && "Fotos / anexos do cliente",
      /payment verification|authori[sz]ation|3d ?secure|\bavs\b|\bcvv\b/i.test(t) && "Autorização do pagamento / fraude",
      /return policy|returns? within \d+ days/i.test(t) && "Política de devoluções",
      out.offers && "Ofertas ao cliente",
    ].filter((x): x is string => !!x && ev.options!.includes(x));
    if (got.length) out.evidence = got.join(CHECK_SEP);
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
}

/* ---------- Próximo passo (para orientar quem trata dos casos) ---------- */

export type NextStep = { tone: "warning" | "good" | "bad" | "neutral"; text: string; short: string };

/** O que falta fazer neste chargeback, pela ordem do processo. */
export function nextStep(r: CaseRecord, today: string): NextStep | null {
  const s = (k: string) => (typeof r[k] === "string" && r[k] ? String(r[k]) : "");
  const due = s("dueDate");
  const late = due && due < today;
  if (r.status === "submitted" || r.status === "under_review") return { tone: "neutral", text: "Esperar pela decisão do banco e registar o resultado (Ganho / Perdido).", short: "Esperar decisão do banco" };
  if (r.status !== "needs_response" && r.status !== "gathering") return null;
  if (late) return { tone: "bad", text: "Prazo das provas passou: confirmar no Shopify se ainda dá para responder ou marcar como Perdido / Aceite.", short: "Prazo passou: confirmar no Shopify" };
  if (!r.reason) return { tone: "warning", text: "Escolher o motivo oficial do chargeback.", short: "Escolher motivo" };
  if (!due) return { tone: "warning", text: "Preencher o prazo para provas (\"Automatic submission\" no Shopify).", short: "Preencher prazo" };
  const { missing } = missingEvidence(r);
  if (missing.length) return { tone: "warning", text: `Reunir provas: falta${missing.length === 1 ? "" : "m"} ${missing.length} (${missing.join(", ")}).`, short: `Reunir provas (falta${missing.length === 1 ? "" : "m"} ${missing.length})` };
  if (!s("response")) return { tone: "warning", text: "Escolher a resposta a dar no Shopify.", short: "Escolher resposta" };
  return { tone: "good", text: "Tudo pronto: enviar as provas no Shopify e mudar o estado para \"Provas enviadas\".", short: "Enviar provas no Shopify" };
}

/** Provas reunidas / necessárias, para a coluna da lista. */
export function evidenceProgress(r: CaseRecord) {
  const { need, missing } = missingEvidence(r);
  return { done: need.length - missing.length, total: need.length };
}

/* ---------- Juntar os chargebacks do Shopify aos casos ---------- */

/** Formato devolvido por /api/shopify/disputes (ver src/lib/shopify-disputes.ts). */
export type SyncedDispute = {
  /** Origem: Shopify Payments (por omissão) ou Whop. Os estados e motivos vêm já no formato do Shopify. */
  source?: "shopify" | "whop";
  buyer?: { name: string | null; email: string | null; paymentMethod: string | null } | null;
  id: string; status: string; type: string; amount: number; currency: string; reason: string; networkReasonCode: string | null;
  initiatedAt: string; evidenceDueBy: string | null; evidenceSentOn: string | null; finalizedOn: string | null;
  order: { name: string; createdAt: string | null; total: number | null; customer: string | null; email: string | null; products: string[]; tracking: { number: string | null; company: string | null } | null; fulfilledAt: string | null; deliveredAt: string | null; adminUrl: string | null } | null;
};

const SHOPIFY_REASON: Record<string, string> = {
  PRODUCT_NOT_RECEIVED: "Produto não recebido",
  FRAUDULENT: "Fraude",
  UNRECOGNIZED: "Não reconhecido",
  NOT_RECOGNIZED: "Não reconhecido",
  PRODUCT_UNACCEPTABLE: "Não corresponde à descrição",
  DUPLICATE: "Cobrança duplicada",
  CREDIT_NOT_PROCESSED: "Crédito não processado",
  SUBSCRIPTION_CANCELED: "Subscrição cancelada",
  SUBSCRIPTION_CANCELLED: "Subscrição cancelada",
};
/** Estado do Shopify → estado do caso. "A reunir provas" é só nosso: se o Shopify ainda diz
 *  "precisa de resposta", mantém-se. */
function mapStatus(s: string, local: string | undefined) {
  switch (s) {
    case "NEEDS_RESPONSE": return local === "gathering" ? "gathering" : "needs_response";
    case "UNDER_REVIEW": return "under_review";
    case "WON": return "won";
    case "LOST": return "lost";
    case "ACCEPTED":
    case "CHARGE_REFUNDED": return "accepted";
    default: return local ?? "needs_response";
  }
}
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);
const normOrder = (o: unknown) => String(o ?? "").replace(/^#/, "").toUpperCase().trim();

export type MergeResult = { records: CaseRecord[]; added: number; updated: number; log: { id: string; text: string }[] };

/** Junta os chargebacks do Shopify aos casos: cria os que faltam e atualiza estado, valor, prazo e motivo
 *  dos que já existem (pelo id do Shopify ou, na primeira vez, pela encomenda). Campos preenchidos à mão
 *  (cliente, notas, provas, documentos…) não são apagados. */
export function mergeShopifyDisputes(records: CaseRecord[], disputes: SyncedDispute[], labelOf: (status: string) => string): MergeResult {
  const out = records.map((r) => ({ ...r }));
  const log: MergeResult["log"] = [];
  let added = 0;
  let updated = 0;
  const used = new Set<string>();
  for (const d of disputes) {
    const whop = d.source === "whop";
    const src = whop ? { idKey: "whopId", statusKey: "whopStatus", platform: "Whop", prefix: "whp", name: "Whop" } : { idKey: "shopifyId", statusKey: "shopifyStatus", platform: "Shopify Payments", prefix: "shp", name: "Shopify" };
    let rec = out.find((r) => r[src.idKey] === d.id);
    if (!rec && whop && d.buyer?.email) {
      // Primeira sincronização do Whop: liga a um caso com o mesmo email e valor (o Whop não tem n.º de encomenda).
      const email = d.buyer.email.toLowerCase();
      rec = out.find((r) => !r.whopId && !used.has(r.id) && String(r.email ?? "").toLowerCase() === email && (!r.disputedAmount || Math.abs(Number(r.disputedAmount) - d.amount) < 0.01));
    }
    if (!rec && d.order?.name) {
      // Primeira sincronização: liga a um caso criado à mão com a mesma encomenda (e ainda sem id do Shopify).
      const want = normOrder(d.order.name);
      rec = out.find((r) => !r.shopifyId && !used.has(r.id) && normOrder(r.order) === want && (!r.disputedAmount || Math.abs(Number(r.disputedAmount) - d.amount) < 0.01));
    }
    const status = mapStatus(d.status, rec ? String(rec.status) : undefined);
    const fromShopify: Record<string, string | number | null> = {
      [src.idKey]: d.id,
      [src.statusKey]: d.status,
      status,
      disputedAmount: d.amount,
      currency: d.currency,
      dueDate: day(d.evidenceDueBy),
      type: d.type === "INQUIRY" ? "Pedido de informação" : "Chargeback",
      platform: src.platform,
      networkReasonCode: d.networkReasonCode,
      evidenceSentOn: day(d.evidenceSentOn),
      finalizedOn: day(d.finalizedOn),
      shopifyOrderUrl: d.order?.adminUrl ?? null,
    };
    // Só preenchem campos vazios (não estragam o que a equipa escreveu).
    const fillEmpty: Record<string, string | number | null> = {
      order: d.order?.name ? (d.order.name.startsWith("#") ? d.order.name : `#${d.order.name}`) : null,
      reason: SHOPIFY_REASON[d.reason] ?? "Outro",
      customer: d.order?.customer ?? d.buyer?.name ?? null,
      email: d.order?.email ?? d.buyer?.email ?? null,
      paymentMethod: d.buyer?.paymentMethod ?? null,
      product: d.order?.products.join(", ") || null,
      orderValue: d.order?.total ?? null,
      orderDate: day(d.order?.createdAt),
      fulfilledAt: day(d.order?.fulfilledAt),
      deliveredAt: day(d.order?.deliveredAt),
      trackingNumber: d.order?.tracking?.number ?? null,
      carrier: d.order?.tracking?.company ?? null,
    };
    if (!rec) {
      const id = `${src.prefix}${d.id}`;
      const created: CaseRecord = { id, date: day(d.initiatedAt) ?? "", amount: d.amount, status, createdBy: src.name };
      for (const [k, v] of Object.entries({ ...fillEmpty, ...fromShopify })) if (v !== null && v !== "") created[k] = v;
      out.push(created);
      used.add(id);
      added++;
      log.push({ id, text: `Importado do ${src.name} (${labelOf(status)})` });
      continue;
    }
    used.add(rec.id);
    const before = { ...rec };
    for (const [k, v] of Object.entries(fromShopify)) if (v !== null) rec[k] = v;
    for (const [k, v] of Object.entries(fillEmpty)) if (v !== null && v !== "" && (rec[k] === null || rec[k] === undefined || rec[k] === "")) rec[k] = v;
    rec.amount = d.amount;
    if (!rec.date) rec.date = day(d.initiatedAt) ?? rec.date;
    const changed = Object.keys(rec).some((k) => rec![k] !== before[k]);
    if (changed) {
      updated++;
      if (before.status !== rec.status) log.push({ id: rec.id, text: `${src.name}: ${labelOf(String(before.status))} → ${labelOf(String(rec.status))}` });
    }
  }
  return { records: out, added, updated, log };
}
