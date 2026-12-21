import { proEnd } from '../../src/cabinet/pro-term'

export function grantSubscription(now: number,
  account: { is_pro: boolean; pro_expires_at: Date | null; renewal_method: string | null },
  order: { recurring: boolean; opted_out: boolean; consent: boolean },
  savedMethod?: string
) {
  const end = account.is_pro && !account.pro_expires_at ? null
    : proEnd(Math.max(now, account.is_pro ? account.pro_expires_at?.getTime() ?? 0 : 0), { months: 12 })
  const method = order.recurring ? account.renewal_method
    : order.consent && !order.opted_out ? savedMethod ?? null : null
  return { end, method: end ? method : null }
}

export function newlyRefunded(previous: number, refund: number) {
  return refund === 490 && previous < 490
}
