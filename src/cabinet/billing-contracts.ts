export type Payment = {
  id: string
  created_at: string
  status: 'pending' | 'canceled' | 'succeeded'
  refunded: string
}

export type BillingHistory = {
  enabled: boolean
  rows: Payment[]
}

export type BillingReport = {
  enabled: boolean
  registrations: number
  buyers: number
  active: string
  rows: (Payment & { email: string; receipt_sent: boolean })[]
}
