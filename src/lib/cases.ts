// Configuração das páginas de Reembolsos, Chargebacks e Disputas (mesmo componente, campos diferentes).

export type Tone = "neutral" | "warning" | "good" | "bad";

export type CaseField = {
  key: string;
  label: string;
  type: "text" | "email" | "money" | "percent" | "date" | "select" | "url" | "textarea" | "checklist" | "offers";
  options?: string[];
  required?: boolean;
  inTable?: boolean;
  placeholder?: string;
  /** Bloco do formulário onde o campo aparece. */
  group?: string;
  /** Valor pré-preenchido num caso novo. */
  default?: string;
  /** Não aparece no formulário nem na ficha (fica com o valor por omissão). */
  hidden?: boolean;
};

export type CaseStatus = { key: string; label: string; tone: Tone; open: boolean; won?: boolean; lost?: boolean };

export type CaseConfig = {
  kind: "refunds" | "chargebacks" | "disputes";
  storageKey: string;
  title: string;
  subtitle: string;
  item: string; // "reembolso"
  newLabel: string;
  fields: CaseField[];
  statuses: CaseStatus[];
  deadlineField?: string;
  feeField?: string;
  /** Campo com o valor efetivamente devolvido ao cliente. */
  refundedField?: string;
  /** Nome do valor principal do caso (por omissão "Valor"). */
  amountLabel?: string;
  /** Taxa sobre a receita bruta da Profit Sheet (ex.: taxa de reembolso). */
  rateLabel?: string;
  /** Mostrar taxa de vitória (disputas e chargebacks). */
  winRate?: boolean;
  /** O valor principal do caso vem deste campo (em vez de um campo "Valor" à parte). */
  amountFrom?: string;
  /** Campo com a moeda do caso (GBP, EUR, USD). */
  currencyField?: string;
  /** Aprovação do valor de reembolso (campo à parte do estado do caso): a partir de `threshold`% de
   *  reembolso o caso vai sozinho para as Aprovações, onde só o dono aprova ou recusa. */
  approval?: { field: string; threshold: number; inclusive?: boolean };
  /** Estados antigos convertidos para o modelo atual (estado + aprovação). */
  legacy?: Record<string, { status: string; approval?: ApprovalState; set?: Record<string, string> }>;
  /** Resultado automático ao concluir: reembolso igual ou acima de `lostAtPct`% conta como perdida,
   *  abaixo conta como ganha. Usado nos filtros e no win vs loss. */
  outcome?: { lostAtPct: number };
  /** Resumo de resultados (sempre acumulado): win vs loss, nº de casos e valor salvo. */
  outcomeStats?: boolean;
  /** Depois de concluído não se edita nem apaga; reabrir é um pedido que vai para as Aprovações. */
  lockClosed?: boolean;
  /** Formulário sem "colar mensagem" nem escolha de estado (o estado muda-se na lista ou no caso). */
  simpleForm?: boolean;
  /** Sem o separador "Todos": a lista abre nos casos em aberto. */
  noAllFilter?: boolean;
  /** Ao abrir a secção, mostra primeiro um cartão por loja com os números. */
  storeOverview?: boolean;
  /** Esconder os resumos (cartões no topo e repartição por motivo). */
  hideStats?: boolean;
  /** Separador com que a lista abre (por omissão "Todos"). */
  startFilter?: string;
  /** Passos do processo, mostrados num guia que se abre no topo da página. */
  guide?: string[];
  /** Texto e exemplo da caixa "colar" no formulário de um caso novo. */
  paste?: { hint: string; placeholder: string };
};

/** Separador dos itens marcados num campo "checklist" (guardado como texto). */
export const CHECK_SEP = " | ";
export const checkedOf = (v: unknown) => (typeof v === "string" && v ? v.split(CHECK_SEP) : []);

export type CaseRecord = {
  id: string;
  date: string;
  amount: number;
  status: string;
  [key: string]: string | number | null;
};

