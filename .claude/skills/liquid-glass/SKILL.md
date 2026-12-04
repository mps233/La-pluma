---
name: liquid-glass
description: Adds liquid glass UI to a React app with Liquid Glass UI (bilalgursen/liquid-glass). Copy-paste components drawn in WebGL2, one verb each, installed as the real files instead of re-implemented. Use when the user asks for liquid glass, glassmorphism with real refraction, Apple-style glass, glass buttons, cards or widgets, glass tabs, sliders, switches, toggles or checkboxes, glass selects, menus, popovers, dialogs, modals, accordions or search fields, gooey or droplet buttons, slide to confirm / slide to pay / slide to unlock, a whole screen built from glass controls, or mentions Liquid Glass UI.
---

# Liquid Glass UI

This skill installs the kit's components, picks the right one for a need and puts them together in a screen. Each component does one thing, named by a verb, and is drawn by an engine whose look depends on exact constants.

Docs: https://liquidglass.onemorethink.dev. Every page also exists as Markdown (`/docs/<page>.md`), and `/llms-full.txt` holds all of them.

Writing a shader, restyling the glass or changing how a component moves is not this skill's: the files are installed as they are. Motion and visual polish of the page around the glass belong to the project's own conventions.

## Hard rules

1. **Install, never re-implement.** Use the shadcn command below, or copy the files from https://github.com/bilalgursen/liquid-glass/tree/main/src/components byte for byte. Do not write your own shader, port the engine to another library, "simplify" it or translate identifiers.
2. **Do not edit files in `components/liquid-glass/`.** Customise only through documented props, `className` (`bg-*`, `text-*`, sizes, position) and the `--glass-tint` CSS variable.
3. **Copy the examples as they are.** The code in `references/components.md` is the exact source of each live demo.
4. **Check the stack first.** React 19, Tailwind CSS v4 and an `@/` import alias to the source folder. The files already start with `"use client"`.

## Pick by the verb

One need, one component. They never overlap.

| Verb | Need | Use | Item |
| --- | --- | --- | --- |
| Press | One glass button, or a router link styled as one | `GlassButton` | `button` |
| Merge | One async action whose result shows on the button (Deploy → Deploying… → Deployed ✓) | `GlassActionButton` | `action-button` |
| Travel | Tabs or a segmented control with a sliding glass lens | `GlassTabs` | `tabs` |
| Flow | A one-word "New" badge with its text flowing through glass | `GlassBadge` | `badge` |
| Drag | A deliberate action a stray tap must not trigger (Slide to send $240 → Sending… → Sent ✓) | `GlassSlideToConfirm` | `slide-to-confirm` |
| Hold | A small card of content over colour, imagery or motion (a weather widget, a now-playing card) | `GlassCard` | `card` |
| Share | Two to five related actions in one body of glass (a toolbar, map controls, a split button) | `GlassButtonGroup` | `button-group` |
| Slide | Picking a value on a range (volume, brightness) | `RangeSlider` | `slider` |
| Flip | An on/off setting that takes effect at once | `Switch` | `switch` |
| Tick | Choosing items in a list or a form | `Checkbox` | `checkbox` |
| Stretch | Picking one option from a list that opens out of its button | `GlassSelect` | `select` |
| Open | A few plain actions out of a button, or out of a button group's three dots | `GlassDropdownMenu` | `dropdown-menu` |
| Unfold | A little more about one control, or a few choices for it, out of the button itself | `GlassPopover` | `popover` |
| Grow | A full menu on any side: checkable options, one choice among a few, groups, shortcuts, submenus | `GlassMenu` | `menu` |
| Find | One field that searches several kinds of things, from sources that answer at different speeds | `GlassSearch` | `search` |
| Rise | A task the whole page waits for: a short form, a rename, a question before something is deleted | `GlassDialog` | `dialog` |
| Expand | A short list looked at one item at a time (pills that open into cards), or questions and answers (`variant="tiles"`) | `GlassAccordion` | `accordion` |
| Arrive | News that asks nothing, or offers one way back (saved, sent, Undo), and the outcome of something that took a moment | `GlassToaster` | `toast` |
| Turn | The one step that changes the whole screen (sign in, pay, open the product): the page turns behind a band of colour | `sweepPage` | `sweep` |
| — | All of them, the controls included (so it brings `three`) | — | `liquid-glass` |

## Install

```bash
npx shadcn@latest add https://liquidglass.onemorethink.dev/r/<item>.json
```

