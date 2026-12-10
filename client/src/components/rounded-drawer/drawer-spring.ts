// Adapted from Skywt2003/rounded-drawer (MIT License).
// Unit-mass spring fitted to the native medium sheet.
export const drawerSpring = { type: 'spring', mass: 1, stiffness: 400, damping: 42 } as const

export interface SwipeSample {
  time: number
  y: number
}

// Motion takes signed velocity in px/s. A stationary hold must not inherit
// momentum from a move that occurred before the user paused.
export function releaseVelocity(samples: SwipeSample[], time: number) {
  const last = samples.at(-1)
  const previous = samples.at(-2)
  if (!last || !previous || time - last.time > 80) return 0
  const elapsed = last.time - previous.time
  if (elapsed <= 0 || elapsed > 80) return 0
  return ((last.y - previous.y) * 1000) / elapsed
}
