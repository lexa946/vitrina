export type AdminReport = {
  enabled: boolean
  days: number
  registrations: number
  projects: number
  live: number
  bytes: number
  visitors: number
  active: number
  interest: number
  returns: number
  started: number
  created: number
  downloaded: number
  seconds: number | null
  median: number | null
  edited: number
  previewed: number
  ready: number
  funnel: { home: number; catalog: number; chosen: number; imports: number }
  events: Record<string, { users: number; hits: number }>
  templates: Record<string, number> | null
}
