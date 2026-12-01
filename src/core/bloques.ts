// =============================================================
// Turnos de varios días seguidos ("bloques").
// Un turno empieza un día (ej: lunes) y puede durar varios días
// seguidos (ej: lunes y martes): la misma persona tiene esos días
// para hacer la misma lista, y vale lo mismo que en un solo día.
// =============================================================
import { addDays, daysBetween, isoWeekday, WEEKDAY_NAMES, type IsoWeekday, type LocalDate } from './dates.ts'
import { describeRecurrence, type Recurrence } from './recurrence.ts'

/** Máximo de días que se puede dar para un turno */
export const MAX_DIAS_TURNO = 3

/** Último día de un turno que empieza en `date` y dura `days` días */
export function blockEnd(date: LocalDate, days: number): LocalDate {
  return addDays(date, Math.max(1, Math.floor(days || 1)) - 1)
}

/** Cuántos días dura un turno (1 si empieza y termina el mismo día) */
export function blockLength(date: LocalDate, endDate: LocalDate): number {
  return Math.max(1, daysBetween(date, endDate) + 1)
}

/** ¿`d` es uno de los días del turno? */
export function inBlock(d: LocalDate, date: LocalDate, endDate: LocalDate): boolean {
  return d >= date && d <= endDate
}

/** "Lunes", "Lunes y martes" o "Lunes a miércoles" */
export function describeDays(date: LocalDate, endDate: LocalDate = date): string {
  return describeWeekdays(isoWeekday(date), blockLength(date, endDate))
}

function describeWeekdays(first: IsoWeekday, days: number): string {
  const a = WEEKDAY_NAMES[first]
  if (days <= 1) return a
  const last = (((first - 1 + days - 1) % 7) + 1) as IsoWeekday
  return `${a} ${days === 2 ? 'y' : 'a'} ${WEEKDAY_NAMES[last].toLowerCase()}`
}

const fmt = (d: LocalDate, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('es-CL', { ...o, timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`))
const fmtDay = (d: LocalDate) => fmt(d, { day: 'numeric', month: 'short' })

/** "30 nov", "7 y 8 dic", "30 nov y 1 dic" o "7 al 9 dic" */
export function shortRange(date: LocalDate, endDate: LocalDate = date): string {
  const days = blockLength(date, endDate)
  if (days <= 1) return fmtDay(date)
  const sep = days === 2 ? 'y' : 'al'
  const sameMonth = date.slice(0, 7) === endDate.slice(0, 7)
  return `${sameMonth ? fmt(date, { day: 'numeric' }) : fmtDay(date)} ${sep} ${fmtDay(endDate)}`
}

/** "lunes 30 nov" o "lunes y martes 30 nov y 1 dic" (para frases) */
export function turnoDias(date: LocalDate, endDate: LocalDate = date): string {
  return `${describeDays(date, endDate).toLowerCase()} ${shortRange(date, endDate)}`
}

/**
 * Máximo de días que puede durar un turno sin pisarse con su siguiente
 * inicio (ej: si empieza lunes y miércoles, a lo más 2 días).
 */
export function maxBlockDays(rule: Recurrence): number {
  if (rule.kind === 'every_n_days') return Math.min(MAX_DIAS_TURNO, Math.max(1, rule.intervalDays))
  const days = [...new Set(rule.weekdays)].sort((a, b) => a - b)
  if (days.length <= 1) return MAX_DIAS_TURNO
  const gaps = days.map((d, i) => (i + 1 < days.length ? days[i + 1] - d : 7 - d + days[0]))
  return Math.min(MAX_DIAS_TURNO, ...gaps)
}

/** Texto para la tarjeta del turno: "Lunes y martes", "Lunes y jueves · 2 días cada vez"... */
export function describeTemplateDays(rule: Recurrence, days: number): string {
  if (days <= 1) return describeRecurrence(rule, WEEKDAY_NAMES)
  if (rule.kind === 'weekly' && rule.weekdays.length === 1) return describeWeekdays(rule.weekdays[0], days)
  return `${describeRecurrence(rule, WEEKDAY_NAMES)} · ${days} días cada vez`
}
