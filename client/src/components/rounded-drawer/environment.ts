// Adapted from Skywt2003/rounded-drawer (MIT License).
import { createContext, useContext } from 'react'
import type { IPhoneEnvironment } from 'iphone-geometry'

export type DrawerEnvironment = IPhoneEnvironment & {
  underToolbar: boolean
  matchScreenCorners: boolean
}

export const EnvironmentContext = createContext<DrawerEnvironment | null>(null)

export function useDrawerEnvironment() {
  return useContext(EnvironmentContext)
}
