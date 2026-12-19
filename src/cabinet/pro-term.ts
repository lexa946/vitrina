export type ProTerm = { days?: number; months?: number }

// Calendar months follow Moscow time, including the last day of shorter months.
export function proEnd(start: number, { days, months }: ProTerm) {
  if (days) return new Date(start + days * 86400000)
  if (!months) return null
  const offset = 3 * 3600000
  const date = new Date(start + offset)
  const day = date.getUTCDate()
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0)
  date.setUTCDate(Math.min(day, date.getUTCDate()))
  return new Date(date.getTime() - offset)
}
