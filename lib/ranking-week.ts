/**
 * lib/ranking-week.ts — Ranking & Discovery (Frente A)
 *
 * Lógica PURA da semana de votação (segunda a domingo, Europe/Lisbon).
 * Sem imports de servidor: pode ser importada por rotas API, componentes
 * e testes sem efeitos secundários.
 *
 * Regras:
 *   · A semana começa à segunda-feira e termina ao domingo, no calendário
 *     civil de Europe/Lisbon (não no instante UTC).
 *   · O fim da semana é o domingo às 23:59:59, hora de Lisboa.
 *   · Todo o cálculo de dias é feito em milissegundos UTC sobre datas
 *     YYYY-MM-DD, por isso as mudanças de hora (DST, março/outubro)
 *     não deslocam o início nem o fim da semana.
 *
 * Nota pt-PT: as abreviaturas dos meses são literais. O `Intl` deste
 * runtime formata `pt-PT` com mês curto como data numérica ("30/11"),
 * por isso não serve para o formato "30 nov – 6 dez 2026".
 */

const TIME_ZONE = "Europe/Lisbon";
const DAY_MS = 24 * 60 * 60 * 1000;

const MONTHS_PT_SHORT = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
] as const;

const pad2 = (n: number): string => String(n).padStart(2, "0");

function toYmd(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** "2026-11-30" → { year: 2026, month: 11, day: 30 }. */
function parseYmd(ymd: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) throw new RangeError(`Data inválida (esperado YYYY-MM-DD): ${ymd}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new RangeError(`Data inválida: ${ymd}`);
  }
  return { year, month, day };
}

function ymdToUtcMs(ymd: string): number {
  const { year, month, day } = parseYmd(ymd);
  return Date.UTC(year, month - 1, day);
}

function utcMsToYmd(ms: number): string {
  const d = new Date(ms);
  return toYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

// ─── Data civil em Europe/Lisbon ─────────────────────────────────────

const lisbonDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const lisbonDateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function partValue(
  parts: Intl.DateTimeFormatPart[],
  type: Intl.DateTimeFormatPartTypes
): number {
  const part = parts.find((p) => p.type === type);
  if (!part) throw new Error(`Parte em falta no formato de data: ${type}`);
  return Number(part.value);
}

/** Data civil (ano/mês/dia) de um instante, no calendário de Lisboa. */
function lisbonCalendarDate(d: Date): { year: number; month: number; day: number } {
  const parts = lisbonDateFormatter.formatToParts(d);
  return {
    year: partValue(parts, "year"),
    month: partValue(parts, "month"),
    day: partValue(parts, "day"),
  };
}

/**
 * Desvio (ms) entre a hora de Lisboa e UTC num dado instante.
 * Positivo quando Lisboa está à frente de UTC (WEST, +01:00).
 */
function lisbonOffsetMs(instant: Date): number {
  const parts = lisbonDateTimeFormatter.formatToParts(instant);
  const asUtc = Date.UTC(
    partValue(parts, "year"),
    partValue(parts, "month") - 1,
    partValue(parts, "day"),
    partValue(parts, "hour"),
    partValue(parts, "minute"),
    partValue(parts, "second")
  );
  return asUtc - instant.getTime();
}

/**
 * Converte uma hora de parede de Lisboa (ano/mês/dia/hora/min/seg)
 * num instante UTC. Duas iterações chegam mesmo junto a uma mudança
 * de hora; 23:59:59 de domingo está sempre longe da transição (01:00 UTC).
 */
function lisbonWallToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number
): Date {
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  let utcMs = wallAsUtc - lisbonOffsetMs(new Date(wallAsUtc));
  const refined = wallAsUtc - lisbonOffsetMs(new Date(utcMs));
  if (refined !== utcMs) utcMs = refined;
  return new Date(utcMs);
}

// ─── Semana ──────────────────────────────────────────────────────────

/** YYYY-MM-DD da segunda-feira da semana de `d` (Europe/Lisbon). */
export function getWeekStart(d: Date): string {
  const { year, month, day } = lisbonCalendarDate(d);
  const dateMs = Date.UTC(year, month - 1, day);
  // getUTCDay: 0 = domingo … 6 = sábado. Segunda = 1.
  const weekday = new Date(dateMs).getUTCDay();
  const daysSinceMonday = (weekday + 6) % 7;
  return utcMsToYmd(dateMs - daysSinceMonday * DAY_MS);
}

/** YYYY-MM-DD do domingo da semana de `d` (Europe/Lisbon). */
export function getWeekEnd(d: Date): string {
  return utcMsToYmd(ymdToUtcMs(getWeekStart(d)) + 6 * DAY_MS);
}

/** Semana corrente: { weekStart (segunda), weekEnd (domingo) }. */
export function getCurrentWeek(d: Date = new Date()): {
  weekStart: string;
  weekEnd: string;
} {
  const weekStart = getWeekStart(d);
  return { weekStart, weekEnd: utcMsToYmd(ymdToUtcMs(weekStart) + 6 * DAY_MS) };
}

/**
 * Fim da semana como Date UTC: domingo 23:59:59, hora de Lisboa.
 * No inverno (WET) são 23:59:59Z; no verão (WEST) são 22:59:59Z.
 */
export function getWeekEndDateTime(weekStart: string): Date {
  const { year, month, day } = parseYmd(
    utcMsToYmd(ymdToUtcMs(weekStart) + 6 * DAY_MS)
  );
  return lisbonWallToUtc(year, month, day, 23, 59, 59);
}

/** Segundos inteiros até ao fim da semana corrente (0 se já passou). */
export function getSecondsToWeekEnd(now: Date = new Date()): number {
  const endMs = getWeekEndDateTime(getWeekStart(now)).getTime();
  return Math.max(0, Math.floor((endMs - now.getTime()) / 1000));
}

/** Verdadeiro se `d` cair na semana que começa em `weekStart`. */
export function isDateInWeek(d: Date, weekStart: string): boolean {
  return getWeekStart(d) === weekStart;
}

/**
 * Intervalo da semana em pt-PT.
 * Ex.: "30 nov – 6 dez 2026"; no mesmo mês: "7 – 13 dez 2026".
 */
export function formatWeekRangePt(weekStart: string, weekEnd: string): string {
  const start = parseYmd(weekStart);
  const end = parseYmd(weekEnd);
  const startMonth = MONTHS_PT_SHORT[start.month - 1];
  const endMonth = MONTHS_PT_SHORT[end.month - 1];
  if (start.month === end.month && start.year === end.year) {
    return `${start.day} – ${end.day} ${endMonth} ${end.year}`;
  }
  return `${start.day} ${startMonth} – ${end.day} ${endMonth} ${end.year}`;
}