export type ApprovalState = "pending" | "approved" | "rejected";
export const APPROVAL_STATES: Record<ApprovalState, { label: string; tone: Tone }> = {
  pending: { label: "À espera de aprovação", tone: "warning" },
  approved: { label: "Aprovado", tone: "good" },
  rejected: { label: "Recusado", tone: "bad" },
};
export type Outcome = "Ganha" | "Perdida";
/** % do reembolso: a % oferecida ou, sem ela, o valor reembolsado sobre o valor da encomenda. */
export function refundPctOf(config: CaseConfig, r: CaseRecord) {
  if (typeof r.refundPct === "number") return r.refundPct;
  const refunded = config.refundedField ? Number(r[config.refundedField]) || 0 : 0;
  return r.amount > 0 ? (refunded / r.amount) * 100 : 0;
}
/** Resultado de um caso concluído (null enquanto está em aberto). */
export function outcomeOf(config: CaseConfig, r: CaseRecord): Outcome | null {
  if (!config.outcome) return null;
  const st = config.statuses.find((s) => s.key === r.status);
  if (!st || st.open) return null;
  return refundPctOf(config, r) >= config.outcome.lostAtPct ? "Perdida" : "Ganha";
}

/** Caso concluído e trancado (só se reabre com aprovação do dono). */
export function isLocked(config: CaseConfig, r: CaseRecord) {
  if (!config.lockClosed) return false;
  return config.statuses.find((s) => s.key === r.status)?.open === false;
}
export const reopenPending = (r: CaseRecord) => r.reopenStatus === "pending";

export const approvalOf = (config: CaseConfig, r: CaseRecord): ApprovalState | null => {
  if (!config.approval) return null;
  const v = r[config.approval.field];
  if (v === "pending" || v === "approved" || v === "rejected") return v;
  // Abaixo do limite não precisa de autorização: fica aprovado sozinho.
  return typeof r.refundPct === "number" && autoApproved(config.approval, r.refundPct) ? "approved" : null;
};

/** Converte registos guardados com estados antigos. Devolve null se nada mudou. */
export function migrateRecords(config: CaseConfig, records: CaseRecord[]): CaseRecord[] | null {
  if (!config.legacy || !config.approval) return null;
  let changed = false;
  const out = records.map((r) => {
    const m = config.legacy![r.status];
    if (!m) return r;
    changed = true;
    return { ...r, status: m.status, ...(m.approval ? { [config.approval!.field]: m.approval } : {}), ...(m.set ?? {}) };
  });
  return changed ? out : null;
}

/** Entrada do histórico de um caso (notas e mudanças de estado). */
export type CaseLogEntry = { at: string; by: string | null; text: string; kind: "note" | "status" | "created" | "edited" };
export type CaseLog = Record<string, CaseLogEntry[]>;
export const logKey = (config: CaseConfig) => `${config.storageKey}.log`;

const platforms = ["Shopify Payments", "PayPal", "Whop", "Stripe", "Klarna", "Outro"];
export const CURRENCIES = ["GBP", "EUR", "USD"];
const CUSTOMER = "Cliente e encomenda";
const REQUEST = "Pedido";
const CASE = "Caso";
const RESOLUTION = "Resolução";
const ORDER = "Encomenda";
const CHARGEBACK = "Chargeback";
const EVIDENCE = "Provas";
const DATES = "Datas";
const OFFERS = "Ofertas ao cliente";

