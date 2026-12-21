import { proEnd } from '../../src/cabinet/pro-term'

export function grantSubscription(now: number,
  account: { is_pro: boolean; pro_expires_at: Date | null }
) {
  return account.is_pro && !account.pro_expires_at ? null
    : proEnd(Math.max(now, account.is_pro ? account.pro_expires_at?.getTime() ?? 0 : 0), { months: 12 })
}

export function newlyRefunded(previous: number, refund: number) {
  return refund === 490 && previous < 490
}
