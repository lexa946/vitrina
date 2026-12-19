import { createContext } from 'react'
import type { Plan } from './contracts'

export const PlanContext = createContext<Plan | undefined>(undefined)
