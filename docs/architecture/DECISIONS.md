# Architecture Decision Records

Format: a decision gets an ID, a status (`accepted`, `pending`, `superseded`),
the context, the decision, and the consequences. Pending decisions need a
product or maintainer call and are not implemented by governance rounds.

## ADR-0001: Governance records live in `docs/architecture/`

Status: accepted (2026-11-28)

Context: the repository had no durable place for architecture decisions,
canonical-owner maps, or the refactor backlog. Governance knowledge was spread
across `AGENTS.md`, `README.md`, `DESIGN.md`, and the Go rewrite plan.

Decision: create `docs/architecture/` with an architecture map, invariants,
task pool, progress log, and this decision log. These files describe the
current intended architecture; they never override `DESIGN.md` (visual rules)
or `AGENTS.md` (working rules).

Consequences: every governance round updates `PROGRESS.md`; every accepted
structural decision gets an ADR; stale entries are corrected rather than
duplicated.

## ADR-0002: `AGENTS.md` stays the working-rule SSOT

Status: accepted (2026-11-28)

Context: `AGENTS.md` is loaded by coding agents and already contains the
working rules, verification commands, and safety constraints.

Decision: governance work does not duplicate those rules into
`docs/architecture/`. It references them and adds only the architecture map,
invariants that are being enforced mechanically, and the task pool.

Consequences: one source of truth per rule; governance docs stay small.

## ADR-0003: One PRTS retry cadence

Status: accepted (2026-11-28), implements PD5

Context: after the transport move, activity retried at 250 ms × attempt and
copilot at 500 ms × attempt. Both use three attempts; only the backoff
differed, so the same endpoint behaved differently depending on the caller.

Decision: 500 ms × attempt is the canonical cadence for both callers. It keeps
the existing attempt count and reduces burst load on PRTS; the slowest path
adds at most 750 ms across the retry budget.

Consequences: activity search retries slightly later on transient failures.
The shared `infra/prts.RetryPolicy` still accepts a caller policy, so a future
endpoint with different semantics can opt out explicitly.

## ADR-0004: Page run state stays a projection/local hybrid

Status: accepted (2026-11-28), rejects PD3

Context: the global run projection (`statusStore.runStatus` + `runStore`)
already owns the current server Run. Pages also keep local flags for their own
in-flight request and for client-side workflows (AutomationTasks restores a
local task sequence; DataStatistics spans recognition plus data parsing with
no single server Run). Combat/Roguelike now combine a submit flag with
`useOwnedRunActive`.

Decision: keep the hybrid. The projection owns server-run identity, cross-page
visibility, and terminal state; pages may keep a local flag while their own
request or client workflow is in flight, and `useTaskRestoreMonitor` may
continue mirroring the legacy task status. Do not make the projection the only
writer without a server-side Run covering the whole client workflow.

Consequences: C5b is closed as rejected. Polling and keep-alive semantics stay
unchanged; a future single-Run workflow design would need a new ADR.

## ADR-0005: The CustomTools palette is user content

Status: accepted (2026-11-28), resolves PD6

Context: the custom-tool editor lets the user pick one of 40 generated hues
for a tool icon. The theme-color boundary test flags the palette as a literal.

Decision: keep the 40-hue palette. These are content colors chosen by the
user, not brand or semantic UI colors; they must not be used for chrome,
text, status, or surfaces. The file stays in the color-literal allowlist with
this explicit exception.

Consequences: the allowlist no longer implies a pending migration for
`CustomTools.tsx`; new palettes still need a decision.

## ADR-0006: GlassNav/GlassMenu are application adapters

Status: accepted (2026-11-28), resolves PD7

Context: `DESIGN.md` names `GlassNav` and `GlassMenu` as glass surfaces, which
reads as if they were registry exports. The implementation wraps the official
button-group and dropdown-menu primitives in
`client/src/components/LayoutGlassChrome.tsx`.

Decision: the DESIGN names refer to those application adapters, not to
registry exports. Document the adapter location; do not add a parallel nav or
menu implementation.

Consequences: pages continue to use `Layout`'s nav/menu; the adapters stay the
only place that maps app navigation onto the kit.

## ADR-0007: Page base classes stay in the global layer

Status: accepted (2026-11-28), rejects C9/PD8

Context: `DESIGN.md` already requires page CSS files to hold only single-page
rules and to keep shared components, skeletons, and `app-*` classes global.
Page skeletons reuse the page structural classes and render before the lazy
route CSS loads; several `automation-*` classes are also used by
notification/training/dashboard components. A logs trial moved 46 rules and
matched the live page pixel-for-pixel, but the loading skeleton depended on
the removed base rules.

Decision: keep page-prefixed base rules in `index.css`'s `@layer base`. Route
CSS remains the place for page-specific overrides only, per `DESIGN.md`.
C9 is rejected rather than half-migrated.

Consequences: `index.css` stays larger, but loading states and cross-page
components keep their styles. Revisit only if skeletons become
self-contained or get their own eagerly loaded stylesheet.

## ADR-0008: Primitive colour tokens, phase 1

