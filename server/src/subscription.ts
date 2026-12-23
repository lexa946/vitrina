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

export function earlyEnd(p: {
  eligible:boolean; paid_at:Date|null; granted_until:Date|null; refunded:string
}, now = Date.now()) {
  if (!p.eligible || !p.paid_at || !p.granted_until || now >= +p.granted_until) return null
  const day = 86400000
  const total = Math.round((+p.granted_until - +p.paid_at)/day)
  if (total !== 365 && total !== 366) return null
  const used = Math.max(0, Math.min(total, Math.floor((now - +p.paid_at)/day)))
  const unused = Math.round(49000*(total-used)/total)
  return {total,used,unused,cents:Math.max(0,unused-Math.round(Number(p.refunded)*100))}
}

export const eligibleForEnd = `(p.status='succeeded' AND p.ended_early_at IS NULL
  AND p.refunded<490 AND a.is_pro AND a.pro_expires_at=p.granted_until
  AND p.granted_until>now() AND p.refund_target IS NULL)`
