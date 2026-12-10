'use client'
import { Checkbox as CheckboxControl } from '@ui-sdk/react/checkbox'
import { useId, useRef } from 'react'
import { roundRect, scaleOptics } from './glass/draw'
import { PRESS, pressedLens, saturate, sliderOptics, stepSpring, type Spring } from './glass/physics'
import { useGlassCanvas } from './glass/useGlassCanvas'
import { focusRing, useSyncedState, type Theme } from './shared'
export type CheckboxProps = {
  checked?: boolean; onChange?: (checked: boolean) => void; label?: string; description?: string; theme?: Theme
  color?: string; shape?: 'rounded' | 'circle'; size?: 'sm' | 'md' | 'lg'; disabled?: boolean; name?: string; swell?: number
}
const boxSizes = { sm: 18, md: 22, lg: 28 }, BOX = 100, MARGIN = { x: 40, top: 40, bottom: 120 }, CAP = 1.2, REST_BEND = 0.55
export function Checkbox({ checked = true, onChange, label = 'Remember this device', description, theme, color, shape = 'rounded', size = 'md', disabled = false, name, swell = 1.18 }: CheckboxProps) {
  const id = useId(), [on, setOn] = useSyncedState(checked, onChange), box = boxSizes[size], pressedRef = useRef(false)
  const unit = box / BOX, radius = shape === 'circle' ? BOX / 2 : 30
  const sim = useRef({ fill: { x: on ? 1 : 0, v: 0 } as Spring, press: { x: 0, v: 0 } as Spring })
  const canvasSize = { width: (BOX + MARGIN.x * 2) * unit, height: (BOX + MARGIN.top + MARGIN.bottom) * unit }
  const { canvasRef } = useGlassCanvas({
    ...canvasSize, unit, cursorLight: true,
    step(dt, reduced) {
      const s = sim.current
      if (reduced) { s.fill = { x: on ? 1 : 0, v: 0 }; s.press = { x: pressedRef.current ? 1 : 0, v: 0 }; return false }
      const a = stepSpring(s.fill, on ? 1 : 0, 18, 1, dt), b = stepSpring(s.press, pressedRef.current ? 1 : 0, PRESS.omega, PRESS.zeta, dt)
      return a || b
    },
    draw(bg, _fg, tokens) {
      const s = sim.current, x = MARGIN.x * unit, y = MARGIN.top * unit, r = (radius / BOX) * box
      roundRect(bg, x, y, box, box, r); bg.fillStyle = tokens.well; bg.fill()
      const p = saturate(s.fill.x)
      if (p > 0) {
        bg.save(); bg.globalAlpha = p; roundRect(bg, x, y, box, box, r); bg.fillStyle = color ?? tokens.accent; bg.fill()
        if (p > 0.02) {
          const cx = x + box / 2, cy = y + box / 2, pts = [[-0.27, 0.02], [-0.08, 0.2], [0.29, -0.2]].map(([px, py]) => [cx + px * box, cy + py * box])
          const len = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) + Math.hypot(pts[2][0] - pts[1][0], pts[2][1] - pts[1][1])
          bg.save(); bg.strokeStyle = '#ffffff'; bg.lineWidth = box * 0.13; bg.lineCap = 'round'; bg.lineJoin = 'round'
          bg.setLineDash([len, len]); bg.lineDashOffset = len * (1 - p)
          bg.beginPath(); bg.moveTo(pts[0][0], pts[0][1]); bg.lineTo(pts[1][0], pts[1][1]); bg.lineTo(pts[2][0], pts[2][1]); bg.stroke(); bg.restore()
        }
        bg.restore()
      }
      const scaled = scaleOptics(sliderOptics, (BOX * CAP * swell) / 120)
      const lens = pressedLens(s.press.x, { w: BOX * CAP, h: BOX * CAP }, { w: BOX * CAP * swell, h: BOX * CAP * swell }, 0, { ...scaled, restRefraction: scaled.refraction * REST_BEND, cornerRadius: radius * CAP * swell })
      lens.radius = radius * (lens.hy / (BOX / 2))
      return { ...lens, x: MARGIN.x + BOX / 2, y: MARGIN.top + BOX / 2, stretchX: 1, stretchY: 1, shiftX: 0 }
    },
  })
  return (
    <div data-theme={theme} className="inline-flex items-start gap-3">
      <CheckboxControl id={id} checked={on} onCheckedChange={(next) => setOn(next === true)} disabled={disabled} name={name}
        onPointerDown={() => (pressedRef.current = true)} onPointerUp={() => (pressedRef.current = false)} onPointerLeave={() => (pressedRef.current = false)} onPointerCancel={() => (pressedRef.current = false)}
        className={`relative shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${focusRing}`} style={{ width: box, height: box, borderRadius: shape === 'circle' ? box / 2 : box * 0.3 }}>
        <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute" style={{ left: -MARGIN.x * unit, top: -MARGIN.top * unit, ...canvasSize }} />
      </CheckboxControl>
      {label && (
        <label htmlFor={id} className="relative flex cursor-pointer flex-col justify-center select-none" style={{ minHeight: box }}>
          <span className="text-[13px] leading-5 font-medium text-neutral-900 dark:text-white">{label}</span>
          {description && <span className="text-[12px] text-neutral-500">{description}</span>}
        </label>
      )}
    </div>
  )
}
export default Checkbox
