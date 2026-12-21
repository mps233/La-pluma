import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// An installed PWA is a fixed-scale console. The CSS touch-action blocks
// pinch/double-tap zoom on Chromium; iOS Safari ignores viewport zoom rules,
// so stop its page-zoom gesture too. Regular browser tabs keep accessibility
// zoom, and component-level touch handling is unaffected.
const standalonePWA = window.matchMedia?.('(display-mode: standalone)')?.matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true
if (standalonePWA) {
  document.documentElement.classList.add('is-standalone-pwa')
  for (const eventName of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(eventName, (event) => event.preventDefault(), { passive: false })
  }
}

// Safari on iOS applies :active to a touched element only when the page
// listens for touches. One empty passive listener gives every control its
// pressed state without intercepting the gesture.
document.addEventListener('touchstart', () => {}, { passive: true })

// Pin the CSS cascade layer order before any component stylesheet mounts so
// `@layer components` never precedes `@layer base`. (index.html carries the
// same statement for non-React shells; React's hoisted copy lands first.)
const CASCADE_LAYER_ORDER = '@layer properties, theme, base, components, utilities;'

// eslint-disable-next-line react-refresh/only-export-components -- entry module, no Fast Refresh boundary
function CascadeLayers() {
  return <style href="la-pluma-cascade-layers" precedence="default">{CASCADE_LAYER_ORDER}</style>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CascadeLayers />
    <App />
  </StrictMode>,
)