Everything except `GlassActionButton`, `GlassBadge`, `GlassSlideToConfirm` and `GlassCard` takes its behaviour from UI SDK and needs `@ui-sdk/core` and `@ui-sdk/react`. UI SDK is in beta: keep the exact versions the install adds. `RangeSlider`, `Switch` and `Checkbox` also need `three`. Those four have no npm dependencies.

## Import from the component's own file

The index (`@/components/liquid-glass`) exports `GlassButton`, `GlassActionButton`, `GlassTabs`, `GlassBadge`, `GlassSlideToConfirm`, `GlassCard`, `GlassButtonGroup` and the building blocks. Everything else is imported from its own file.

| Component | Import from | Parts and main props |
| --- | --- | --- |
| `GlassButton` | index | `material` (`clear` \| `tinted`), `size`, `icon`, `iconPosition`, `tint`, `asChild` |
| `GlassActionButton` | index | `onAction`, `pendingLabel`, `successLabel`, `resetAfter`, `size`, `sweep` (`true` or `{ change, from, colors }`: its success turns the whole page, as `sweepPage` does) |
| `GlassTabs` | index | `options`, `value`, `onValueChange`, `aria-label`, `size` |
| `GlassSlideToConfirm` | index | `children` (the instruction, a string), `onConfirm`, `pendingLabel`, `successLabel`, `errorLabel`, `fillClassName`, `size` |
| `GlassCard` | index | `blur` (`3px`), `tint` (`0.85` light, `0.62` dark), `live` when something moves behind it, `material` |
| `GlassButtonGroup` | index | `GlassButtonGroupItem`, `GlassButtonGroupSeparator`, `GlassButtonGroupText`; `orientation`, `size`, `material`, `disabled` |
| `RangeSlider` | `controls/RangeSlider` | `value`, `onChange`, `min`, `max`, `step`, `label`, `size` |
| `Switch` | `controls/Switch` | `checked`, `onChange`, `label`, `size` |
| `Checkbox` | `controls/Checkbox` | `checked`, `onChange`, `label`, `size` |
| `GlassSelect` | `glass-select` | `label`, `options`, `value`, `onValueChange`, `placeholder` |
| `GlassDropdownMenu` | `glass-dropdown-menu` | `GlassDropdownMenuTrigger` (`asChild`), `GlassDropdownMenuContent`, `GlassDropdownMenuItem` (`onSelect`, `destructive`), `GlassDropdownMenuSeparator` |
| `GlassPopover` | `glass-popover` | `GlassPopoverTrigger`, `GlassPopoverContent` (`over`, `align`), `GlassPopoverTitle`, `GlassPopoverDescription`, `GlassPopoverClose` (`variant="solid"`, `onClick`) |
| `GlassMenu` | `glass-menu` | `GlassMenuTrigger`, `GlassMenuContent` (`side`, `align`), `GlassMenuItem` (`onSelect`, `destructive`, `shortcut`), `GlassMenuCheckboxItem` (`value`, `checked`, `onCheckedChange`), `GlassMenuRadioGroup` + `GlassMenuRadioItem`, `GlassMenuGroup` + `GlassMenuLabel`, `GlassMenuShortcut`, `GlassMenuSeparator`, `GlassMenuSub` + `GlassMenuSubTrigger` + `GlassMenuSubContent` |
| `GlassSearch` | `glass-search` | `label`, `layers` (`{ value, label, icon, items?, search? }[]`), `onAction(item, layer)`, `placeholder`, `layersAfter` |
| `GlassDialog` | `glass-dialog` | `GlassDialogTrigger` (a `GlassButton`; `asChild`), `GlassDialogContent` (`dim`, `inline`), `GlassDialogTitle`, `GlassDialogDescription`, `GlassDialogFooter`, `GlassDialogClose` (`variant="solid"` or `"destructive"`, `onClick`, `type="submit"`); `alert`, `createDialogController()`, `createConfirm()` |
| `GlassAccordion` | `glass-accordion` | `GlassAccordionList`, `GlassAccordionItem` (`value`), `GlassAccordionTrigger`, `GlassAccordionContent`, `GlassAccordionPrevious`, `GlassAccordionNext`, `GlassAccordionClose`; `variant`, `defaultValue` / `value` (lists), `multiple`, `collapsible`, `hiddenUntilFound` |
| `GlassToaster` | `glass-toast` | `GlassToaster` once near the root (`side`, `align`, `maxVisible`, `gather`, `title`, `labels`, `expanded`, `toaster`), then `toast()`, `toast.success` / `.info` / `.warning` / `.error` / `.loading`, `toast.promise()`, `toast.update()`, `toast.dismiss()`; `createToaster()`; for a toast of your own: `GlassToast` (`icon`), `GlassToastTitle`, `GlassToastDescription`, `GlassToastAction`, `GlassToastClose` |
| `sweepPage` | `glass-sweep` | A function: `sweepPage({ ...sweepFrom(control), work, change })` returns `false` when nothing can play (then call `change` yourself); `from` (`top`, `bottom`, `left`, `right`, `center`), `colors` (four hex from the back of the band's wake to its front: deep, vivid, light, pale; or `null`, the kit's palette); `pullPage(slider)` before a Slide to Confirm's sweep; defaults on `SWEEP` |

