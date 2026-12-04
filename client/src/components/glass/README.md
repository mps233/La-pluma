# Glass adapter

`@/components/glass` is the only application-facing import for the Liquid
Glass registry. The registry in `components/liquid-glass/` is copied verbatim
from `bilalgursen/liquid-glass` at `a0df5df` (3.0.13); app-specific icons, props, and visual corrections
belong in the adapter or in application code, never in the registry.
`glass-accordion.tsx` and `glass-dialog.tsx` are vendored with the kit;
`GlassDialog` is re-exported because `common/Modal` renders through it, while
`GlassAccordion` stays unexported until a page needs it. `glass-sweep.ts`, `glass-gather.ts`, `glass-wave-model.ts`, and
`glass-wave-renderer.ts` are used behind `themeSweep.ts` (`sweepThemeChange`)
for the app's theme switch as well as `GlassActionButton`.
`glass-toast.tsx` is vendored for completeness and has no caller yet.
A kit upgrade replaces the whole folder; do not edit registry files ad hoc.
Keep the registry byte-identical to the pinned upstream commit.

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
use it for mutually exclusive views. The mobile dock's `GlassNav` uses
`GlassTabs` through this adapter; the preview card remains the only page that
imports the registry `GlassTabs` directly.
