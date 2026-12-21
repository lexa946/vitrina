import { createContext } from 'react'
import type { Account } from './api'

type AccountPlan = Pick<Account, 'isAdmin' | 'isPro' | 'proExpiresAt'>
export const PlanContext = createContext<AccountPlan | undefined>(undefined)
