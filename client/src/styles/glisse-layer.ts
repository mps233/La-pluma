// Glisse ships one global stylesheet and inserts it first in <head>. Its
// generic class names (`lg-button`, `lg-input`, `lg-menu`, `lg-switch`,
// `lg-segmented`) are the same ones the app's own Liquid Glass kit emits, so
// an unlayered sheet would outrank the app's Tailwind utilities, which live
// in `@layer utilities`.
//
// Pre-create the sheet under `@layer glisse` instead. `index.html` and
// `main.tsx` pin the order as `properties, theme, base, glisse, components,
// utilities`: glisse overrides the reset, and the app's component, utility,
// and unlayered rules still win where they style the same element. The id
// must stay `glisse-styles` so the library's own insertStyles() leaves this
// sheet in place.
import glisseCss from 'glisse/styles.css?inline'

if (typeof document !== 'undefined' && !document.getElementById('glisse-styles')) {
  const style = document.createElement('style')
  style.id = 'glisse-styles'
  style.textContent = `@layer glisse {\n${glisseCss}\n}`
  document.head.prepend(style)
}