Status: accepted (2026-11-28), starts PD2

Context: `ios-theme.css` is the effective theme layer but wrote semantic
colour values as literals; `DESIGN.md` requires primitives to be the only
layer with colour literals and semantic tokens to reference them.

Decision: add a `--la-*` primitive palette (blue/green/orange/amber/red/
indigo) and rewire the accent, success, warning, danger, and info semantic
tokens to it. Values are unchanged; alpha variants use `color-mix` against the
same primitive. Surfaces, neutrals, spacing/radius primitives, component
tokens, and the `index.css` fallback layer remain follow-up phases.

Consequences: accent/status tokens now have one literal owner. The rendered
dashboard matched the pre-change screenshots pixel-for-pixel except dynamic
timestamps and status text (light/dark, desktop/mobile).

## ADR-0009: Primitive surfaces, spacing, and component tokens

Status: accepted (2026-11-28), continues PD2

Context: after the accent/status palette, the surface, neutral, spacing,
radius, control, and tabbar values in `ios-theme.css` still wrote literals;
cards and the primary action button had no component aliases.

Decision: add neutral/surface (`--la-gray-*`, `--la-slate-*`), spacing
(`--la-space-*`), radius (`--la-radius-*`), control (`--la-control-*`), and
font-size primitives, and rewire the effective theme tokens to them. Add
`--app-card-radius`, `--app-card-continuous-radius`,
`--app-button-primary-bg`, and `--app-button-primary-text` as component
tokens and use them in the shared card and `.brand-action` rules. Alpha
colours use `color-mix` against the same primitive.

Consequences: semantic tokens in the effective layer now reference primitives
only; component tokens reference semantic tokens only. The `index.css`
fallback palette and the remaining literals inside component rules still need
the same pass.


## ADR-0010: Token layers are complete and guarded

Status: accepted (2026-11-28), completes PD2

Context: the effective theme had primitive/semantic/component layers, but
`index.css`'s fallback palette and colour literals inside component rules still
bypassed them.

Decision: add a self-contained `--la-base-*` primitive palette for the
fallback layer and rewrite its semantic tokens against it. Map every remaining
component-rule colour (shadows, gradients, masks, overlays, contrast
overrides) to `--la-*` primitives, using `color-mix` for alpha variants. Add
`src/styles/tokenLayerBoundary.test.ts`, which fails if a colour literal
appears outside a `--la-*` primitive definition; the status pulse's
`rgb(var(--status-pulse-rgb))` is the documented dynamic exception.

Consequences: both theme files now follow primitive → semantic → component.
A new colour must be added as a primitive first, then referenced by a semantic
or component token. Visual comparison against the previous theme build was
pixel-identical in static regions (light/dark, desktop/mobile); remaining
frame differences come from the animated backdrop, island, PWA prompt, clock,
and status text.


## ADR-0011: Profession glyphs are game identity marks, not UI icons

Status: accepted (2026-11-30)

Context: `DESIGN.md` requires every icon to come from the SF Symbols set in
`@/components/icons` and forbids hand-written SVG in pages. The operator
statistics filters also need the eight Arknights profession glyphs players
recognise from the game's own operator list; SF Symbols has no equivalent, and
substituting generic symbols would make the filter harder to read for anyone
who knows the game.

The glyphs are Hypergryph/Yostar artwork. The 255x255 transparent versions in
Aceship/Arknight-Images (`classes/class_*.png`) match the official client's
42x42 `icon_profession_*.png` filter icons, but are usable at any size. Neither
source carries a license.

Decision: keep the SF Symbols rule and carve out one narrow exception for game
identity marks. `client/src/icons/professionGlyphs.ts` holds one traced Bézier
path per profession, keyed by the `FilterProfession` values the Agent API and
MAA already use (`PIONEER`, `WARRIOR`, `TANK`, `SNIPER`, `CASTER`, `MEDIC`,
`SUPPORT`, `SPECIAL`). `client/src/components/ProfessionIcon.tsx` is the only
renderer. The data is generated by
`client/scripts/generate-profession-glyphs.py` from the source artwork and
committed, matching the committed-outline approach `sfSymbolData.ts` already
uses — no runtime asset fetch, no new static route.

Constraints that keep the exception narrow:

- The glyph is always drawn next to the profession's visible Chinese name. It
  is `aria-hidden` and never carries the value on its own, per the
  "don't signal by icon alone" rule.
- Colour comes from `currentColor`. No profession gets its own palette.
- Only the eight profession glyphs are committed. The 57 branch icons and the
  PNG sets stay out of the repository.
- Any second family of game glyphs needs its own decision.

Consequences: `DESIGN.md`'s icon section names this exception. The artwork
remains Hypergryph/Yostar property and is used here for a local, non-commercial
tool; redistributing this repository does not grant rights to the glyphs. The
first consumer is the profession filter in `DataStatistics.tsx`.

## ADR-0013: The operator sort strip renders one control per filter

Status: accepted (2026-12-01)

Context: the operator filter row was a wrap of labelled menus. It needed to read
like the in-game operator list's header: one dark rule-separated strip with the
filters as icons, the sort terms as labels carrying a direction caret, and the
count at the far end.