export const caseConfigs: Record<CaseConfig["kind"], CaseConfig> = {
  refunds: {
    kind: "refunds",
    storageKey: "fv.v2.refunds",
    title: "Reembolsos",
    subtitle: "Pedidos de reembolso dos clientes: o que pediram, porquê e como ficou resolvido.",
    item: "reembolso",
    newLabel: "Novo pedido de reembolso",
    amountLabel: "Valor da encomenda",
    amountFrom: "orderValue",
    currencyField: "currency",
    approval: { field: "approvalStatus", threshold: 30 },
    legacy: { awaiting_approval: { status: "review", approval: "pending" } },
    refundedField: "refunded",
    rateLabel: "Taxa de reembolso",
    fields: [
      { key: "order", label: "Encomenda", type: "text", required: true, inTable: true, placeholder: "#1234", group: CUSTOMER },
      { key: "customer", label: "Cliente", type: "text", inTable: true, placeholder: "Nome do cliente", group: CUSTOMER },
      { key: "email", label: "Email do cliente", type: "email", placeholder: "cliente@email.com", group: CUSTOMER },
      { key: "product", label: "Produto", type: "text", inTable: true, group: CUSTOMER },
      { key: "currency", label: "Moeda", type: "select", required: true, options: CURRENCIES, default: "GBP", group: CUSTOMER },
      { key: "orderValue", label: "Valor da encomenda", type: "money", required: true, placeholder: "0,00", group: CUSTOMER },
      { key: "channel", label: "Canal do pedido", type: "select", options: ["Email", "Chat / WhatsApp", "Telefone", "Outro"], group: REQUEST },
      {
        key: "reason", label: "Motivo", type: "select", required: true, inTable: true, group: REQUEST,
        options: ["Não recebido", "Atraso na entrega", "Tamanho errado", "Defeito / danificado", "Não corresponde à descrição", "Produto errado", "Mudou de ideias", "Outro"],
      },
      { key: "type", label: "Tipo", type: "select", inTable: true, options: ["Total", "Parcial", "Troca", "Reenvio"], group: REQUEST },
      { key: "returnRequired", label: "Devolução do produto", type: "select", options: ["Sim", "Não"], group: REQUEST },
      { key: "returnTracking", label: "Tracking da devolução", type: "text", placeholder: "Nº ou link", group: REQUEST },
      { key: "refundPct", label: "% de reembolso oferecida", type: "percent", placeholder: "Ex.: 30", group: RESOLUTION },
      { key: "refunded", label: "Valor reembolsado", type: "money", inTable: true, placeholder: "0,00", group: RESOLUTION },
      { key: "method", label: "Método", type: "select", options: ["Shopify", "PayPal", "Cupão / crédito de loja", "Transferência", "Outro"], group: RESOLUTION },
      { key: "resolvedAt", label: "Data da resolução", type: "date", group: RESOLUTION },
      { key: "notes", label: "Notas", type: "textarea", group: RESOLUTION },
    ],
    statuses: [
      { key: "requested", label: "Pedido", tone: "warning", open: true },
      { key: "review", label: "Em análise", tone: "neutral", open: true },
      { key: "awaiting_return", label: "À espera da devolução", tone: "neutral", open: true },
      { key: "approved", label: "Aprovado", tone: "neutral", open: true },
      { key: "refunded", label: "Reembolsado", tone: "good", open: false },
      { key: "rejected", label: "Recusado", tone: "bad", open: false },
    ],
  },
  chargebacks: {
    kind: "chargebacks",
    storageKey: "fv.v2.chargebacks",
    title: "Chargebacks",
    subtitle: "Chargebacks recebidos, prazos para enviar provas e resultado.",
    item: "chargeback",
    newLabel: "Novo chargeback",
    deadlineField: "dueDate",
    feeField: "fee",
    rateLabel: "Taxa de chargeback",
    winRate: true,
    amountLabel: "Valor em disputa",
    startFilter: "open",
    guide: [
      "Novo chargeback: abre a pasta do caso na Drive, copia o texto dos PDFs (motivo oficial, encomenda, histórico de emails) e cola tudo na caixa de cima. Carrega em Preencher.",
      "Confirma o motivo, o valor em disputa e o prazo para provas (\"Automatic submission\" no Shopify). Cola o link da pasta da Drive.",
      "Na ficha do caso, a caixa \"Próximo passo\" diz o que falta. Reúne as provas que faltam para o motivo e marca-as em \"Provas reunidas\".",
      "Envia as provas no Shopify e muda o estado para \"Provas enviadas\".",
      "Quando o banco decidir, muda o estado para Ganho ou Perdido. Usa as notas do histórico para registar contactos e decisões.",
    ],
    amountFrom: "disputedAmount",
    currencyField: "currency",
    paste: {
      hint: "Abre os PDFs do caso na Drive (Official Chargeback Reason, Order Confirmation/Details, Email History…), copia o texto de cada um (Ctrl+A, Ctrl+C) e cola tudo aqui, um a seguir ao outro. Carrega em Preencher: encomenda, cliente, motivo, valores, datas, tracking, ofertas feitas e provas reunidas ficam preenchidos; confirma o resto.",
      placeholder: "Order #GRACEWINDSOR1409\nCustomer Rita Moore\nOfficial reason Product not received\nOpened 25 November 2026\nDisputed amount £29.95 GBP\nFee £8.32 GBP\nAutomatic submission 9 December 2026, 11:00 PM\nPayment method Visa ending in 5373",
    },
    fields: [
      { key: "order", label: "Encomenda", type: "text", required: true, inTable: true, placeholder: "#GRACEWINDSOR1234", group: CUSTOMER },
      { key: "customer", label: "Cliente", type: "text", inTable: true, placeholder: "Nome do cliente", group: CUSTOMER },
      { key: "email", label: "Email do cliente", type: "email", placeholder: "cliente@email.com", group: CUSTOMER },
      { key: "paymentMethod", label: "Método de pagamento", type: "text", placeholder: "Visa terminado em 5373", group: CUSTOMER },
      { key: "product", label: "Produto", type: "text", placeholder: "Produto · variante", group: CUSTOMER },
      { key: "orderValue", label: "Valor da encomenda", type: "money", placeholder: "0,00", group: CUSTOMER },
      { key: "orderDate", label: "Data da encomenda", type: "date", group: DATES },
      { key: "fulfilledAt", label: "Data de envio", type: "date", group: DATES },
      { key: "deliveredAt", label: "Entregue em (tracking)", type: "date", group: DATES },
      { key: "firstContact", label: "1.º contacto do cliente", type: "date", group: DATES },
      { key: "platform", label: "Plataforma", type: "select", options: platforms, default: "Shopify Payments", group: CHARGEBACK },
      { key: "type", label: "Tipo", type: "select", options: ["Chargeback", "Pedido de informação"], default: "Chargeback", group: CHARGEBACK },
      {
        key: "reason", label: "Motivo", type: "select", required: true, inTable: true, group: CHARGEBACK,
        options: ["Produto não recebido", "Fraude", "Não reconhecido", "Não corresponde à descrição", "Produto não aceitável", "Cobrança duplicada", "Crédito não processado", "Subscrição cancelada", "Outro"],
      },
      { key: "currency", label: "Moeda", type: "select", required: true, options: CURRENCIES, default: "GBP", group: CHARGEBACK },
      { key: "disputedAmount", label: "Valor em disputa", type: "money", required: true, placeholder: "0,00", group: CHARGEBACK },
      { key: "fee", label: "Taxa de chargeback", type: "money", placeholder: "8,32", group: CHARGEBACK },
      { key: "dueDate", label: "Prazo para provas", type: "date", inTable: true, group: CHARGEBACK },
      { key: "claim", label: "O que o cliente alega", type: "textarea", placeholder: "Ex.: diz que não recebeu a encomenda e que contactou a loja sem resposta.", group: CHARGEBACK },
      {
        key: "response", label: "Resposta escolhida", type: "select", group: EVIDENCE,
        options: ["Produto entregue ao cliente", "Compra autorizada pelo cliente", "Produto corresponde à descrição", "Reembolso já feito", "Sem direito a reembolso / cancelamento", "Aceitar o chargeback"],
      },
      { key: "carrier", label: "Transportadora", type: "text", placeholder: "YunExpress, 4PX…", group: EVIDENCE },
      { key: "trackingNumber", label: "Nº de tracking", type: "text", placeholder: "4PX3003355909315CN", group: EVIDENCE },
      { key: "tracking", label: "Pasta do caso na Drive", type: "url", placeholder: "Link da pasta #GRACEWINDSOR… na Drive", group: EVIDENCE },
      {
        key: "evidence", label: "Provas reunidas", type: "checklist", group: EVIDENCE,
        options: ["Motivo oficial do chargeback", "Encomenda e pagamento", "Envio e tracking", "Emails com o cliente", "Fotos / anexos do cliente", "Página / descrição do produto", "Política de devoluções", "Ofertas ao cliente", "Autorização do pagamento / fraude"],
      },
      { key: "offers", label: "Ofertas feitas ao cliente", type: "offers", group: OFFERS },
      { key: "notes", label: "Notas", type: "textarea", group: EVIDENCE },
    ],
    statuses: [
      { key: "needs_response", label: "Precisa de resposta", tone: "bad", open: true },
      { key: "gathering", label: "A reunir provas", tone: "warning", open: true },
      { key: "submitted", label: "Provas enviadas", tone: "neutral", open: true },
      { key: "under_review", label: "Em análise no banco", tone: "warning", open: true },
      { key: "won", label: "Ganho", tone: "good", open: false, won: true },
      { key: "lost", label: "Perdido", tone: "bad", open: false, lost: true },
      { key: "accepted", label: "Aceite", tone: "bad", open: false, lost: true },
    ],
  },
  disputes: {
    kind: "disputes",
    storageKey: "fv.v2.disputes",
    title: "Disputas e reclamações",
    subtitle: "Reclamações dos clientes e disputas abertas nas plataformas de pagamento.",
    item: "caso",
    newLabel: "Nova disputa / reclamação",
    amountLabel: "Valor da encomenda",
    amountFrom: "orderValue",
    currencyField: "currency",
    // A agente decide sozinha até 50% de reembolso (inclusive); acima disso vai para as Aprovações.
    approval: { field: "approvalStatus", threshold: 50, inclusive: true },
    legacy: {
      awaiting_approval: { status: "open", approval: "pending" },
      approved: { status: "open", approval: "approved" },
      waiting: { status: "open" },
      escalated: { status: "open" },
      settled: { status: "closed", set: { outcome: "Perdida" } },
      lost: { status: "closed", set: { outcome: "Perdida" } },
      won: { status: "closed", set: { outcome: "Ganha" } },
    },
    refundedField: "refunded",
    hideStats: true,
    lockClosed: true,
    simpleForm: true,
    outcome: { lostAtPct: 70 },
    noAllFilter: true,
    storeOverview: true,
    fields: [
      // Os mesmos dados da Sheet de reembolsos da equipa (+ tipo). Os campos antigos ficam escondidos
      // para não perder o que já estava gravado nos casos anteriores.
      { key: "order", label: "Encomenda", type: "text", required: true, inTable: true, placeholder: "#1234", group: ORDER },
      { key: "currency", label: "Moeda", type: "select", required: true, options: CURRENCIES, default: "GBP", group: ORDER, hidden: true },
      { key: "orderValue", label: "Valor da encomenda", type: "money", required: true, placeholder: "0,00", group: ORDER },
      {
        key: "reason", label: "Tipo", type: "select", required: true, inTable: true, group: ORDER,
        options: ["Item não recebido", "Atraso na entrega", "Não corresponde à descrição", "Defeito / danificado", "Tamanho errado", "Não autorizado", "Pedido de informação", "Outro"],
      },
      { key: "refundPct", label: "% de reembolso", type: "percent", inTable: true, placeholder: "Ex.: 30", group: RESOLUTION },
      { key: "refunded", label: "Valor do reembolso", type: "money", placeholder: "0,00", group: RESOLUTION },
      { key: "actualRefund", label: "Reembolso real", type: "money", placeholder: "0,00", group: RESOLUTION },
      { key: "notes", label: "Notas", type: "textarea", group: RESOLUTION },
      { key: "customer", label: "Cliente", type: "text", group: CUSTOMER, hidden: true },
      { key: "email", label: "Email do cliente", type: "email", group: CUSTOMER, hidden: true },
      { key: "platform", label: "Canal / plataforma", type: "select", options: ["Email", "Chat / WhatsApp", ...platforms], group: CASE, hidden: true },
      { key: "threat", label: "Ameaça de chargeback / banco", type: "select", options: ["Sim", "Não"], group: CASE, hidden: true },
      { key: "tracking", label: "Tracking da encomenda", type: "text", group: CASE, hidden: true },
      { key: "link", label: "Link do caso", type: "url", group: CASE, hidden: true },
      { key: "resolution", label: "Solução", type: "select", options: ["Reembolso total", "Reembolso parcial", "Reenvio", "Troca", "Cupão", "Sem compensação"], group: RESOLUTION, hidden: true },
    ],
    statuses: [
      { key: "open", label: "Aberta", tone: "warning", open: true },
      { key: "closed", label: "Concluída", tone: "good", open: false },
    ],
  },
};

/** Reembolso que não precisa de aprovação: abaixo do limite (ou até ao limite, se `inclusive`). */
export function autoApproved(ap: { threshold: number; inclusive?: boolean }, pct: number) {
  return ap.inclusive ? pct <= ap.threshold : pct < ap.threshold;
}
