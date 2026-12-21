export type Payment = {
  id: string
  created_at: string
  status: 'pending' | 'canceled' | 'succeeded'
  refunded: string
  recurring: boolean
}

export type BillingHistory = {
  enabled: boolean
  auto: boolean
  rows: (Payment & { consent: boolean; opted_out: boolean })[]
}

export type BillingReport = {
  enabled: boolean
  registrations: number
  buyers: number
  active: string
  rows: (Payment & { email: string; receipt_sent: boolean })[]
}
