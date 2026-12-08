# The Effect UI kit

`@effect/ui-kit` is the headless component set for Effect UI. A kit component owns the
behaviour, ARIA, ids, keyboard handling, focus and form fields of a control. You draw the markup
with your own `h` builders and style it with the viewer's classes. It is installed beside
`@effect/ui` from the same pinned snapshot (see [index.md](index.md)), and the viewer
already depends on it.

**Before you draw a control by hand, use the kit's.** A hand-drawn control is a button with
`aria-expanded`, `aria-pressed` or `role="switch"`, a `role="dialog"` or `role="listbox"` element,
a `keydown` table for the arrow keys, a Command that moves focus by selector, or a `title`
attribute used as a tooltip. Each of these is a kit component. If the kit's version cannot do what
the task needs, say why in the pull request.

## What to use

| Building | Kit component |
| --- | --- |
| A panel a button shows and hides | `Collapsible`; several under headings, `Accordion` |
| An on/off setting | `Switch` |
| A button that stays pressed | `Toggle`; a row of them, one or several pressed, `ToggleGroup` |
| Tabs that each show a panel | `Tabs` (route links with `aria-current` stay links) |
| A modal or a non-modal panel | `Dialog`; one that asks before going on, `AlertDialog`; from an edge, `Drawer` |
| A popup anchored to a button | `Popover`; a list of actions, `Menu`; at the pointer, `ContextMenu`; a row of menus, `Menubar` |
| A hint on hover or focus | `Tooltip` under one `TooltipProvider` |
| A preview of where a link leads | `PreviewCard` |
| Pick one value from a list | `Select`; a few options in view, `RadioGroup` |
| An input that filters or completes from a list | `Combobox` (it picks values), `Autocomplete` (it completes text) |
| A text field with a label, a description and an error | `Field` around `Input`; several fields, `Fieldset`; the whole form, `Form` with `Validation` from `@effect/ui` |
| Checkboxes over one list of values | `Checkbox`, `CheckboxGroup` |
| A number, a date, a code | `NumberField`, `DateField`, `DatePicker`, `Calendar`, `RangeCalendar`, `OTPField` |
| A file picker or drop zone | `FileDrop` |
| A bar for a value in a range | `Meter` (a measurement), `Progress` (work under way) |
| Notifications that close after a while | `ToastProvider` and `Toast` |
| A long list or table body | `VirtualList` |
| A row of buttons and inputs with one tab stop | `Toolbar` |
| A list of navigation links with arrow keys | `NavigationMenu` |
| A divider | `Separator` (not a drag handle) |
| A scroll container with drawn scrollbars | `ScrollArea` |
| Arrow, `Home` and `End` keys over a list you draw | `ListNavigation` |
| A popup of your own placed against an anchor | `Positioning` |
| Jump to an item by typing its first letters | `Typeahead` |

The kit has no tree, no drag-to-resize splitter, no command palette and no inline confirmation.
For a command palette, compose `Dialog` with `Combobox` or `Autocomplete`.

## Reading a component

The installed package is the reference:

```sh
kit=apps/viewer/node_modules/@effect/ui-kit
cat $kit/README.md                                 # one line per component, 80 lines
rg -n '^/\*\*' -m1 $kit/dist/Select.d.ts             # the leading JSDoc: anatomy, parts, data attributes, keyboard
rg -n '^export declare const' $kit/dist/Select.d.ts  # Props, events, the component
```

`$kit/src/<Name>.ts` is the source, and the clone at
`.agent_sources/github.com/Effect-TS/ui/packages/ui-kit/test/` has a test for each component.
`$kit/AGENTS.md` is the general Effect UI guide, the same text as `@effect/ui`'s. Its
"Headless components", "Naming" and "Who owns the state" sections apply to the kit.

## Calling it

A kit export has one of two shapes. Read its declaration to see which.

- **A view function** (`Button`, `Input`, `Separator`, `Switch`, `Toggle`) keeps no state. It
  takes `h`, its props and a handler such as `Switch`'s `onToggle`, and returns what its `view` or
  builder returns. It has no `key`.
- **An instance** (every other component) is a headless child with its own Model and `update`.
  Call it with `h`, a `key` when the parent draws more than one, `props`, `onEmit` and a `view`
  closure that applies each part to a builder of yours:

```ts
VirtualList(h, {
  key: `revisions-${kind}`,
  props: { itemSize: REVISION_SIZE, keys, scrollContainer: "nearest" },
  view: (virtualList) => virtualList.list(h.ol.attr("data-revisions", kind)).children(...),
});
```

