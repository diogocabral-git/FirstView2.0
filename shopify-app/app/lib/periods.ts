// Períodos disponíveis no seletor e cálculo das datas (no fuso horário da loja).

export const PERIODS = [
  { id: "today", label: "Hoje" },
  { id: "yesterday", label: "Ontem" },
  { id: "7d", label: "7 dias" },
  { id: "30d", label: "30 dias" },
  { id: "90d", label: "90 dias" },
  { id: "this_month", label: "Este mês" },
  { id: "last_month", label: "Mês passado" },
] as const;

export type PeriodId = (typeof PERIODS)[number]["id"];

export interface DateRange {
  since: string; // AAAA-MM-DD (inclusive)
  until: string; // AAAA-MM-DD (inclusive)
  days: number;
}

export interface PeriodRanges {
  period: PeriodId;
  current: DateRange;
  previous: DateRange;
}

export function isPeriodId(value: string | null): value is PeriodId {
  return PERIODS.some((p) => p.id === value);
}

/** Data de hoje (AAAA-MM-DD) num fuso horário IANA, ex.: "Europe/Lisbon". */
export function todayIn(timeZone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function toDate(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
  const d = toDate(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return toIso(d);
}

function daysBetween(since: string, until: string): number {
  return Math.round((toDate(until).getTime() - toDate(since).getTime()) / 86_400_000) + 1;
}

function range(since: string, until: string): DateRange {
  return { since, until, days: daysBetween(since, until) };
}

/** Período anterior com o mesmo número de dias, imediatamente antes do atual. */
function previousOf(current: DateRange): DateRange {
  const until = addDays(current.since, -1);
  return range(addDays(until, -(current.days - 1)), until);
}

export function getRanges(period: PeriodId, today: string): PeriodRanges {
  let current: DateRange;
  let previous: DateRange | undefined;

  switch (period) {
    case "today":
      current = range(today, today);
      break;
    case "yesterday": {
      const y = addDays(today, -1);
      current = range(y, y);
      break;
    }
    case "7d":
    case "30d":
    case "90d": {
      const n = Number.parseInt(period, 10);
      current = range(addDays(today, -(n - 1)), today);
      break;
    }
    case "this_month": {
      const first = `${today.slice(0, 7)}-01`;
      current = range(first, today);
      // Mesmos dias do mês anterior (1 a N), para comparar de forma justa.
      const prevFirst = `${addDays(first, -1).slice(0, 7)}-01`;
      const prevLast = addDays(first, -1);
      const prevUntil = addDays(prevFirst, current.days - 1);
      previous = range(prevFirst, prevUntil < prevLast ? prevUntil : prevLast);
      break;
    }
    case "last_month": {
      const firstThis = `${today.slice(0, 7)}-01`;
      const last = addDays(firstThis, -1);
      current = range(`${last.slice(0, 7)}-01`, last);
      const prevLast = addDays(current.since, -1);
      previous = range(`${prevLast.slice(0, 7)}-01`, prevLast);
      break;
    }
  }

  return { period, current, previous: previous ?? previousOf(current) };
}

/** Lista de todos os dias do intervalo (para preencher dias sem vendas com zero). */
export function eachDay(r: DateRange): string[] {
  const out: string[] = [];
  for (let i = 0; i < r.days; i++) out.push(addDays(r.since, i));
  return out;
}
