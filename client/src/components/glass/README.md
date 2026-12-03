# Glass adapter

`@/components/glass` is the only application-facing import for the Liquid
Glass registry. The registry in `components/liquid-glass/` follows
`bilalgursen/liquid-glass` at `c0ba7e6` (2.4.2). Local deviations are
deliberate and must survive a re-vendor: the four SF Symbols imports
(`glass-search`, `glass-menu`, `glass-select`, `glass-action-button`) come
from `@/icons`, and `glass-button-group.tsx` stays on the 2.1.1
implementation until the UI SDK toolbar semantics are decided separately.
`glass-button.tsx` carries the `swell` prop upstream does not have
(`:38-39`, passed at `:68` and `:82`); `common/Button.tsx` uses it, and the
icon comment names `@/icons` rather than upstream's Hugeicons. Toast 2.4.0
(`glass-toast.tsx`, `glass-gather.ts`) is intentionally not vendored: the
kit's `index.ts` does not export it and the app has no toast caller.
`glass-accordion.tsx` and `glass-dialog.tsx` are vendored with the kit;
`GlassDialog` is re-exported because `common/Modal` renders through it, while
`GlassAccordion` stays unexported until a page needs it.
`glass-layer.tsx` carries one fix upstream does not have yet: the bevel is
`min(sh, DESIGN_HEIGHT) * 0.42`, not `DESIGN_HEIGHT * 0.42`. Upstream computes
a 50px bevel for every host, which is taller than a 36px `size="sm"` button and
cuts its rounded ends flat. Re-apply this after a re-vendor.
A kit upgrade replaces the whole folder; edit local deviations only through
this list, never ad hoc.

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