Name the closure's argument after the component, in camel case and in full (`virtualList`,
`tooltipProvider`). The value a person changes stays in the viewer's Model and goes in as a prop.
The kit emits what the person asked for, and the parent's message names the child:
`RequestedOpen` from a share dialog becomes `RequestedOpenShareDialog`. The kit takes no seed props.

Style through the data attributes and CSS variables each component's JSDoc lists (`data-pressed`,
`data-disabled`, `data-starting-style`, a panel's size, ...), in `apps/viewer/src/ui/*.css` with the
names of `spec.viewer.design-system`.

## Testing it

- An `HtmlScene` of the viewer draws a kit instance. It renders the instance's parts, so it can
  assert on markup, ARIA and windowing (`VirtualList` renders one row plus three of overscan before
  layout).
- A Scene does not run an instance's `update`, so a click on one of its parts fails there with "A
  scene doesn't run a child's update". Upstream keeps it that way: a parent with real children is
  a `Play` test (Effect-TS/ui#676). Click through a kit instance in `HtmlPlay`, as
  `apps/viewer/test/effect-ui/host.play.test.ts` runs the whole viewer. On the pinned commit
  `TestHost` does not run mounts, so a kit mount (focus, measuring, positioning) does nothing in a
  Play test.
- `Story.parts(Component, { model, props })` builds an instance's parts without a runtime, to check
  what a part sets for a given Model.
- A click on a view function (`Switch`, `Toggle`, `Button`) runs the viewer's own handler, so a
  Scene can click it.

## In this repository

`VirtualList` draws session turns (`apps/viewer/src/view/sessionView.ts`), task events
(`view/detailView.ts`) and revision history (`hosted/view/historyView.ts`). The rest are drawn by
hand. The audit of 2026-12-06 found these candidates:

| Where | Drawn by hand now | Kit | Blocked by |
| --- | --- | --- | --- |
| `effect-ui/controls.ts` `switchView` (top bar, links, notes) | `role="switch"` button with a Space key-up handler | `Switch` | Nothing: a view function |
| `view/prdPaneView.ts` `progressView`, `view/ledgerView.ts` | `role="meter"` div with `aria-value*` and a width style | `Meter` | Nothing: no clicks |
| `hosted/view/editorView.ts` Preview button | `aria-pressed` button | `Toggle` | Nothing: a view function |
| `effect-ui/controls.ts` `segmentedView` (spec pane, diff, ledger, editor, layout) | `role="group"` of `aria-pressed` buttons, no arrow keys | `ToggleGroup` | Scene tests click them |
| `effect-ui/controls.ts` `disclosureView` (spec cards, PRD folds, cost, ledger, switcher) | `aria-expanded` button and panel | `Collapsible` | Scene tests click them |
| `view/menuView.ts`, `menu.ts`, `subscription/menuKeys.ts` | Command palette: `role="dialog"`, `role="combobox"`, a key table, a hand focus trap | `Dialog` with `Combobox` or `Autocomplete` | `menu.scene.test.ts`; grouped, ranked results with pages |
| `hosted/view/sharingView.ts`, `hosted/sharingUpdate.ts` | Share panel with `role="dialog"`, `FocusSharing` by selector | `Dialog` | `sharing.scene.test.ts` |
| `hosted/view/switcherView.ts`, `hosted/model.ts` `Switcher` | Workspace list in a disclosure, Escape in `update` | `Popover` | `shell.scene.test.ts` |
| `hosted/view/agentsView.ts`, `hosted/settingsUpdate.ts` `toggled` | Checkbox lists toggled by hand, error held by the form | `CheckboxGroup`, `Field`, `Form` | `agents.scene.test.ts` |
| `title` hints on chips and icon buttons; the disabled Copy link | `title` attribute | `Tooltip` | The hint on a disabled button is out of reach of the keyboard today |

The `role="separator"` pane divider, the native `select` elements, the inline confirmations, the
persistent notices, the docs site's server-rendered pages and the terminal UI stay as they are.

## The pin

The snapshot is `9a74c82`. It has `Dismissal`, `Swipe`, `NavigationLinks`, `SortableList`,
`TimeField`, `Toaster` and `VirtualGrid`, which the table above does not cover yet, Play can answer
a child's mounts (`Play.mounted`, Effect-TS/ui#676), and `Scene.expectLazyReused` reports the
`h.lazy` calls a repeat render missed (Effect-TS/ui#420). Moving the `effect-ui` catalog in
`pnpm-workspace.yaml` moves the clone with it, as [index.md](index.md) describes.