Every prop, with its default, is in `references/components.md`.

```tsx
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowRight02Icon } from '@hugeicons/core-free-icons'
import Link from 'next/link'
import { GlassActionButton, GlassButton, GlassTabs } from '@/components/liquid-glass'

// Clear glass bends whatever is behind it; tinted glass takes the background class.
<GlassButton icon={<HugeiconsIcon icon={ArrowRight02Icon} />}>Get started</GlassButton>
<GlassButton material="tinted" className="bg-orange-500 text-white">Continue</GlassButton>

// The glass on your own element (keeps its navigation).
<GlassButton asChild><Link href="/docs">Read the docs</Link></GlassButton>

// The arrow floats apart as a droplet; pressed, it melts in and stays merged.
<GlassActionButton material="tinted" className="bg-neutral-900 text-white"
  pendingLabel="Deploying" successLabel="Deployed" onAction={deploy}>
  Deploy
</GlassActionButton>

<GlassTabs aria-label="Range" value={v} onValueChange={setV}
  options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }]} />
```

## Return the real promise

`GlassActionButton` (`onAction`) and `GlassSlideToConfirm` (`onConfirm`) show the work on the glass, so hand them the promise of the work itself, never a timer. A rejection springs the slide's thumb back and shows `errorLabel`. The action button stays merged after a success; `resetAfter` (ms) splits its droplet off again. For the one action that changes the whole screen (Publish, Pay, Sign in), give it `sweep={{ change }}`: the page leans in towards where the band will come from while `onAction` runs and a band of colour crosses the screen on the success, with what `change` did (a navigation, a state update) behind it. One such button in an app, not one per screen.

```tsx
<GlassSlideToConfirm pendingLabel="Sending" successLabel="Sent" onConfirm={send}>Slide to send $240</GlassSlideToConfirm>
```

## The group is the glass, its items are plain

`GlassButtonGroup` draws one body of glass and its items are plain buttons (`GlassButtonGroupItem`): never put a `GlassButton` inside it. It is tinted white by default; colour it with a `bg-*` class on the group, or pass `material="clear"`. Nest groups to set some actions apart. It is a toolbar: give it an `aria-label`; Tab stops in it once and the arrow keys move between its items.

## The button becomes what it opens

A popover, a menu and a select's list are the same glass as the button that opened them, so let the component place them.

- **`GlassPopover`.** Its button is hidden while the popover is out, so always leave a way to close: `GlassPopoverClose`, or the press outside. It opens from its button's edge (`over="center"`: around the button). Add no `sideOffset` unless you mean to place it.
- **`GlassMenu`.** Its button is hidden while the menu is out; it closes on a press outside, a choice or Escape. Say where it lies with `side` and `align` on `GlassMenuContent`; never offset it over the button.
- **`GlassDropdownMenu`.** To open it from a button group, wrap that one `GlassButtonGroup` and the content in it, and put `GlassDropdownMenuTrigger asChild` around one `GlassButtonGroupItem`.
- **`GlassSelect`.** It is clear glass: give it something to bend.

## Let the search own its list

Give `GlassSearch` its `layers`: each has `items` (known up front, ranked as the user types), `search(query, signal)` (a promise whose results join the list when it settles), or both. Do not filter or debounce yourself, and add no results list of your own under it: the field grows into its own. Its layers bud off as droplets only after the empty field has been waited on (`layersAfter`, `2000ms`), so do not expect them on first paint. It is `48px` tall and clear glass: size its width with `className` and give it something to bend. It covers what is below it when it opens: leave it room, or let it cover.

## The dialog's pane never scrolls

