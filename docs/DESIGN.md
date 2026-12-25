# La Pluma Design & Motion Principles

La Pluma follows a **macOS 27 / iOS 26 Liquid Glass** visual language paired with crisp Arknights/PRTS iconography.

## Visual Hierarchy & Surfaces

1. **No Card-Inside-Card Nesting**
   - Avoid wrapping bordered cards inside other bordered cards. Use spacing, subtle tonal contrast, and typography to establish hierarchy instead of stacking containers.
   - Avoid raw horizontal divider lines floating directly over flat tinted backgrounds.
2. **Icon-First Compact Chrome**
   - In dense surfaces (dashboard summary tiles, macOS status-bar popover, mobile dock), prefer crisp recognizable icons and compact counters over verbose text rows or bulky capsules.
   - Never place badges or capsules where they cover primary visual gauges (such as the sanity liquid level).
   - Use clear state contrast: **muted gray when incomplete → bright/lit when completed** (avoid garish saturated status pills unless semantically critical).
3. **Pixel-Consistent Alignment**
   - Lists, cards, and metric rows with variable-length labels (operator names, stage names, task titles) MUST reserve consistent alignment columns/slots so icons and thumbnails line up vertically across every row.
   - Keep clear visual separation between selected state and hover state; never let hover outlines crowd or merge into adjacent selected items.
   - Do not leave dead empty whitespace in active cards when content is sparse — fill containers cleanly with balanced proportions.

## Design Token & CSS Boundaries (Enforced by Tests)

All first-party styles under `client/src/` (excluding explicitly vendored directories) MUST pass the boundary tests:
- `themeColorBoundary.test.ts` — no raw hex/rgb/hsl color literals outside primitive definitions.
- `tokenLayerBoundary.test.ts` — every `--app-*` / `--la-*` custom property must be defined; keep color literals inside primitives.
- `designGuardBoundary.test.ts` — use semantic radius/duration/easing tokens; gate `:hover` rules inside `@media (hover: hover)`.
- `controlGeometryBoundary.test.ts` & `shellMotionBoundary.test.ts` — preserve touch target sizing and shell spring contracts.
- `apiBoundary.test.ts` — route all network calls through `client/src/services/api.ts`.

## Motion & Liquid Glass Engineering

1. **Zero Layout Jump on Route Entry**
   - Preloaded lazy routes must resolve synchronously without flashing Suspense skeletons.
   - Skeleton headers/footers must match real workspace geometry so initial mount never jumps vertically.
   - Popovers, menus, and spring entrances must animate from their true anchor — never spawn far above/offset from the trigger.
2. **iOS WebKit `backdrop-filter` Safety**
   - Never combine large outer `box-shadow` + `overflow: hidden` + `backdrop-filter` on the same element on iOS WebKit (triggers `CABackdropLayer` paint-rect offset). Separate outer shadow shells from shadow-free inner backdrop planes.
3. **Mobile PWA Liquid Glass Performance (60–120fps)**
   - Point `GlassSurface` `backdropRef` at the **moving content container** (`.la-pluma-content`), not a stationary scroll host, so scrolling uses GPU UV shifting instead of full DOM rescans.
   - Pause background `scan()` / `refreshPlate()` while a `GlassLens` is actively dragging or mid-jump, and defer heavy workspace commits briefly so the glass flight completes smoothly before heavy DOM work runs.
   - Use `bare` + opaque resting tint (`--app-glass-segmented-lens-tint`) for page-level segmented controls (`GlassTabs`) so idle/scroll cost stays near zero (`isCalm === true`).
   - Always apply `touch-action: none` on interactive `tabs` and `segments` tracks and buttons so iOS Safari does not hijack taps with `pointercancel`.
4. **Reduced Motion Respect**
   - Every spring, transition, and morph must honor `prefers-reduced-motion: reduce`.
