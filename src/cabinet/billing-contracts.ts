export type Payment = {
  id: string
  created_at: string
  status: 'pending' | 'canceled' | 'succeeded'
  refunded: string
  receipt?:string
}

export type PaymentSettings = {
  mode:'test'|'live'
  checkoutEnabled:boolean
  enabled: boolean
}
export type BillingHistory = PaymentSettings & {
  rows: Payment[]
}

export type BillingReport = PaymentSettings & {
  registrations: number
  buyers: number
  active: string
  rows: (Payment & { email: string; receipt_sent: boolean; ended:boolean
    provider_id:string|null; granted_until:string|null; refund_pending:boolean
    quote:{total:number;used:number;unused:number;cents:number}|null })[]
}