Always give `GlassDialogContent` a `GlassDialogTitle`. Long content scrolls in a child with `min-h-0 overflow-y-auto`, never in the pane.

- **A form.** `<form method="dialog">` with `<GlassDialogClose type="submit" variant="solid">`: it closes only when the form is valid.
- **Inside a box.** `inline` on the content, with `modal="trap-focus"`, keeps it inside the nearest positioned box.
- **A question before something is deleted.** Pass `alert`, put Cancel first and give the confirming part `variant="destructive"`.
- **Asking from code.** `const ask = createConfirm()`, `controller={ask.controller}` on the dialog, `value="confirm"` on the confirming Close part, then `if (await ask()) …`. `createDialogController()` opens a dialog from anywhere.

Content that belongs to one button and should leave the page usable is a `GlassPopover`, not a dialog.

## The motion owns the accordion's size

`GlassAccordion` is pills that each open into a card: the items stand in a `GlassAccordionList`, and `GlassAccordionPrevious`, `GlassAccordionNext` and `GlassAccordionClose` are yours to place. With `variant="tiles"` the items are the accordion's own children, with no list and no buttons. Each `GlassAccordionItem` has a `value`; `defaultValue` and `value` are lists (`['shipping']`). Do not set a size, corners or vertical margins on an item. Its glass is frosted like the dialog's pane: put it over a picture, a coloured section or a page of text, never on a blank page.

## Bring your own markup with the building blocks

- **`GlassLens`** (ships with `GlassTabs`) puts the travelling lens on your own Radix Tabs or radio group.
- **`GlassPopup`** (`useGlassPopup`, `GlassPopupAnchor`, `GlassPopupSurface`; ships with `GlassSelect`) makes your own menu or popover one body with its control. The content must carry `data-open` / `data-ending-style` and stay mounted while it animates out, as UI SDK's popups do. `useGlassPopup({ opening: 'morph' })` is the popover's motion, with the content wrapped in a `data-glass-list` element and laid over its control; `{ opening: 'grow' }` is the menu's, with the content's children wrapped in a `data-glass-list` element.

## No fallbacks of your own

Without WebGL2, or before the first frame, a component shows its plain CSS look. Reduced motion freezes the glass. The glass reads its colours from CSS, so any theme system works, and clear glass picks its text colour from its own tone. Add no fallback, no dark-mode switch and no motion guard around a component.

## Building a whole screen

One control is the easy case. For an editor, a dashboard or a settings page the layout is yours: panels, grid and spacing are plain markup. Read `references/layout.md` before you write one; it has the recipes and the code. The heights and the 8 px between glass buttons below are the kit's and always hold. The gaps are starting points: where the project has a spacing scale, use its tokens.

General layout craft (hierarchy, responsive structure, right-to-left) is not this skill's: follow the project's conventions.

### Glass on the controls, plain panels

Buttons, a toolbar, tabs, a slider and a menu are glass. A sidebar, an inspector or a timeline is a plain element with its own background and border. `GlassCard` is a small card over colour or motion, never a layout box. One `GlassActionButton` per screen.

### Give clear glass something to bend

Clear glass over a flat, empty panel reads as a grey pill: there, use `material="tinted"` with a `bg-*` class. The glass does not see shadows, `::before`/`::after`, conic gradients, masks, rotation or CSS filters.

### One height per row

A row of controls is `40px` or `48px` tall and everything in it takes the `size` that gives that height. Never scale a control or override its height.

| Row | `GlassButton`, `GlassActionButton`, `GlassButtonGroup` | `GlassTabs` | `GlassSlideToConfirm` | `GlassSelect`, `GlassSearch` |
| --- | --- | --- | --- | --- |
| `32px` | `sm` | — (`sm` is `36px`) | — | — |
| `40px` | `md` | `md` | `sm` | — |
| `48px` | `lg` | `lg` | `md` | always (no `size`) |

`Switch` (`22`, `28`, `36px`) and `Checkbox` (`18`, `22`, `28px`) sit centred in the row. `GlassSelect` is `256px` wide unless `className` gives a width.

### Icons for actions, words for choices

The kit ships no icons: install a set before building a toolbar. The examples use Hugeicons (`@hugeicons/react` with `@hugeicons/core-free-icons`): `<HugeiconsIcon icon={PlayIcon} />`. Any inline SVG set works. Transport and editing actions (play, skip, undo, redo, split, zoom) are icons, each with an `aria-label`; tabs, options and the main call to action stay words. `GlassButton` takes `icon`; an icon alone is `className="w-10 !px-0"` at `md`. Never size the icon yourself.

