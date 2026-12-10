'use client'

import './style.css'
import { Drawer } from '@base-ui/react/drawer'

export * from './rounded-drawer'
export { RoundedDrawerProvider, type RoundedDrawerProviderProps } from './provider'
export { useDrawerEnvironment, type DrawerEnvironment } from './environment'
export { canMatchScreenCorners, canRenderUnderToolbar, isStandaloneDisplayMode } from './screen-alignment'
export const createRoundedDrawerHandle = Drawer.createHandle
