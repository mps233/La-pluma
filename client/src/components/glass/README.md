# Glass adapter

`@/components/glass` is the only application-facing import for the Liquid
Glass registry. The registry in `components/liquid-glass/` follows
`bilalgursen/liquid-glass` at `7419236` (Tabs 2.3.6). Local deviations are
deliberate and must survive a re-vendor: the four SF Symbols imports
(`glass-search`, `glass-menu`, `glass-select`, `glass-action-button`) come
from `@/icons`, and `glass-button-group.tsx` stays on the 2.1.1
implementation until the UI SDK toolbar semantics are decided separately.
`glass-accordion.tsx` and `glass-dialog.tsx` are vendored with the kit but
are not re-exported from the adapter; adopting them is a separate decision.
A kit upgrade replaces the whole folder; do not edit registry files in place.

## Rules

- Application, common, and page components import glass primitives from
  `@/components/glass`, never from `@/components/liquid-glass/...`.
- The adapter re-exports the primitives the app actually uses. Add an export
  when a second caller needs it; do not re-export the whole kit.
- `GlassSearch` is imported from the registry's `glass-search` module inside
  this adapter and re-exported here. The desktop sidebar uses it with one
  workspace layer; it owns its results list and navigation.
- `PreviewModeControls.tsx` is the documented exception: DESIGN.md allows the
  preview card to use the registry `GlassTabs` directly. Do not spread that
  exception to other pages.
- Tests may mock the adapter module; mocking a registry subpath would couple
  the test to the vendored file layout.

`GlassSegmented` is the app's segmented control built on the kit lens. Pages
use it for mutually exclusive views; the preview card's `GlassTabs` remains
the only raw-tabs use.