### Group with space, on one scale

Without a project scale: `8px` between the controls of a row, `12px` between rows, `16px` of padding in a panel, `12px` between panels, and at least twice the inner gap between two groups. Two glass buttons closer than `6px` melt into one body, so separate buttons stay `8px` or more apart whatever the scale says; actions that belong together go into one `GlassButtonGroup`.

### Fill the screen

Columns stretch to the bottom and scroll inside themselves (`min-h-0`, `minmax(0, 1fr)`, `overflow-auto`). The top bar is full: the name at one end, the actions at the other, the screen's main control between them.

### One word in a badge

`GlassBadge` is `22` by `64px` and its text flows through it: one word that fits whole ("New", "Beta", about six letters). A status with more to say is a plain element.

### Pick what opens by what it holds

A field's value among several → `GlassSelect`. A few plain actions → `GlassDropdownMenu`. Checkbox or radio items, groups, submenus or a set side → `GlassMenu`. More about one control with the page still usable → `GlassPopover`. The whole page waits → `GlassDialog`.

## Before you finish

Look for each of these in what you wrote.

| Before | After | Why |
| --- | --- | --- |
| A shader, a `backdrop-filter` or a canvas of your own "like" the kit's | The installed component | The look depends on the engine's exact constants |
| An edit inside `components/liquid-glass/` | A documented prop, `className` or `--glass-tint` | The files are copied verbatim, never changed |
| `import { GlassSelect } from '@/components/liquid-glass'` | `from '@/components/liquid-glass/glass-select'` | Only the index's own components come from the index |
| `onAction={() => setTimeout(done, 1000)}` | `onAction={() => deploy()}`, returning the promise | The glass shows the real work |
| `<GlassButton>` inside a `GlassButtonGroup` | `<GlassButtonGroupItem>` | The group is the glass; a button in it is glass on glass |
| A `GlassButtonGroup` with no `aria-label` | Name the toolbar | It is one tab stop and needs a name |
| `sideOffset` on a popover, or a menu offset over its button | `over`, `side` and `align` | The button becomes what it opens |
| A `GlassPopover` with no way to close | `GlassPopoverClose` | Its button is hidden while it is out |
| A results list under `GlassSearch`, or `filter` / debounce around it | `layers` with `items` or `search` | The field grows into its own list |
| `overflow-y-auto` on `GlassDialogContent`; no `GlassDialogTitle` | Scroll in a child with `min-h-0`; add the title | The pane never scrolls; a dialog needs a name |
| `rounded-*`, `my-*` or `h-*` on a `GlassAccordionItem` | Leave them off | The motion owns them |
| `if (!webgl) …` or a `prefers-reduced-motion` branch around a component | Remove it | The component already falls back |
| `<GlassButtonGroupItem>Undo</GlassButtonGroupItem>` | `<GlassButtonGroupItem aria-label="Undo"><HugeiconsIcon icon={Undo02Icon} /></GlassButtonGroupItem>` | Toolbar actions are icons; an icon alone needs a name |
| `size="sm"` beside `size="lg"`, or `h-9` / `scale-90` on a glass control | One `size` for the row | A row has one height, `40px` or `48px` |
| `gap-1` between `GlassButton`s | `gap-2`, or one `GlassButtonGroup` | Under `6px` the buttons melt into one body |
| `<GlassBadge>draft · saved</GlassBadge>` | A plain element | The badge holds one word that fits its `64px` |
| `className="opacity-40"` on a button that cannot be used | `disabled` | A faded button that still answers a press reads as broken |
| `<GlassCard>` around a sidebar, an inspector or the page | A plain panel | Glass is for the controls |
| Clear glass over one flat colour | `material="tinted"` and a `bg-*` class | Clear glass needs something to bend |
| A panel shorter than its column; `1fr` beside a long list | `min-h-0` on the panel, `minmax(0, 1fr)` on the track | A panel that ends with its content leaves a hole under it |
| An empty `flex-1` spacer across the top bar | The screen's main control, or close the bar up | No empty strip |
| `GlassSelect` and a `md` button in one row | The button takes `lg` | A row with a select is a `48px` row |

## Reference

- `references/layout.md` — building a whole screen: the rules above with their recipes, a toolbar done well and done badly, and an editor shell.
- `references/components.md` — every component page: live example source, props table.
- Turkish docs: https://liquidglass.onemorethink.dev/tr/docs