A first attempt rendered each filter twice — a labelled trigger for phones and an
icon trigger for the rail — both sharing one `openMenu` key. That broke real
behaviour rather than just tests: both instances mounted a menu, both registered
document-level pointerdown/focusin listeners, and each closed the other's menu.
Arrow-key navigation and Escape-to-trigger focus both failed. Layering `scope`,
`useScopeMatches`, `openerRef` and `ownsMenuRef` over the duplication did not fix
it; removing the duplication did.

Decision: one `FilterMenu` instance per filter renders both trigger faces inside
a single button, and CSS chooses which face is visible — text below 64rem, icon
above it. The narrow row and the wide strip are therefore the same controls at
every width, and each filter owns exactly one button and one menu.

The strip is built from semantic tokens added to both themes:
`--app-sortbar-bg`, `--app-sortbar-text`, `--app-sortbar-text-strong`,
`--app-sortbar-rule` and `--app-sortbar-active`. It is dark in the dark theme and
a raised light surface in the light theme, so it follows the theme rather than
pasting a black bar onto a light canvas.

Measured contrast against the strip's own background (light / dark):

| Element | Light | Dark | Requirement |
| --- | --- | --- | --- |
| Active sort term | 4.83 | 7.99 | 4.5:1 text |
| Inactive sort term | 5.74 | 6.75 | 4.5:1 text |
| Filter icon | 5.74 | 6.75 | 3:1 non-text |
| Count | 4.83 | 7.99 | 4.5:1 text |
| Rule | 8.71 | 3.35 | 3:1 non-text |

Consequences: `DataStatistics.grid.test.ts` and the layout tests stay green
without weakening any behavioural assertion. `DataStatistics.layout.test.tsx`
gains a guard that each filter key has exactly one container and that six
triggers exist. The wide strip deliberately has no "⋯" button: all six filters
are visible controls, so an ellipsis would be decoration with no target. The
narrow row keeps the labelled menus plus the sort menu and reset button.

## ADR-0012: The operator gallery sizes cards by column count, not by stretching

Status: accepted (2026-12-01)

Context: the operator gallery in `DataStatistics.tsx` stopped its responsive
ladder at `xl:grid-cols-6`. The content pane keeps growing with the window, so
past that breakpoint every extra pixel widened the cards. Measured in the running
client: six columns at 1440 px (176 px portraits) and *still* six at 1920 px, so
portraits got larger on the wider screen — the inverse of what a wide window
should buy. On a roughly 1700 px window this left six very large cards per row.

Decision: the gallery's column ladder moved into
`client/src/styles/pages/statistics.css`, keyed on `.data-statistics-operator-grid`,
with the counts in the stylesheet rather than `grid-cols-*` utilities on the
element. Two columns on phones, then 5 / 6 / 7 / 9 / 10 at 40 / 48 / 64 / 80 / 96 rem.
The card gap stays `var(--app-space-card)` — the `gap-4` token `DESIGN.md`
requires for card grids. It resolves to 12 px at the widths below (the wide
desktop theme tightens it), matching the committed spacing tokens.

The counts cannot be utilities on this element. In Tailwind v4 the project's
`@theme` block maps `--spacing-4/5/6` to the semantic app-space tokens while
`--spacing` stays 0.25rem, so `gap-4` compiles to `gap: var(--spacing-4)` and
`gap-3` to `gap: calc(var(--spacing) * 3)`. An element carrying both takes
whichever utility is emitted last, independent of the token. A plain `gap`
declaration in the page stylesheet has no utility to collide with.

Measured in the running client after the change (owned card, so the tallest
variant):

| Viewport | Columns | Card | Was |
| --- | --- | --- | --- |
| 390 px | 2 | 155 px | 155 px |
| 900 px | 6 | 126 px | 4 → 146 px |
| 1100 px | 7 | 94 px | 5 → 138 px |
| 1440 px | 9 | 114 px | 6 → 176 px |
| 1920 px | 10 | 150 px | 6 → 256 px |

Consequences: at 1440 px a row shows nine operators instead of six and cards are
about a third smaller; at 1920 px cards are 42% smaller. Names still fit — no
card in the rendered grid truncated its name at any of the widths above.
`DataStatisticsSkeleton.tsx` keeps its own fixed grid; it is a loading
placeholder and was left alone.

The ladder has no unit test for the numbers: `@tailwindcss/vite` returns an empty
string for `?raw` CSS imports under Vitest, and the app tsconfig has no Node
types for a filesystem read. `DataStatistics.grid.test.ts` therefore guards the
hook class on both render paths, and the table above is the browser-measured
record. Anyone changing the breakpoints should re-measure and update it.

Not fixed here: `.data-statistics-operator-item` still carries a flat
`contain-intrinsic-size: auto 13rem` from before this change. It only affects the
scroll-height estimate for off-screen rows, and deriving it per breakpoint needs
the sidebar's collapsed state, which `100vw` cannot see — attempted and reverted
rather than shipping a worse estimate. Treat it as a separate task.
