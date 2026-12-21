# agent-sandbox — design reference

> An operator console for a small fleet of ephemeral microVMs running Claude Code. One person, three
> scenes: a second screen beside Cursor, the only screen when away from the IDE, and a phone in
> daylight. The surface exists to answer two questions fast — *does anything need me?* and *what is
> this machine doing right now?* — and to act on the answer without leaving the page.
>
> Built on **shadcn/ui (neutral) + Radix primitives + prompt-kit chat components + Tailwind v4**, with
> **Inter** (UI), **Hedvig Letters Serif** (the one expressive moment: the greeting) and **Geist Mono**
> (machine data only). Components are vendored under `src/components/ui/` and edited in place.

## Principles that shape every screen

1. **`action needed` is the loudest thing on screen — and it is ink, not a hue.** Weight and motion
   carry it: a strong hairline on paper, a ping dot, and the one filled button
   (Answer / Approve). Never a tinted fill — a grey wash reads as *disabled*, the opposite of "your
   turn". The sidebar queue card, the state pill, the question and scheduled cards and the approval
   chips all follow this (`--attention` tokens). No halo: a wide near-white shadow reads as a glow
   on a dark page.
2. **Colour is for what the machine is doing.** working (live blue, breathing), done (green), failed
   (red), idle (grey), **sleeping** (violet — an idle-stopped microVM whose workspace survives; a reply
   wakes it), each with a drawn icon and a word so the meaning survives colour-blindness and sunlight.
   **Amber (`--warn`) is a fact, not a request:** a meter running high, a weak password, a PR with
   changes requested, a trial ending, an unsaved file. Used sparingly; never for "action needed".
   Everything else is ink on paper.
3. **Two voices, never confusable.** The agent is full-measure prose with a small label. You are the
   one bubble (a quiet muted fill, right-aligned). A **side question** — answered by a separate
   read-only helper inside the sandbox, never by the agent — is a dashed card that says so every time.
   (It was called "Co-pilot"; that implied steering, which it cannot do.)
4. **Show what is alive, never imply history.** No trends, KPI tiles or aggregates. The one
   "dashboard" element is the **capacity strip** — `MSB_MAX_BOXES` slots coloured by the machine in
   each — because it is the present shape of the fleet, not a chart over data that was never stored.
   Lifecycle facts ("42m left of the run cap", "stops in ~9m if quiet") come from real config and
   real timestamps; the idle figure is labelled as an estimate.
5. **The phone is the same product.** Single-pane on mobile (rail ↔ workspace), the same state pills,
   the same composer with the destination selector; vitals move to the Fleet view.

## Inspiration sources

Consult these before a UI polish pass — borrow taste and interaction patterns, never code. When the
brief is "more modern", "smoother" or "premium", start here rather than inventing from scratch.

**The expensive-UI references (2026-11-16).** Five libraries whose screens read as expensive; open
them before any design or polish work and compare the screen in hand against them. What they share
is written down as the **Surfaces** section below and lives in `index.css` as `.surface`, `.tile`
and `.pill`.

- [hyperiux vault](https://vault.hyperiux.com) — @_hyperiux_. Dark dot-grid grounds, source-first
  interaction effects; "if motion does not earn its place, it does not belong".
- [vanta ui](https://vantaui.com) — @vanta_ui. Recreations of shipped SaaS dashboards (Twenty, Wise,
  Dropbox, OpenAI): soft grey tonal cards on white, how a real product spaces and weights things.
- [bencho](https://bencho.dev) — @cabralorenzo. `#0a0a0a` ground, `#141414` borderless cards with
  lighter widgets set into them, pill segmented controls, headline numbers; every block live.
- [obsidian ui](https://obsidianui.dev) — @athrix_codes. Borderless dark tiles, pill buttons, motion
  on ordinary controls.
- [beste](https://ui.beste.co) — @withbeste. Grey tonal cards on white with white inner tiles, dashed
  chart grids, tabular numerals, big stats; every motion piece declares a reduced-motion fallback.
- [amicro mono charts](https://amicro.dev/mono-charts) — @amicro (added 2026-11-20, the user's
  pick for the activity cards). Thirty single-ink chart cards: one flat sheet, a bold figure with
  its unit in mono and a chip beside it on the top row, one chart in rounded geometry under it
  (thick rounded bars, pill pillars, a rounded donut, label-left stacked bars), mono axis labels,
  nothing coloured but the one dot that is a state. Screens: `node .shots/ref-mono.mjs` →
  `.shots/out/ref-mono-*.png`.

**Motion references (2026-11-17).** [d3motion resources](https://d3motion.pro/resources) — 52
animated components (counters, rings, bars, timelines, toggles, staggered lists, typewriters,
sheens) that look expensive because every one of them is *time-driven*: one easing curve, a
delay per element, a spring on every number, nothing cutting. They are frame-rendered demos for
video, one shared JS harness, not React components and under no licence that permits reuse, so
nothing from them is copied; what they teach is written into the primitives below (ring, ticker,
swap, collapse, stagger) and the Motion section. [Motion](https://github.com/motiondivision/motion)
is the library every primitive is built on: `layout`, `AnimatePresence`, springs, `pathLength`.

**Component libraries and kits (settings surfaces, sheets, segmented controls, list states)**

- [skiper ui](https://skiper-ui.com) — @Gur__vi. The bouncy accordion in the app is credited to it.
- [cult ui](https://cult-ui.com) — @nolansym.
- [amicro](https://amicro.vercel.app) — @SubhanHQ.
- [bundui](https://bundui.io) — @TobyBelhome.
- [string tune](https://string-tune.fiddle.digital) — @penev_tech.
- [Emil Kowalski — design engineering skill](https://www.ui-skills.com/skills/emilkowalski/emil-design-eng)
  — the motion rules we follow: 150–250 ms ease-out, few-but-meaningful animations, real touch
  targets, respect `prefers-reduced-motion`.
- [rareui.com/components](https://www.rareui.com/components) — component gallery.
- [libraries.dev](https://libraries.dev) — index of component libraries.
- [vanta ui](https://vantaui.com) — @vanta_ui. Recreations of shipped SaaS products (Twenty, Wise,
  Dropbox, OpenAI); the reference for *how a real dashboard spaces and weights things*.
- [paceui](https://paceui.com) — shadcn/Base UI kit with an Agent Console template, light/dark pairs
  for every block, and "Crafts" (small animated interactions).
- [beste](https://ui.beste.co) — shadcn blocks and "pieces"; tonal colour, hairlines, tabular numerals,
  every motion piece declares a reduced-motion fallback.
- [great-ui](https://great-ui.com), [easyui](https://easyui.site), [obsidian ui](https://obsidianui.dev)
  — @athrix_codes — free motion-first component sets (gooey/liquid/unfold effects; use for ideas, not
  for the console's chrome).
- [dev.cards](https://dev.cards) — complete interface sections with honest local behaviour; serif +
  sans + mono mixing, square-cornered construction marks, one accent on a cream ground. The closest
  cousin to this console's "ink on paper" rule.

**Tables (the shared `ui/table.tsx` + `ui/data-table.tsx` come from these)**

- [HextaUI — Table / Data table](https://hextaui.com/docs/data-table) — MIT, shadcn API. The source of
  our table primitive: CSS-variable density (`--table-cell-px/py`, `--table-head-h`), the `surface`
  frame (rounded-xl hairline ring, tinted head), color-mix hover, sticky head with a hairline once
  scrolled, `align="end"` → tabular numerals, `h-24` empty cell, skeleton rows.
- [EasyUI — Advanced data table](https://www.easyui.site/components/advanced-data-table) — MIT. Taken:
  the empty state (icon chip, title, one action), ChevronsUpDown at 30% when unsorted, and
  asc → desc → none cycling. Not taken: its own `surface-*` tokens, bulk-action bar.
- [Orbit agent workspace](https://orbit-agent-workspace.vercel.app/) — the taste bar for density: 38px
  rows, 30px uppercase 11px header in the faintest ink, hairlines at 6% white, whole row is the
  button, hover at 2.5% white, status as dot + word (not a filled pill), ids/times in 12px mono.
- [kargulstudio/sales-crm](https://github.com/kargulstudio/sales-crm) — MIT. Taken: 38/42px head/cell
  heights, meta lines with a 1px divider, `$`-style muted unit prefixes on numbers, the 120px
  centred empty row, active row = card tint.
- Column widths: once rows paint, every column that declares a `width` is fitted to its widest
  content (header included, 56–360px; one max-content measure pass before paint) and the flexible
  column keeps at least 240px, scrolling sideways below that. Drag a header's right edge to resize
  (←/→ on the focused grip nudges 16px); widths persist per table in `localStorage asb.cols.<key>`
  (`resizeKey`, default aria-label); double-click the grip to return the column to auto.
- Runs columns follow the automation: PR/issue automations read Pull request → Repository →
  Author → Status → Verdict/What happened → Findings/Result → Comment → Took → When; alerts read
  Alert → Severity → …; schedules lead with What happened.
- Motion (index.css `dt-*`): rows rise 5px in, 26ms stagger capped at 14 rows; a sort replays a 12ms
  stagger; a row that arrives on a later poll rises and flashes live-blue once; live dots ring outward
  (box-shadow ping); loading cells shimmer; the sort icon morphs (chevrons → arrow, rotates for desc).
  A clickable row shows a 2px ink accent bar on its left edge that grows from the centre (scaleY,
  220ms) on hover, keyboard focus or selection. A search edit fades the rows that stop matching
  (180ms) and re-staggers the survivors with the sort stagger; the "n of m" count springs
  (`NumberTicker`). Polls never replay entrances. Reduced motion (`[data-motion="reduced"]`) drops
  all movement.
- `DataTable` props beyond rows/columns: `bordered` (default **true**: the table's `surface` frame —
  a tonal ground with 4px padding around a `tile` that holds the rows, head row 2.5% ink over the
  tile, last row without a bottom hairline; skeleton rows sit in the same frame) — pass
  `bordered={false}` only where the table already lives inside another surface, never wrap a
  framed table in a Card/Panel. Column and group labels are sentence case `text-micro font-medium`
  in muted ink (no uppercase tracking). `search={{ placeholder, text }}` adds a toolbar above the
  card: search input (`/` focuses, Esc clears), live "n of m", and a "No rows match … · Clear search"
  row. `toolbar` puts extra controls (filter chips, buttons) at the right of that toolbar.
  `actions={(row) => …}` adds a right-aligned trailing cell that fades in on row hover/focus (always
  visible on touch); clicks inside it never open the row. Keyboard: ↑/↓ or `j`/`k` move between
  clickable rows, Enter (or Space) opens. A sorted column's header is bright ink.

**Motion and interaction detail**

- [hyperiux vault](https://vault.hyperiux.com) — @_hyperiux_. Source-first interaction effects;
  the stated rule — "if motion does not earn its place, it does not belong" — is ours too.
- [bencho](https://bencho.dev) — @cabralorenzo. Micro-interactions on ordinary controls; every
  block is live, not mocked — the standard for the visualizer cards (hover a step, pin a node).
- [kobra.systems](https://kobra.systems) — @haaarshsingh. Every state designed, light and dark;
  reference for input states and the sweep/landing timings (0.4 s sweep with ~45 ms stagger,
  spring `duration 0.3, bounce 0.2` for digits) — close to our `viz-row-new` 30 ms stagger.
- [micro](https://micro.vercel.app) — micro-motions catalogue (was 404 on 2026-10-05; re-check).

**Loaders and waiting states (what a visual fence shows while it streams — `VizSkeleton`, Working line)**

- [generativeloaders.com](https://generativeloaders.com) — `generative-loaders`: Decode, Typewriter,
  Skeleton, Cascade, Wipe, Line-by-line, Terminal, Dissolve… — text-shaped loaders for generative
  UI. Our rule stays: a value is never shown before it is complete, so of these only the
  shape-preserving ones (Skeleton, Cascade, Line by line) fit a visualizer; Decode/Typewriter
  belong to prose streaming only.
- [loading.daniasyrofi.com](https://loading.daniasyrofi.com) — @dani_asyrofi. Signal Relay, Orbit
  Status, Sweep Track, Step Trace, Retrieval Fanout, Lift Queue: small loaders that *name the kind
  of wait*. Honours reduced motion (preview goes still). Reference for the per-fence skeleton
  (`SKELETON_TITLE`) — a sequence diagram waits differently from a table.
- [metal.jakubantalik.com](https://metal.jakubantalik.com) — `metal-fx`, WebGL liquid-metal border.
  Pure eye-candy; NOT for the console chrome (one accent, ink on paper). Noted only as the bar for
  a "premium" upgrade CTA if one ever ships.

- [60fps.design](https://60fps.design) — UI animation and interaction details (the first stop for
  motion polish).
- [codedvisuals.com/visuals](https://codedvisuals.com/visuals) — coded visual effects.

**Layout, pages and galleries**

- [loadmo.re](https://loadmo.re) — bold mobile websites (the reference for the mobile app).
- [navbar.gallery](https://navbar.gallery) — navigation treatments.
- [supahero.io](https://supahero.io) — hero sections.
- [cta.gallery](https://cta.gallery) — calls to action.
- [recent.design](https://recent.design), [inspora.design](https://inspora.design) — recent visual
  design archives.
- [styles.refero.design](https://styles.refero.design) — DESIGN.md files written for AI agents.
- [posts.design](https://posts.design) — social post design.
- [cuedesign.space](https://cuedesign.space) — hand-curated Awwwards/Behance-tier component
  references with a prompt per component; the taste bar, not a source of code.
- [designbookmark.com](https://designbookmark.com) — directory of 2,500+ design tools and galleries;
  start here when a reference above goes stale.

## Surfaces

The grammar the expensive-UI references share, applied to every block the transcript draws and to
every page. Three tokens (`--viz-ground`, `--viz-tile`, `--viz-hairline`; 4.5% / card / 6% ink in
light, 5% / 10% / 7% in dark) and three classes in `index.css`:

- **`.surface`** — a tonal card: a few percent of ink mixed over the page, 16px radius, **no
  outline, no shadow**. Lists, panels, empty states, recipe and option cards, the transcript's
  block card (`.viz-card` is the same class). Hairlines inside it re-scope `--border` to the lighter
  hairline, so `divide-y` rows and `border-t` footers need nothing extra. Never nest a surface in a
  surface — the inner one disappears; use a tile.
- **`.tile`** — the lighter sheet set 4px into a surface (`.viz-tile`): the rows of a `Panel` or a
  framed `DataTable`, the selected option card, an icon chip, the empty-state glyph circle. A tile
  may carry `shadow-e1` when it has to read as lifted (the active segment, the glyph).
- **`.pill`** — a tonal control (`.viz-pill`): 5% ink at rest, 9% on hover, 12% pressed/open; the
  shape is `rounded-full`. Filter chips, level chips, badges, the header tools in a block; the
  segmented control and `AnimatedTabs` are a 5%-ink pill track with the tile as the sliding thumb.
  `.surface-hover` deepens a clickable surface to 7.5% on hover.
- **What keeps a line.** Inputs (hairline + ring), the attention cards (ink hairline, principle 1),
  the side-question dash, dashed drop zones that accept a file. A card never has both a line and a
  fill; an empty state is a surface, not a dashed box.
- **Labels** inside surfaces are sentence case; column heads and group heads are `text-micro
  font-medium` muted ink. Chips inside a card are washes (`bg-foreground/6`, `bg-ok/12`,
  `.viz-tone`), never outlined.
- **Both schemes** must be checked: in dark the tile is lighter than the surface, in light it is
  whiter; a chip that reads on one and vanishes on the other is wrong (`.shots/pages-tour.mjs
  [--dark]`, `.shots/qa-fix.mjs --scene=blocks [--dark]`).

## Layout

A framed console. The rail, the shell bar and the status bar share one tinted tone (`--sidebar`);
the content pane is a lighter sheet with a 14px top-left corner and a top and left hairline, like a
document on a desk. No floating cards inside the sheet, no gaps between panes. Phones keep the flush
pane.

- **Sidebar (17rem, collapsible to 3.5rem):** brand + live health line → **New task** (the primary
  fill) → search (⌘K) → *action-needed queue card (paper, ink hairline, only when non-empty)* → **Machines** list,
  triage-ordered (waiting → working → rest) → footer with **Fleet view**, freshness ("Updated 3s
  ago") and the theme toggle. No fabricated profile or avatar.
- **Workspace:** Hub, Thread, Booting placeholder, or Fleet.
- **Hub:** top-anchored (never vertically centred, so nothing jumps). Serif greeting → one honest
  fleet sentence built from live data → composer (repo/branch attach inside, starters below) →
  *Live now* → *Started from this browser*.
- **Thread header (one row, 56px):** state pill · task title · friendly name (mono) · vitals (mono,
  ≥lg only) · role tag · destroy (icon → armed "Confirm destroy" + cancel, 4s auto-disarm, Esc).
- **Fleet:** title + inline counts → *Waiting on you* (hairline cards) → aligned table (state / task /
  machine / actions), stacked rows on mobile.

## Tokens (`src/index.css`)

shadcn's semantic contract plus a functional layer. Every value is exposed via `@theme inline` so
each usage is a real utility (`text-live`, `bg-attention/18`) — never an arbitrary `text-[var(--x)]`.
The table shows the two base palettes, Light (`:root`) and Graphite (`.dark`). The other seven
themes override a subset of these in `:root[data-theme="…"]` blocks; see **Themes** below.

| Token | Light | Dark (Graphite) | Role |
|---|---|---|---|
| `--background` | `oklch(.992 .001 286)` | `oklch(.17 .005 286)` | page |
| `--card` | white | `oklch(.205 .005 286)` | sidebar, composer, panels |
| `--foreground` | zinc-950 | `oklch(.95 .002 286)` | text |
| `--muted-foreground` | `oklch(.5 .016 286)` | `oklch(.7 .012 286)` | secondary text (≥4.5:1) |
| `--primary` | ink | near-white | the one filled action |
| `--live` | `oklch(.52 .2 262)` | `oklch(.74 .15 262)` | working, links, caret, selection, focus ring |
| `--attention` / `-text` / `-ink` | ink / ink / paper | near-white / near-white / charcoal | action needed — hairline, the one filled button; never a tinted fill, never a halo |
| `--warn` / `-text` | amber / dark amber | amber / light amber | a fact that is off (meter high, weak password, changes requested, trial ending) |
| `--ok` | green | green | done, `$` prompt |
| `--destructive` | red | red | failed, destroy |
| `--trace` / `--trace-fg` | near-black / light | darker / light | terminal panels (dark in both themes) |

Radius base `0.5rem`; pills for state and small controls; `rounded-2xl` composer; 16px `.surface`
cards with 12px `.tile`s inside. Elevation is tonal: a surface is a few percent of ink over the page
and has no outline; a tile is the lighter sheet set into it (`shadow-e1` only when it must float,
as the active pill or the empty-state glyph). Borders are for inputs, the attention hairline and
the side-question dash — not for cards. See **Surfaces**.

### `cn()` and the type scale

`lib/utils.ts` extends tailwind-merge with the custom `text-*` sizes (`micro meta body lead prose h3
h2 h1 display`). Without it, tailwind-merge classifies those as *colours* and drops a real colour class
that precedes them — the bug that made the primary button ink-on-ink. Keep the list in sync with
`@theme`.

## Themes (`src/lib/theme.ts`)

Nine themes, three light and six dark, chosen from the theme panel (the palette icon in the sidebar
footer and in the collapsed rail, and a row in Account → Appearance). The registry is one ordered
table, `THEMES: { id, label, scheme, description, preview }[]`; the id lands on `<html data-theme>`
and the scheme toggles the `dark` class, which every `.dark` selector (syntax tokens, `.raised`,
code blocks, Mermaid) still keys off. Token overrides live in `index.css` as `:root[data-theme="…"]`
blocks after `.dark`, so a dark theme inherits Graphite's functional hues and shadows unless it
overrides them. `preview` repeats seven tones (page, rail, card, ink, muted ink, hairline, live)
that the panel's miniatures are drawn in, and the fixture asserts the rendered page background
equals `preview.background`, so the registry and the CSS cannot drift.

| Theme | Scheme | Intent | Page / rail / card |
|---|---|---|---|
| **Light** | light | White paper, zinc ink. The original light tokens; the default light. | `.992` / `.962` / white |
| **Linen** | light | Warm paper, warm ink (hue 60–85, chroma ≤ .02). The accent stays brand indigo so state colours do not drift. | `.975 .009 80` / `.945 .012 80` / `.99 .005 85` |
| **Mist** | light | Cool grey-blue paper (hue 240, chroma .012) and slate ink (hue 250). The accent turns steel blue (`.5 .16 250`) to sit in the same family; hairlines and shadows carry the slate. | `.962 .012 240` / `.925 .016 240` / `.985 .007 240` |
| **Black** | dark | Pitch black, the default dark. The page is `oklch(.1 0 0)` (#030303), so the rail cannot sit below it; it steps *up* to `.16` and the sheet reads as a dark well in a lighter frame. Cards `.15`, popovers `.19`, borders `white/.10`. The terminal tone steps up the same way (`.16`). | `.10` / `.16` / `.15` |
| **Graphite** | dark | Charcoal, the previous dark, every value kept. | `.175` / `.125` / `.215` |
| **Midnight** | dark | Navy-indigo on the `--live` hue (262, chroma .03). Cards lean six degrees violet, hairlines carry the hue (`oklch(.78 .1 262 / .16)`), shadows are navy rather than black. | `.17 .03 262` / `.125 .028 262` / `.215 .032 268` |
| **Nord** | dark | Polar grey-blue (hue 245, chroma .02), a step lighter than Graphite so it reads as slate, not charcoal. The accent is a desaturated frost cyan (`.8 .09 215`) instead of indigo; the ring follows it. | `.225 .02 245` / `.18 .018 245` / `.265 .022 245` |
| **Forest** | dark | Deep green neutrals (hue 155, chroma .025) with moss cards. The accent is mint (`.82 .13 172`), and `--ok` leans yellow-green (`.78 .16 135`) so working and done stay two colours. | `.185 .025 155` / `.14 .022 155` / `.23 .03 152` |
| **Dusk** | dark | Warm aubergine (hue 340, chroma .03) with a rose-gold accent (`.8 .1 20`). Hairlines and shadows carry the plum; the destructive red stays darker and more saturated than the accent. | `.185 .03 340` / `.14 .028 340` / `.23 .033 345` |

The panel (`components/ThemePicker.tsx`) is a 21rem popover of theme cards in two columns, grouped
under "Light" and "Dark". Each card is a miniature of the console drawn with real DOM in the
theme's own `preview` tones: a rail strip with two working rows, the sheet with its hairline frame,
a task bubble, two text lines, a live row and the composer bar with its live caret. The active card
has a 2px `--ring` and a check. The hover-preview rule: resting the pointer on a card for 150ms
applies that theme to the whole app through `applyTheme` (DOM only, nothing stored); leaving the
panel, pressing Escape or closing it puts `readTheme()` back; a click or Enter commits through
`setTheme` and closes. Arrow keys walk the grid (left/right by one, up/down by a row) and preview as
they go, so a keyboard user sees the same try-before-you-keep. The popover has only its standard
150ms origin-aware grow-in; the theme switch itself has no transition, which some people make many
times a day. The palette keeps one "Switch to light/dark theme" command that flips scheme and lands
on the theme the user last used in that scheme (`asb-theme-light` / `asb-theme-dark`), plus a
"Theme: <name>" command per theme. The landing page's sun/moon toggle goes through the same module.

Storage and migration: `asb-theme` holds the id. On first load without it, the legacy `asb-dark`
maps `true` → Black and `false` → Light; absent, the OS preference picks Black or Light. The inline
script in `index.html` mirrors this (an id regex and a dark-id regex, plus a placeholder shell tint
per theme) so the first paint is already the right theme.

## Type

- **Inter** 14px body / 13px meta / 11px micro. `.label` = 11px/500 sentence-case sans for section
  and role labels. No uppercase eyebrows.
- **Hedvig Letters Serif** 34px/400 for the Hub greeting only.
- **Geist Mono** via `.stamp` (11px, tabular) for ids, vitals, paths, commands, log output — data, not
  costume.
- Agent prose `.prose-agent`: 15.5px/1.7, 72ch measure, 1em paragraph rhythm, lists at 0.45em, inline
  code as a quiet tinted chip (no border, 0.86em) so dense technical paragraphs read as text, not as
  a wall of boxes. Real GFM tables, fenced code in `CodeBlock`.

## Chat surface

- `ChatContainerRoot/Content` (use-stick-to-bottom) owns anchoring; `ScrollButton` returns you.
- `SayItem` — prose; `StreamingMarkdown` reveals only the unseen tail of the live block.
- `ToolGroup` — consecutive tools fold into "N steps · Bash · Read" with per-tool running/failed
  state; `ShellItem` is a terminal panel (`$ cmd`, folded output with line count); `StepItem` is a
  compact row with the argument in a code chip.
- `YouItem` — muted bubble, labels "Task" / "You".
- `QuestionCard` — the agent's pause as a real decision control (Claude Code / Cursor shape): one-line
  question, optional collapsible context, selectable options with number keys and ↑/↓, "Something
  else…" free text, one explicit **Send answer**. The agent writes a structured question
  (`lib/question.ts` parses it; legacy `(A)/(B)`, `1)`, `[x]` shapes still work). The sentinel file
  and the mechanism never appear in the thread — `.agent.*` tool steps are filtered out.
- `QueuedItem` — a follow-up sent while the agent was mid-turn: dashed bubble, "Queued · delivers when
  this turn finishes", cancel. The controller holds it and resumes the run the moment it ends.
- `ObserverItem` — dashed card, "Side question · answered from the sandbox, not by the agent".
- `WorkingIndicator` — three live-blue dots; label "Starting up" until the first output, then "Working"
  in every quiet beat of a live run the trace does not voice itself: after a command returns, after a
  paragraph ends, while the model decides its next step. A running run must never show a finished last
  row and nothing else — the reader cannot tell "still thinking" from "stalled". A 400 ms grace keeps
  back-to-back calls from blinking it; a trail or tool group with a step in flight replaces it.
- **Composer (`SendBar`, toolbar in `composer/Toolbar.tsx`)** — one input, the agent is the primary destination and is *always*
  sendable: mid-turn messages queue ("Queue for agent", clock icon) instead of being refused. The
  secondary chip is **Side question**. `@` (or the @ button) opens `MentionMenu` — the workspace file
  list from `/files.json`, narrowed as you type, ↑/↓/Enter/Tab/Esc; mentions expand to
  `/workspace/<path>` references in the message. Dashed border in side-question mode.
  **Tags live in the sentence.** A skill (`/name`) or a file (`@path`) is plain text in the message
  and is drawn as a tinted pill where it stands (`lib/inline-tokens.ts`, `hooks/useInlineTags.ts`,
  `.tag-pill` in index.css): a layer under the textarea repeats the text with the same padding,
  font and wrap, transparent, and paints only the pill backgrounds. No chip row under the input.
  Any number of skills; the Skills menu ticks the ones already in the text. Backspace right after a
  tag a menu inserted removes the whole tag. The sent bubble shows the same tags as chips, and a
  file chip opens the file. The explorer's "Mention in chat" puts a file's tag into the message.
- **Produced files (`ProducedFiles`)** — one row per file: the explorer's icon, the name, its
  folder in mono, then Open (Files pane) and Download. The row itself toggles the preview: markdown
  rendered, a picture as a picture, anything else highlighted in its own language. No edge fades on
  code, tables or file views anywhere: content is cut by its container, not by a gradient.

## Output visualizers

Agent markdown upgrades itself (`docs/output-visualizers.md` is the contract): GFM tables become
sortable data tables (numeric alignment, magnitude bars, copy-CSV), task lists become progress
checklist cards, `json` fences a collapsible explorer, ASCII trees a real tree with file marks —
and the opt-in fences `chart` / `stats` / `flow` / `tree` (taught to the agent via
`AGENT_SYS_PROMPT`) render SVG charts, KPI tiles, and pipelines. All of it in
`components/viz/`, wired at the single `ui/markdown.tsx` chokepoint so every surface and the
streaming reveal get it. Series colors are the CVD-validated `--viz-1…8`; every card carries a raw
toggle; anything malformed falls back to a plain code block — a visualizer never loses content.

**Diagram libraries.** Graphs (```graph / ```dag / mermaid flowcharts) render on `@xyflow/react`
with a `@dagrejs/dagre` layout (`viz/GraphCanvas.tsx`); sequence diagrams and every other mermaid
kind render with `mermaid` (`viz/MermaidBlock.tsx`). Both are `import()`ed on demand — never in the
main chunk — and themed from tokens (`.asb-flow` `--xy-*` overrides in `index.css`; mermaid
`themeVariables` resolved from computed CSS vars, re-rendered when `.dark` flips). Charts stay
hand-drawn SVG. Every `VizFrame` card has a maximize button: fullscreen dialog with zoom/pan.

## Sending

The composer echoes a message the instant Enter is pressed (withdrawn only if delivery fails); the
controller kicks the run detached instead of waiting for the agent's next boundary. Every new turn
enters with the same short rise; the state pill crossfades on change.

## Launch: one screen from Send to first output

Pressing Send replaces the Hub with the thread layout in one 140ms fade (the Hub exits with no
beat, nothing slides or morphs): header with the task title and a `Starting` pill, the Task bubble
in its final spot, the launch bubble below, an inert composer frame at the bottom. That screen
holds through delegate pending, box booting, the URL moving to `/dashboard/box/<name>` and an
empty first snapshot; only the launch bubble is ever replaced, by real output.

- **The launch bubble** (`thread/LaunchSteps.tsx`) is the agent's side of the conversation before
  it has said anything: a label row (breathing live dot, the machine's name once known, swapped in
  with `Swap`) over a tonal `.surface` card (no line, no shadow, `rounded-tl-md` so it reads as the
  reply's bubble) listing the launch's stages as they happen — *Sending the task · Checking the task ·
  Resolving repository access · Picking a host (or Waking the X host) · Cloning owner/name ·
  Claiming a warm sandbox / Booting a fresh sandbox · Installing dependencies · Starting the agent ·
  Agent started · Waiting for the first words*. Every row is a stage the controller reported the
  moment it began (`src/launch-progress.ts`, streamed on `/launch.sse` under an id the tab minted;
  `hooks/useLaunch.ts`). Never a timer pretending to be progress.
- Its motion is the shared vocabulary, all time-driven. The bubble springs in once (`card-spring`;
  a launch id remembers it has entered, so the BootingThread → Thread remount never replays it).
  A row rises in (8px, 2px blur, 280 ms ease-out-quint) and the others hold their place
  (`layout="position"`); one `bg-live/8` wash with a `layoutId` glides to the current row on a
  spring. **The mark is the power ring** (the waking card's `wake-orbit` / `wake-halo`): while a
  stage runs a live comet arc orbits a breathing halo inside a 12%-ink ground ring; when it ends
  the ring closes from twelve o'clock (`pathLength`, 450 ms) and a check draws inside it (300 ms,
  after the ring); on failure the ring turns to the alarm colour around a cross. A row that was
  already done when the bubble mounted does not redraw. **One ink rail** (`foreground/35` over a
  10% ground) is measured from the rows' real positions after every commit and springs down to the
  ring that is still open, never through a ring. The current label shimmers in ink (`shimmer-text`,
  72% → 100% foreground, no colour); its state change is a `Swap`, never a cut. A stage's subject —
  the repo, the host, the box — is a mono wash chip (`bg-foreground/6`) after the verb, so the
  label reads "Cloning `acme/orders-api`". The seconds on the current row lift in one by one
  (`Swap`, popLayout) and only from the second second; a done row's duration fades in after the
  check; the overrun note and the failure reason unfold with `Collapse`. Done rows settle to muted
  ink at the same weight, so no word reflows. Under reduced motion only the fades remain (static
  arc, instant rail, plain ink label). Past 45 s (90 s for a cold boot, 150 s for a host wake) a
  quiet "taking longer than usual" line; a failed launch shows the reason in the alarm colour.
- Once the transcript takes over, one receipt line unfolds under the task (`LaunchReceipt`,
  `Collapse` + a drawn check + `rule-draw` hairline, the seconds a `NumberTicker` counting up in
  full ink): "Started in 12s on a warm sandbox". Only the tab that pressed Send has the feed, so a reopened thread
  shows no receipt and a refresh mid-boot shows the bubble with what the tab knows (the machine).
- `BootingThread` is a static copy of `Thread`'s shell (same header geometry, `ChatContainer`
  column, `data-turn="task"` bubble, launch bubble). Change one, change the other. `ThreadSkeleton`
  remains the placeholder for a thread opened without a launch feed.
- Neither animates on mount; the Task bubble is `noEnter` in both. Pane key stays `"launch"` for the
  launched box (App), so the URL change and the BootingThread → Thread hand-off are not pane swaps.
- Thread keeps the bubble while the snapshot's log is empty and the run has not ended
  (`emptyLaunch`), and App backfills the task as typed when the fleet lists the box without one.
- Delegate failure: back to the Hub, text restored, error shown.
- Check: `node .shots/launch-frames.mjs [ok|fail] [reduce]` samples every 100ms and asserts the
  bubble rect never changes and no frame lacks bubble + skeleton/content.

## Motion (`motion/react` + CSS)

One idea — liveness — expressed consistently: `breathe` on working dots, the streaming caret, the
working dots, the `sheen` on an occupied capacity slot. Structure moves with purpose only: machine
rows `layout`-animate to their new triage position when a state flips; the action-needed card grows in
and out; panes cross-fade in 160ms; the Hub's three blocks stagger in once. Loading is a `shimmer`
skeleton shaped like the real thread. Everything collapses under `prefers-reduced-motion`
(`MotionConfig reducedMotion="user"` + the global CSS rule; dialogs and sheets keep a 120ms fade).

**Nothing cuts.** Every state change goes through one of the shared primitives, never a bare
conditional render:

| Change | Primitive |
|---|---|
| skeleton → content, label A → B, tab panel, view switch | `ui/swap` `Swap` (`mode="popLayout"` for anything that ticks) |
| a section/notice/sub-form appearing | `ui/collapse` `Collapse` (height auto + fade) |
| rows entering / leaving / re-sorting | `AnimatePresence initial={false}` + `motion.li|tr layout="position"` with an opacity(+height) exit |
| two icons sharing a slot (Sun↔Moon, Bell, Copy↔Check, spinner↔icon) | `ui/icon-swap` `IconSwap` (scale .6 + 2px blur crossfade, `rotate` for toggles) |
| a count that changes | `ui/number-ticker` `NumberTicker from={value}` (tabular, springs) |
| a filter radiogroup | `ui/filter-chip` `FilterChip group="…"` — the ink fill slides via `layoutId` |
| a busy button | `<Button loading>` — the leading icon crossfades to the spinner, width never shifts |
| a popover | scale .97 + 4px from its trigger side (`menuMotion(still, side)`) |
| a Radix Sheet with conditional content | keep the last draft mounted while closing — `{editing && <SheetContent/>}` kills the exit |

The interaction grammar (150ms colour/border/shadow/transform ease, 0.985 press, 0.97 on filled
buttons) lives in `@layer base` so a component's own `transition-*`/`duration-*` utilities still
win; it transitions `translate`/`scale`/`rotate` too, so Tailwind hover lifts ease rather than snap.
Elements that own their own press add `.no-press`; links styled as buttons add `.press`.

## Instant switching

`useWatchStream` keeps the last snapshot of every box this tab has seen and reopens the SSE with
`?from=<offset>`; hovering a row prefetches. Server-side, `WatchHub` shares one tail loop per box
and answers from cache. The first paint of a thread is the cached log or a skeleton — never blank.

## Routes (react-router v7, browser history)

`/` public landing (also `/dashboard/welcome`) · `/dashboard` hub · `/dashboard/box/:name` thread ·
`/dashboard/fleet` · `/dashboard/accounts`. `lib/route.ts` owns the mapping; `useGo` carries `?token=`
across every navigation; legacy `#/box/x` links redirect once. Fleet and Accounts pages and the landing
are code-split; the last fleet snapshot is cached in `sessionStorage` so the shell paints instantly.

## Machines vs capacity

The Machines list shows RUNS only. An unclaimed warm box is capacity, not a run: it appears in the
capacity strip, the "1 warm machine ready" line and the Fleet view — never as a list row. This also
makes a warm claim read as one clean transition (booting placeholder → claimed row).

## Reasoning and plans

Thinking blocks fold to "Thought for Ns" (live: "Thinking…"); `PlanBoard` renders the agent's
TodoWrite plan as a live checklist (done ✓ / in progress / todo, n/m, per-step durations), shown once
in its latest state — as a dock beside the thread on wide screens, inline otherwise. Both come from
sentinel blocks the in-box formatter writes (`⟦think⟧`, `⟦plan⟧`).

## Integrations

`/dashboard/integrations` (`/accounts` redirects): a settings page shaped like one. Each section is a
titled block with a one-line purpose and an (i) tooltip for the why; what is connected shows as compact
rows (avatar/glyph · name · facts · switch/actions); one primary **Add** button per section opens a
dialog (`ui/dialog.tsx`) whose field-level hints sit under the fields. No explanatory paragraphs.
- **GitHub accounts** — the login-keyed token store on the VPS, masked. Add by "Sign in with GitHub"
  (OAuth device flow, when `GITHUB_OAUTH_CLIENT_ID` is set) or by pasting a PAT (probed, then stored).
  Mark a default for task-only runs; remove with an armed confirm. Tokens never reach the browser.
- **MCP servers** — the tools the agent can call inside every sandbox. Add via a form (stdio / http /
  sse, command or url, env, headers) or paste the `mcpServers` JSON any agentic IDE exports. Stored on
  the VPS (`~/.agent-sandbox/mcp.json`, 600); before each run/turn the enabled servers are written into
  the box and passed to `claude --mcp-config`, with their tools allowed. Enable/disable per server;
  secret values come back masked.

## Access (interim)

`TokenGate` fronts `/dashboard/*`: paste the controller token once; it is verified, kept in
`localStorage`, and sent as a bearer header on every call. Nothing carries the token in a URL any
more — the stream is fetch-based SSE, downloads are fetch + blob. A 401 anywhere signs out. One token
is one operator. Old `?token=` links are consumed once and stripped.

## Pin (was "keep")

A pin in the thread header holds a sandbox: it still sleeps when quiet, but nothing destroys it on
its own — only Destroy does, after an armed "Pinned · destroy anyway?". On screen the word is
**pinned** everywhere a person reads it (the header pin with its tooltip, Pin / Unpin in the ⋯ menu
and the palette, "is pinned" / "unpinned" toasts, "Pinned" in the machine list, the Fleet
**Lifetime** column, the Destroy dialog, the refusal an agent reads when it tries to remove one).
The code keeps its names: the `kept` field, `/keep.json`, the host's `keep/<box>` markers. Off by
default; per sandbox. Renamed 2026-12-02: "kept" collided with kept memory notes, the kept thread
copy, "Keep this change" and "keep branch", and the icon was already a pin.

## File marks and the icon set

Two marks, one table. `lib/iconTheme.tsx` is the console's own icon set for the explorer, the editor
tabs, the quick-open lists and the `@` menu: every file is the same 16px folded-corner sheet with
its family's mark on it, and the whole icon takes the family's hue, one of eight picked in oklch at
one lightness and one chroma per scheme (L .62 C .13 light, L .72 C .12 dark) so no file shouts:
blue TypeScript, amber JavaScript, green data, violet style, orange markup, teal Python, red
compiled, pink media. Prose, shell, config, lock, license, gitignore and Dockerfile draw in the muted
ink; a test file carries a check badge. Folders are a two-tone glyph in the muted ink whose tab turns
live when a change sits inside, and a repo root wears a branch mark. `lib/fileIcon.tsx`'s `FileMark`
stays the 16px neutral square with the extension in mono for the composer chips and the changes
dock, where a row of coloured icons would pull the eye off the transcript; `variant="icon"` draws
the icon set for lists scanned like an explorer. Both read the kind from the same table and expose
it as `data-file-kind`, so a file resolves to one family wherever it appears.

## Resilience

`ErrorBoundary` wraps the console: a render error shows the message with Try again / Reload instead
of a blank page. `api.parse` treats a non-JSON 200 (index.html during a deploy) as an error, and the
fleet response is shape-checked, so a transient bad response cannot crash a `useMemo`.

### A lost thread

A box that is not in the fleet used to bounce the reader to the Hub. Now App asks `/rescue.json`
first; if a copy of the thread is kept (`src/rescue.ts`), the URL stays and `LostThread` renders in
the thread's place: the same shell as `BootingThread` (header geometry, task bubble where it always
is), a grey "Machine gone" pill (not red: nothing is on fire, the thread is recoverable), one tonal
`.surface` card that says what is kept (turn, age, size) and what is not (installed dependencies),
and ONE primary action, *Bring it back*. The restore reuses the launch vocabulary: the same
progress pill as a waking box (three live dots, the stage in a mono chip, elapsed seconds), a drawn
check when the fleet lists the box again, and App swaps the pane for the live Thread. History rows
whose box is gone but whose copy is kept show the same action. Fixture:
`node .shots/thread-fixture.mjs lost .shots/thread-lost [--dark] [--interact=bringback]`.

When `/rescue.json` says `uncertain` (the box's host is asleep or unreachable, so "not listed" is
not "gone"), the same page speaks more carefully: the pill reads "Machine out of sight", the card
leads with "its host is asleep or not answering, so the machine may still be there", and the one
action is *Check and bring it back*. The progress chip walks a different set of stages (asking its
host, waking the host, looking for the machine) and the finish is "Found · it was still there" with
a toast saying nothing was restored. Never promise a wipe-and-rebuild when the machine may be whole.

## Composer context

Picking a file from the `@` menu turns it into a removable **chip** above the text (Cursor's context
pills), not an `@path` token in the prose; the message carries the files as explicit `/workspace`
references.

## Repositories

Runs get repositories three ways: the Hub composer's **Attach repos** picker (multi-select from the
connected accounts' repos, per-repo branch), **auto-attach** when the task names a known repo
("elseco deal service" → `atom-insurance/elseco-deal-service`, exact name match only), and the thread's
**Connected** strip with **Add repo**, which clones into the running sandbox at `/workspace/<name>` with
the account that can access it and tells the agent at its next turn. `@` mentions search those repos.

## Changes and the file pane

`ChangesPanel` folds what the agent changed — "N files changed · +adds −dels", each file with a
language monogram (`lib/fileIcon.tsx`), path and its own counts; new/deleted/renamed marked. Clicking
a file opens `FilePane`, a VS Code-style side panel (46% on desktop, full-screen overlay on phones)
with **Diff** (two-gutter unified diff from `git diff HEAD`, hunk headers, tinted rows; new files as
all-added) and **File** (shiki-highlighted content, markdown rendered) tabs, plus download. Data:
`/changes.json` (git numstat + untracked + loose files), `/diff.json`, `/artifact`.

## Result cards

A Bash step whose output is a test run (vitest/jest, node:test, pytest, go test) renders as a
`TestResultsCard` — passed/failed/skipped chips, duration, per-file cases with timing, raw output one
click away; groups containing one open by default. PRs the run opened surface in the
`PullRequestFloat` (state glyph, `#142 Title`, `repo · head → base · +/- · files`; metadata via
`/pr.json` through a connected account). Answering a question hides the card at once and shows "Answer sent — resuming".

## Keyboard

`n` new task · `⌘K` search · `j`/`k` next/previous machine · `/` focus the composer · `g f` fleet · `g a` integrations ·
`Esc` cancels an armed destroy. The URL hash (`#/box/<name>`, `#/fleet`) is the route, so reload and
share work.

## Data honesty

`/fleet.json` (boxes + lifecycle + capacity, 3s poll with visibility pause, `/monitor.json`
fallback for older controllers), `/watch.sse` (live log, cached + resumable; poll fallback),
`/ask.json`, `/resume.json`, `/teardown.json`, `/delegate.json`, `/artifact`. Nothing on this page
is invented: no analytics, no cost, no history beyond this browser's own session storage.

## Round: transcript navigation, changes dock, integrations table (2026-08-27)

- **Conversation minimap** (`thread/ThreadMinimap.tsx`): a rail of ticks, one per turn you sent
  (task, follow-ups, answered questions), positioned proportionally in the scroller. Hover = preview
  card (your message + how the agent began its reply); click = smooth jump. Active tick tracks scroll.
- **Answered questions stay in the transcript**: `agentSh` stamps `⟦ask⟧…⟦/ask⟧` right before the
  `⟦you⟧` answer, so the parser can fold them into one `AnsweredQuestionItem` — the question, every
  option, the one you chose highlighted (or your free-text answer).
- **Changes dock** (`thread/ChangesDock.tsx`): the changed-files summary lives above the composer, not
  in the conversation — a collapsed bar (monogram stack · N files · +/−) that expands upward into the
  list; click a file to open the pane. Per-write tool rows stay in the thread.
- **Integrations** is a settings surface: one search field (`/` focuses it) filtering both tables,
  sticky sub-nav with counts, filter chips for servers (All/On/Off/stdio/Remote), brand tiles from
  `simple-icons` (`lib/brandIcon.tsx`, transport glyph fallback), inline edit/rename dialog.
- **Sleep TTL is visible**: `/fleet.json` exposes `asleepSec` + `lifecycle.sleepTtlSec`; sleeping
  rows say "gone in 20m" / "destroyed in 20m", kept rows say "kept"; Fleet has "Destroy N sleeping".
- **No stale shells**: `index.html` is `no-store`, hashed assets immutable; router `errorElement`
  renders the same recovery screen as the ErrorBoundary.

## Round: quiet work lines, link chips, PR column (2026-08-27)

- **Tool groups** are a disclosure line, not a pill: `› Worked · 4 steps · 2 files · 1 command`
  (live: `Working · 2/4 steps` with a breathing dot). Open → numbered timeline. Prose stays prose.
- **Links** in agent prose render as chips (`ui/link-chip.tsx`): icon for what they point at —
  PR (`queue-service#142`), issue, commit, file, repo, or `host/first-segment…` — plus an arrow.
  Author-given link text is kept.
- **Pull request** lives in its own right-hand column (`thread/PullRequestPanel.tsx`) on xl+
  screens: tinted state header (#, repo, link out), title, Branch / Changes / Author rows. Narrower
  screens keep the in-flow card. The transcript itself only carries the link chip.
- **No horizontal scroll**: inline `code` in prose wraps (`overflow-wrap: anywhere`) — a 3000px
  path in a backtick span was widening the whole thread — shell commands wrap, and the chat
  scroller clips x-overflow as a backstop.

## Round: one column, floating PR (2026-08-27)

- **One column.** Conversation, changes dock and composer are one flex column sharing `max-w-3xl`
  and the same inner gutter, with the file pane as a sibling — nothing beside the thread can shift
  the composer away from the text again. The scroll-to-latest button is our own (`stick.isAtBottom`),
  centred over the column, never stuck at the top.
- **Pull request is a floating chip** (`thread/PullRequestFloat.tsx`), top-right of the thread:
  `#142 · ready to merge`. Click → card modelled on the reference: verdict header (Ready to merge /
  Checks failing / Changes requested / Merge conflicts / Merged / Draft) with `#n · N checks`, a
  globe link and a **Merge** button (two-click; runs `gh pr merge --merge` inside the sandbox via
  `/pr/merge.json`), then Review (decision + reviewers with avatars), Committed (files, +/−, branch,
  author) and Checks. `/pr.json` now carries mergeable, reviews and check-run rollups.
- Header: no `0s` countdown (reads "soon"); the role pill hides when a box is kept.
- Composer hint is one clause: `Enter to send · @ to mention a file`.

## Round: wake on open, workspace explorer (2026-08-27)

- **Opening a sleeping thread wakes it** (`POST /wake.json` → `msb start`, hub cache dropped). The
  old "this machine is asleep, type to wake it" card is a **WakingCard**: pixel-grid wave, elapsed
  seconds, three stages (boot → restore → reconnect) that tick off; it says "Awake" and leaves once
  the box reports running. The composer says "Type ahead — sends once the sandbox is awake".
- **Workspace pane** (`thread/WorkspacePane.tsx`, header folder-tree button or any file in the
  changes dock): VS Code-shaped — collapsible tree (repos as roots with a branch glyph, folders with
  change counts, files with marks and +/−, "Go to file" filter), tab strip of open files, and per
  file **Diff / File / Edit**. Edit is `CodeEditor` (the JSON editor generalised: gutter, shiki,
  caret line); ⌘S / Save writes back via `PUT /file.json` (base64, path-confined, 2 MB cap) and
  refreshes the change list. `GET /tree.json` is the @-mention index without the 40-match limit.
- Inspiration taken from beautifului.dev: pixel-grid loading state with elapsed time, task-row
  status language, tabbed file/diff panel.

## Round: the workspace as an editor (2026-08-27)

- **Icon theme** (`lib/vscodeIcons.tsx`): brand glyphs from simple-icons in their conventional
  colours for ~70 languages/tools, name-aware specials (package.json → npm, tsconfig, Dockerfile,
  .env, README, LICENSE, CHANGELOG, lockfiles, CI workflows, *.test.*), and folders coloured by
  role (src blue, test green, docs purple, public yellow, components pink, config orange…). `FileMark`
  now delegates to it, so chips, the dock and mentions all upgraded at once.
- **WorkspacePane** is laid out like VS Code: activity bar (Explorer · Go to file · Source Control
  with a change badge · close), sidebar view, editor group with tabs + breadcrumbs + Diff/File/Edit,
  status bar (branch with ↑↓, changes, files, language, mode). Tree rows have indent guides, repo
  roots show their branch, folders show the count of changes inside, changed files carry VS Code's
  M/A/D/U/R letters.
- **Source Control** (`POST /git.json`, `src/git-ops.ts`): branch strip with ahead/behind and a
  Push button, commit message (⌘Enter) + "Commit N files" (git add -A && commit as the box's
  identity), changes list with +/− and status letters (click → diff), last commit and push output.
- Reference patterns from beautifului.dev applied here: task-row status letters, tabbed code/diff
  panel, sidebar nav with a gliding active indicator.

## Round: images to the agent, quieter chrome (2026-08-27)

- **Image attachments** in the composer: paste, drop, or pick (image button). Thumbnails with remove
  sit above the text; on send each image is uploaded into the sandbox (`/workspace/.attachments/…`
  via `PUT /file.json` with `encoding: base64`) and the message ends with "Attached image (open with
  the Read tool): - /workspace/.attachments/…" so Claude Code views it with its Read tool. The You
  bubble shows the pictures (fetched through `/artifact`) instead of the paths. Attachments are
  excluded from the change list.
- **Chrome audit fixes**: header vitals fold into one `up · cpu · mem` group (role pill dropped — the
  state pill says it); the empty "No repository attached" strip is gone (an Attach-repo icon in the
  header instead); Thought rows share the Worked line's shape; a shell panel's output preview sits
  inside the panel as a footer row instead of floating below it; the changes dock drops its duplicate
  icon; the composer hint is one line; the workspace pane is resizable (drag its edge) and no longer
  repeats the file/changes count twice.

## Round: design audit + image viewer (2026-08-27)

Audit against live screenshots. Fixed:
- Raw dumps (diffs, `cat -n` listings, here-docs) the formatter attributed to the agent were rendered
  as markdown bullets → detected by shape (`looksLikeDump`) and shown as a folded "Raw output · N lines".
- "Session started" re-logged on every follow-up turn → only the first is shown.
- "stops in ~0s if it stays quiet" / "0s if quiet" → "going to sleep any moment" / "soon".
- PR chip floated over conversation text → it lives in the header with the other status chips; the
  card drops down from it.
- Hub "Live now" listed the warm pool box as a run ("idle · No task yet") while the sidebar hid it →
  excluded; the footer line already says a warm machine is ready.
- Fleet header was a three-line paragraph → one line of facts.
- **Lightbox** (`ui/lightbox.tsx`): click any image — a composer thumbnail or a picture in the
  conversation — for an in-page viewer: fit/actual toggle, − % + zoom, scroll-to-zoom around the
  cursor, drag to pan, double-click to toggle, download, Esc/backdrop to close.

## Typography system (audit, 2026-08-27)

One scale, used everywhere — `micro 11 · meta 13 · body 14 · lead 15 · prose 15 · code 12.5 · h3 16 ·
h2 20 · h1 28` (all registered with tailwind-merge). Rules the audit enforced:
- **Conversation reads at one size.** Agent prose and the operator's bubbles are both 15px; the
  composer stays UI-size (14).
- **Mono is for data, never sentences.** Ids, paths, durations, counts, commands → `.stamp`/mono.
  Words ("going to sleep any moment", "if quiet", "kept · wakes on reply") → sans `text-micro`.
- **One code size** (`text-code`, 12.5px) for shell panels, raw output, diffs, the editor and
  fenced blocks — they were 11 / 12.5 / 13.5 before.
- **One chip anatomy in the header**: h-6, `text-micro` semibold, rounded-full (state · kept · PR).
- **Titles are sans** in the app (`text-h1` semibold, −0.02em). Serif is the landing page's voice only.
- **Section headings**: page `h1` → section `text-h3` semibold → sub-section `text-body` semibold.
- Primitives (tooltip, badge, card, avatar, textarea) use the tokens, not Tailwind's `text-xs/sm/base`.

## Round: titles, autosave, quieter waking (2026-08-28)

- **Run titles**: the in-box side-chat helper names each run from its first message (3–6 words),
  stored on the VPS (`~/.agent-sandbox/titles/<box>`), carried by `/fleet.json` as `title`, used
  by the sidebar, Fleet, header, palette and notifications. Generated in the background after a
  delegate; a thread with a task and no title asks once via `POST /title.json`. Sleeping boxes are
  never woken for a name.
- **Workspace editing is direct**: a file opens in the editor; typing autosaves ~0.9s after the last
  keystroke (and when you leave the tab); ⌘S saves now. "Diff ⇄ File" toggle only for changed files.
  No Save button, no separate Edit mode — the status bar and a small "saving…/unsaved/saved" mark
  carry the state.
- **Waking line**: no card, no tint. A 4×4 monochrome pixel wave, "Waking the sandbox · 4s", and one
  crossfading status line (boot → restore → reconnect), in the transcript's own voice.

## Round: workspace like T3 Code, full view (2026-08-28)

- **Arrangement**: tab strip across the top with the window controls at its right (full view ·
  files panel · close); editor group on the left with breadcrumbs; the **files panel on the right**
  with a "Search files" field above the tree and a Files ⇄ Changes toggle (the change count as a
  badge). No activity bar. Typing in the search replaces the tree with ranked results; picking one
  opens it and clears the search.
- **Full view**: the ⤢ control collapses the conversation column so the workspace takes the whole
  width beside the sidebar; ⤡ brings the conversation back. Closing the pane resets it.

## Round: a real editor (2026-08-28)

- **CodeMirror 6** replaces the textarea-with-overlay editor (`components/CodeEditor.tsx`): one
  scroller (no more double scrollbars), native selection and undo, ⌘F search panel, bracket matching,
  fold gutter, indent-aware Enter, Tab indents. Themed from the console's tokens (Geist Mono at
  `--text-code`, muted gutters, live-blue selection) with GitHub-hued syntax colours matching the
  shiki blocks in the transcript. Languages: TS/JS/TSX, JSON, Markdown, Python, CSS, HTML, YAML, shell.
- **Diffs are a merge view** (`@codemirror/merge`): `/diff.json` now returns the HEAD text, so a
  changed file renders as a unified merge of HEAD vs working copy with changed-text highlights and
  collapsed unchanged regions. The line-based DiffView remains the fallback for untracked files.
- **Breadcrumb**: folders in muted, the file in foreground with its icon; folders truncate first and
  the middle collapses to "…" beyond four levels; the file name always survives.
- Editor code ships as its own chunk (`editor-*.js`, ~226 KB gzip), loaded only when the pane opens.

## Round: first paint and small frictions (2026-08-28)

- **The blank second**: the main bundle was 5.6 MB because `import * as si from "simple-icons"`
  shipped the entire icon library. Named imports cut it to ~580 KB. The workspace pane (CodeMirror,
  merge view) is lazy — loaded the first time it opens, never preloaded on the thread.
- **A shell before the bundle**: `index.html` carries an inline theme script (dark class before
  first paint, no light flash) and a static app-shell skeleton (sidebar, header, column placeholders)
  that the app replaces on mount. The first frame is the layout, never white.
- Workspace opens straight into the most useful file (first change → README → first root file);
  the scroll-to-latest button sits bottom-right of the column instead of over the text.

## Round: motion pass (2026-08-28)

- Interaction grammar in CSS: every control eases colour/border/shadow in 150 ms with a soft press
  (`scale(0.985)`); `.no-press` opts out where a transform would fight another one.
- Workspace pane glides open/closed (width animates 0 ↔ 58% ↔ 100%) instead of snapping; the active
  editor tab's background slides between tabs (`layoutId`).
- Tool rows enter with the same motion as prose; the send button dims when empty and lifts on hover.
- Minimap: 40 px hit area, a faint rail appears when the pointer is near, hidden below 1120 px.
- Sidebar rows: state and role words share a baseline. Breadcrumb folders appear only when the
  header is wide enough to show them whole (container queries), never as chopped fragments.

## Round: Refactoring UI systems pass (2026-08-28)

Applied the book's "design from a scale" rules mechanically across the console:
- **Elevation scale** `shadow-e1…e5` (raised control · dropdown · popover · floating panel · modal),
  alpha in `--shade-*` so dark mode deepens it. Replaced 38 hand-typed shadows.
- **Fixed opacity scale** 5 · 10 · 20 · 40 · 60 · 80 — 162 ad-hoc alphas (`/12`, `/15`, `/18`, `/25`,
  `/30`, `/35`, `/45`, `/70`, `/85`, `/90`, `/95`) snapped to it.
- **Three text colours** — `foreground`, `muted-foreground`, and a new `faint` (tertiary, still
  ≥4.5:1) — replacing pseudo-tiers like `text-muted-foreground/60` and `text-foreground/85`.
- **Three radii** — `md` for controls and chips, `xl` for containers, `full` for pills. `lg`, `2xl`
  and `3xl` are gone (60 replacements).
- **Fewer boxes**: link chips, the changes dock and the answered-question card lean on tint and
  elevation instead of a 1px outline (the book's "busy, boxed-in" fix).

## Refactoring UI, deeper pass (2026-08-28)

Hierarchy and depth rather than tokens this time. Each item is a rule from the book, applied once.

- **One deliberate accent.** The active thread in the sidebar and the active nav item carry a 2px live-blue edge (`before:` bar), not just a grey fill. Everything else stays grey, so the edge is the only coloured thing in the rail.
- **One primary per page.** Integrations: MCP "Add" is the primary; "Add account" is now outline. Fleet: "Destroy N sleeping" is a ghost/tertiary control until armed, then destructive — the big red button belongs to the confirmation step, not the page.
- **Labels are a last resort.** The "● Agent" label only appears where the speaker changes (after you, after a question, at the start) or while the agent is live. Consecutive agent blocks read as one voice.
- **Tertiary actions look like links.** Hub starter prompts lost their pill borders; five equal outlined chips read as five secondary actions competing with the composer.
- **Empty states are designed.** Hub with nothing running shows a small circled icon, a headline and one line of guidance instead of an absent section.
- **Depth from light.** `.raised` = lit top edge (`inset 0 1px 0 white/6%`, dark only) + `--shadow-e1`. Used on the composer and the changes dock — the two surfaces that sit above the thread.

## Features round (2026-08-28, with Refactoring UI)

New things a user can do, each placed where the need arises rather than added to the chrome.

- **Run summary.** A finished thread ends with one line that reads like a sentence — "Completed · 6 steps · 3 files · 2 commands" — followed by two tertiary actions: **Copy transcript** (Markdown, tool work folded into `<details>`) and **New task from this** (hands the task to the Hub; opens the repo picker if the run had repositories). Labels folded into values; no spec sheet.
- **Command palette actions.** ⌘K now also runs Fleet view, Integrations, theme switch and the shortcuts list, under a quiet "Actions" label below machine matches. Typing filters both.
- **Keyboard shortcuts overlay.** `?` anywhere. Three groups (Go, Thread, Anywhere); keys as small `kbd` chips on the right so the eye scans descriptions.
- **Grouped sidebar.** Machines carry faint group labels (Action needed · Working · Done · Sleeping · Warm) only when the list spans more than one group — more space around a group than within it.
- **Drafts survive.** Unsent Hub and follow-up text lives in sessionStorage per machine; a reload or a detour to another thread does not lose it.
- **Last activity.** Hub "Live now" rows show "active 2m ago" / "2m ago" in the tertiary colour before the machine name.
- **Header vitals demoted** to the tertiary text colour — uptime/cpu/memory were competing with the title.

## Thread masthead redesign (2026-08-28)

Was: a 56 px header (two state pills, title, machine, PR chip, orange "soon", cpu/mem telemetry, three icon buttons with Destroy beside Keep) plus a 36 px "Connected · repo · Add repo" bar — 92 px of chrome, the title third in reading order, "kept" shown twice.

Now: one block, two lines (~64 px), one border.

- **Line 1 — identity + controls.** The title is the only bold element (16 px semibold; click to rename, saved via `/rename.json`). Two controls: **Files** and a **⋯ menu** with Keep/Release (state shown as a hint), Rename, Attach a repository, Copy link, Copy transcript, Export transcript (a `.md` download, hint ".md · for another agent"), Export every event (a `.json` download of the parsed trace with full tool results; lib/transcript.ts `toJson`, file name `<title-slug>-<date>.<ext>`), New task from this, and — separated — *Destroy machine…* which opens a confirm dialog where the red button is the primary action.
- **Line 2 — context as a sentence** in the secondary colour: `✓ done · teal-otter · [queue-service @main] + · #142 ready to merge`, and on the right the lifecycle in words (`sleeps in 12m`, `destroyed in 20m`, `41m left of cap`) instead of an orange "soon". While running, a live-blue tail says what the agent is doing (`Edit retry.ts`, `Bash`, `writing`, `thinking`).
- **Kept** is shown once: a small pin glyph before the machine name, plus the menu hint.
- **Telemetry** (uptime · cpu · memory · role) moved into the machine name's tooltip; Fleet view keeps it first-class.
- The repo bar is gone; repos are chips in the context line with a quiet `+`.
- **Run again** (was "New task from this"): the brief *and* the repositories carry over — the Hub resolves each checkout name to `owner/name` across your accounts and pre-attaches it; anything ambiguous opens the picker instead. Menu hint says what it does: *new machine, same brief*.
- **When.** The context line's tail now answers it: `finished 14m ago`, `asked 3m ago`, `asleep 2h` — before the lifecycle phrase.

## Round: a calm composer (2026-09-30)

Was: the Hub action row carried eight controls (Attach repos · agent · model · budget · harness ·
attempts · verify · image · voice) and wrapped onto a second line at 1280px; the thread composer had a
two-way destination switch plus a model chip. Every option advertised itself whether or not it mattered.

Now, following the design-eng rules we borrow from (one primary, progressive disclosure, defaults are
invisible):

- **One text area, one Settings control** (`thread/RunSettings.tsx`). The action row is `Repos ·
  Settings … image · voice · send` on the Hub and `Side question · @ · image · voice · Settings … send`
  on a thread. Nothing wraps at 390px.
- **Settings is a popover** above/below the trigger on a desk (`side`), a **bottom sheet** on a phone
  (`ui/sheet.tsx` gained `side="bottom"`). Inside: rows and sections, no cards. **Harness first** — the
  one pick that sets everything else — with built-ins ahead of yours and unreviewed imports disabled;
  then **Model** as a row that unfolds a radio list (search appears past six); then **More** for Agent,
  Attempts (1/2/3) and Verify. "More" opens itself when something inside it is already set, and a
  **Reset to defaults** link appears only when something is.
- **Only non-defaults show**, as removable chips above the text (`RunOptionChips`): harness, model,
  agent, "2 attempts", "Verify · npm test". Click a chip to open the panel, × to reset that option. A
  quiet composer means defaults.
- **Budget is gone from the composer** (the controller side is removed separately).
- **Side question** is a single toggle (pressed = side helper), not a two-chip radio: the dashed border
  and the caption already say which lane is live, and the send button's clock says "queued".
- Keyboard: ⌘. opens Settings; ↑/↓/Home/End move through harness and model rows, Enter/Space picks,
  Esc closes and returns focus to the trigger. Reduced motion drops the scale/slide and keeps the fade.
- Amber check: Haiku's tier dot was amber — now grey. Fleet's "soon" time-left was amber — now the
  foreground colour, and it says what happens ("sleeps any moment", "destroyed any moment").

Audit fixes from the same pass (screenshots in `.shots/out/`): the thread header's repo chip clipped
mid-glyph ("orders-api @") behind a hidden horizontal scroller — chips now shrink and ellipsise the
branch; the MCP step header duplicated the folded footer's summary and overlapped the step's duration
column on phones — header shows the check only below `sm`; History showed a shimmering totals strip
forever next to a "Could not load" error — hidden on error; composer and question-card captions
truncated mid-sentence at 390px — shorter copy, two lines on a phone.

## Round: the composer, round two (2026-09-30)

What was wrong with the calm-composer round: it was calm by hiding things. Harness, model, agent,
attempts and verify all sat behind one "Settings" popover, so the model you were about to run was
invisible until you opened it, every change cost three or four clicks (Settings → Model row →
unfold → pick), and the panel nested collapsibles inside a popover. Worse, the Hub had no skill
picking at all: the `/` menu was wired only into the thread's `SendBar`.

Now, with Claude.ai, ChatGPT, Cursor, v0 and T3 Chat as the target shape:

- **One big rounded surface, text first; context inside the box.** Chips for the skill, repositories
  (with their branch input), harness, agent, "2 attempts" and "Verify · …" sit under the text and
  above the toolbar (Claude.ai / Cursor context pills). Image thumbnails stay above the text
  (ChatGPT). The model is never a chip: the Model button always names it.
- **A quiet bottom toolbar, shared** (`components/composer/Toolbar.tsx`, used by Hub and SendBar):
  `+` (repository or image on the Hub; image only in a thread, where it acts directly) · `/ Skills` ·
  `@` (thread only) · Side question (thread only) · **Harness ▾** (reads its name once picked) ·
  **Model ▾** with a short label ("Sonnet 4.5", tier dot) · `⋯` for agent, attempts and verify ·
  voice and a filled round send on the right. Every option is one click to open, one to pick.
- **Icon + label on a desk, icon only below `sm`**; the left cluster shrinks and the row never wraps
  (checked at 390px and 1280px, both themes — `.shots/composer-shots.mjs`). Buttons are 32px pills
  with a 0.97 press scale (dropped under reduced motion); a small **live-blue** dot marks a menu with
  something set inside. Amber stays reserved for action-needed.
- **Menus are popovers on a desk, bottom sheets on a phone** (the v0 / T3 Chat mobile pattern); rows,
  not cards; focus lands inside, ↑/↓/Home/End move, Enter/Space picks, Esc closes and returns focus.
  The Hub's menus grow downward (the composer is near the top), the thread's upward.
- **⌘. opens the Model menu** (it used to open Settings).
- **Skills on the Hub.** Typing `/` or pressing Skills lists enabled skills; a pick becomes the
  `SkillChip`, and the task is sent exactly as a thread follow-up is — the skill as the leading
  `/name` token of the text (`/${name} ${task}`), which the agent is instructed to invoke. A
  hand-typed `/name ` converts to the chip too. With no enabled skills, both the `/` menu and the
  Skills button show an empty state linking to the Skills page.
- `RunSettings.tsx` is now only primitives (harness/model lists, verify row, chips); the popover and
  its "More" collapsible are deleted.

Borrowed, and from where: the composer shape and in-box context chips from Claude.ai, ChatGPT and
Cursor; the short model name in a toolbar dropdown from T3 Chat and v0; `+` as the single attach entry
from ChatGPT; the motion rules (150–200 ms ease-out, origin-aware popovers that scale from the
trigger, 0.97 press, reduced motion keeps the fade) from Emil Kowalski's design-engineering notes as
already recorded above. The inspiration sites themselves could not be fetched this round (the fetch
tool errored or was rate-limited / forbidden on skiper-ui, cult-ui, rareui, 60fps and ui-skills), so
no new detail was taken from them beyond what this file already records.
## Round: motion pass 2 (2026-09-30)

- **New task to box.** On send, the Hub records the composer textarea's rect (`recordLaunchOrigin`, `lib/launchMorph.ts`); the booting thread's Task bubble FLIPs from that rect to its own (spring, transform + opacity, one-shot, dropped if older than 2 s). `layoutId` cannot bridge the pane swap because `AnimatePresence mode="wait"` unmounts the Hub first. The BootingThread pill, title and working steps stagger in 50 ms apart.
- **Pane switches** (`App.tsx`): 200 ms in / 160 ms out, 6px rise. On phones the direction follows depth (hub, page, box): going deeper enters from the right, going back from the left.
- **Sidebar rows** (`MachineList.tsx`): rows rise and scale in from 0.98; the state word crossfades with a 3px lift when the state changes. The waiting-queue banner springs in.
- **Thread**: turns rise in (`Rise`), tool groups animate their height when folding (`ToolGroup`), and the outcome card (`.card-spring`) and question card enter on a small spring.
- **Lists**: Fleet table rows stagger on first paint (30 ms apart, capped at 12). History rows stagger by page, and the totals (runs, verified %, tokens, cost) tick.
- **Overlays**: menus scale from the Radix trigger origin on a slight-overshoot curve (200 ms in, 120 ms out). Sheets slide in over 240 ms on a drawer curve.
- **Press**: primary/default buttons press to 0.97; everything else keeps the global 0.985.
- **Reduced motion**: `<MotionConfig reducedMotion="user">` in `main.tsx` turns off transform and layout animations app-wide, and the components that animate check `useReducedMotion` and fall back to opacity-only or instant changes.

## Run-end pill, not cards (2026-09-30)

- A finished run ends with ONE pill (`thread/RunPill.tsx`, `[data-run-pill="done|failed"]`), replacing the outcome card and the digest card in the thread: rounded-full, `text-micro`, muted, single line, left-aligned with agent prose. Example: `● Done · PR #142 · 3 files +40 −12 · tests 48/48 ✓ · 2m 14s · 121k tokens ▸`.
- Dot: green done, red failed. Amber never appears here (it means action-needed).
- Collapsed by default. Click/Enter opens, via `Collapse` (height + fade; plain fade under reduced motion), a borderless key-value list (`[data-run-pill-details]`): summary, started by, driver, model, PR links, diff, tests, verify, exit code, failed commands, questions, sandbox blocks, duration, tokens, cost, followed by, follow-ups.
- Only recorded facts. Unknown or empty rows are dropped: no "—", no "$ —", no "no questions asked", no "exit 0" when tests or verify already speak. A digest headline that just says "done" is dropped so the state is said once.
- The pill also absorbs `RunSummary`: its steps/commands go in a "work" row, its exit-code note in "note", and Copy transcript / Run again are the last row of the details (`[data-run-pill-actions]`). Nothing else renders at run end.
- History keeps `OutcomeCard`/`DigestCard`; the data (`/history/outcome.json`, `/digest.json`) is unchanged.

## Round: two-row chrome (2026-10-22)

Was: four rows above the conversation. A 44px top bar (sidebar toggle, breadcrumb trail, search,
working/need-you pill), a 36px tab strip, then a two-line masthead (state pill, title, Stop, Files,
Inspector, Side chat, Chat/Trace, ⋯ on line one; machine name, vitals, every repo chip, PR, Started,
elapsed, agent, lifecycle, size on line two). 160px at 1440x900, measured from the viewport top to the
masthead's bottom edge. The second masthead line repeated what the sidebar, the status bar and the
trace already say, every run, whether or not anyone was asking.

Now: two rows, 88px at 1440x900 (shell bar 40 + masthead 48; 92px on a 390 phone, where the phone
bar is 44).

- **One shell bar** (`ShellTabs.tsx` → `ShellBar`, `TopBar.tsx` folded in). h-10, `bg-sidebar`, md+.
  `[sidebar toggle] [Home] [open tabs, scroll sideways] … [⌘K search, w-56] [working · need-you]`. Tab
  routes (box, PR, automation runs) no longer draw a breadcrumb trail because the active tab is the
  breadcrumb. A route that is neither a tab nor the hub (History, Admin, a repo) renders its crumbs as
  one non-closable **page tab** after Home: parents muted and clickable, the last crumb in the
  foreground colour, chevrons between, the same `layoutId` underline. `crumbs` in `App.tsx` stays the
  single data source; the bar only decides whether to show it (`pageTab = !homeActive && !activeKey`).
  Alt+W / Alt+[ / Alt+], middle-click close, live and attention dots, `gone` dimming and the
  NumberTicker are unchanged.
- **One masthead line** (`thread/ThreadHeader.tsx`). h-12, px-5 on a desk:
  `[← phones] [state pill] [title, takes the slack, floor 12rem at lg] [PR · clock at xl, first repo
  +N from 2xl] [Details] [Stop · Files · Inspector · Side chat · Chat/Trace · ⋯]`. The title is the
  identity, so it is the only thing that shrinks. The cluster never shrinks; a chip that ellipsises to
  "ord" is worse than no chip, so each piece has a breakpoint where it fits whole. The arithmetic at
  1280 (1008px inside the padding): pill 121 + title floor 192 + controls 383 + gaps 32 leaves 280,
  enough for PR + clock but not the repo chip as well. At 1536 the branch chip joins. Below xl the
  cluster is gone and Details is the only place for meta.
- **"Working · Writing"**: the live activity moved into the state pill's label at xl+ (`Swap`,
  `max-w-[28ch] truncate`, full text in the pill's tooltip; `thread/live-activity.ts` reads the tail
  of the trace). Below xl the pill says "Working". The agent's current step was the one thing on the
  old second line worth keeping in view, and it belongs to the state, not to the metadata.
- **Details** is an `Info` icon button (tooltip "Details — machine, repositories, timing", Tab
  reachable, Esc closes). A popover on a desk (`ui/popover.tsx`, new, same elevation and motion as
  `ui/dropdown-menu.tsx`: `shadow-e3`, zoom-in-95 over 150ms), a bottom Sheet on a phone where the
  trigger lives in the ⋯ menu's first row. Inside, top to bottom: machine friendly name with the kept
  pin, the mono short id (click copies, IconSwap Copy→Check), the vitals line (up · cpu · memory ·
  disk · role), then a `dl` of Repos (every chip, "Attach another" opens the same RepoPicker as the ⋯
  menu), PR, Started HH:MM with the live elapsed, Agent with harness or playbook, Lifecycle (last
  action or finished, and the deadline), Size (memory and disk tiers, read-only, "resize from ⋯").
- **Inspector and Side chat are icon-only** at every width (tooltips and aria-labels carry the names).
  Stop, Files and Chat/Trace keep their labels from sm; Files folds into ⋯ below md. A deadline under
  five minutes stays inline next to the controls in the attention colour, because that one is urgent.
- Motion: nothing cuts. The pill's activity swaps through `Swap`, the id chip's icon through
  `IconSwap`, the popover zooms from its trigger, the title still crossfades into the rename input.

Rule: chrome shows identity and state; everything else waits in Details. A second line is not a place
to park facts.

## Round: tables you can shape (2026-10-22)

Scope: chat visualizer tables (viz/DataTable) and the page-level table (ui/data-table) now share one width model in `web/src/lib/column-widths.ts`.

### One width model
- `useColumnWidths(storeKey, ready, signature)` owns three layers per column: **floor** (header label + icon, measured once on first paint, never crossed), **fit** (widest cell, clamped 56..360, measured in one synchronous max-content relayout before paint) and **manual** (px the user set). `width(id)` = manual ?? fit, never under floor. `shaped` is true once any manual width exists.
- `columnGrip(id, label, cols)` returns the props for the grip span: `role=separator`, `aria-orientation=vertical`, `aria-label="Resize <label>"`, `aria-valuenow`/`aria-valuemin`, `tabIndex=0`, drag, ←/→ nudge 16px, double-click reset. Styling stays in `.dt-resize` (index.css): hairline on header-row hover, accent line while dragged or focused, `col-resize` cursor document-wide during a drag.
- Persistence: `localStorage["asb.cols.<key>"]`. Page tables use their own id. Viz tables use `viz:<shapeKey>` where `shapeKey` is an FNV-1a hash of the frame title plus the header texts, so the same table shape in a later turn keeps its widths and a different table does not inherit them.

### Two layout modes, no fighting
- **Unshaped** (default): `table-layout: auto`, `width: 100%`, cells `nowrap`. The browser fits to content; wide tables scroll inside the frame. Nothing is stored.
- **Shaped** (after the first drag or nudge): the hook snapshots every column's rendered width first, then the table switches to `table-layout: fixed` with px `<col>`s and a trailing flex `<col>` that absorbs the slack. Text cells wrap (`overflow-wrap: anywhere`). `min-width` = sum of column widths, so narrowing the frame scrolls instead of crushing columns. Double-click on every grip returns the table to unshaped.

### Overflow is a feeling, not a scrollbar
- First column is sticky (`bg-card`, hairline right edge plus a soft 12px shadow) only once the user has scrolled right (`data-scrolled-start` on the wrapper). A 24px fade on the right edge appears only while more content exists that way (`data-scrolled-end`). Both come from observing `scrollLeft` and `scrollWidth`, so a table that fits shows neither.
- Row tint is a CSS variable (`--row-bg`) shared by the row and its sticky cell, so hover, focus and pinned tints stay continuous across the sticky edge. Tints are opaque `color-mix` results so the sticky cell never shows rows sliding under it.

### Header and cells
- Header labels: `text-micro`, `tracking-[0.05em]`, uppercase, muted. Sort affordance (chevrons) at 60% only on hover; the sorted header goes `foreground` with a single arrow that rotates for direction. Numeric headers are right-aligned with the icon on the left so the label stays flush with the numbers.
- Cells: 12px horizontal, 8px vertical. No zebra. Hover `muted/50`, pinned `muted/40`, focus `muted/60`. Numeric cells are `tabular-nums`, right-aligned, and keep the magnitude bar under the value. Status cells keep their tone.
- Footer appears at more than 8 rows: filter input plus `"N rows"` and `"· M shown"` only while a filter narrows the set. `aria-live=polite` on the count.
- Keyboard: header sort buttons are real buttons; grips are focusable separators with ←/→ nudge; rows pin with Enter/Space as before.

### Left out on purpose
- The grip is a constant 8px hit area straddling the edge, not 4px widening to 8px on hover. `.dt-resize::after` in index.css already assumes 8px and that file is not owned by this round.
- Other viz blocks (ChartExtras heatmap matrix, AutoBlocks/ListBlocks/SmallBlocks key-value `<dl>` grids) are not row tables and were not converted.

## Round: find like VS Code, window shortcuts (2026-10-22)

**Find is a widget, not a panel.** The editor's find lives in a floating card at the top-right of the code, 320px wide (384px with the replace row), `rounded-md`, hairline border, `shadow-e2`, `bg-popover`, 120ms fade and 6px drop. It never pushes the code down. The search input takes focus on open and is seeded from a short single-line selection. The count reads "n of N" in tabular figures, "No results" in destructive, "Invalid" for a bad regex, "999+" past the cap. Match case, whole word and regex are `aria-pressed` toggles inside the input's frame, lit with `bg-live/15 text-live`. Replace is a chevron-expanded second row and only exists when the file is editable. Keys: Enter next, Shift+Enter previous, Escape closes and returns focus to the code, Enter in Replace replaces one, ⌘Enter replaces all. The last query follows the user from file to file.

**Highlighting rides the package's own panel.** @codemirror/search only paints matches while its panel is open, so the host keeps a hidden panel (`createPanel` returns a `hidden` div, `.cm-panels { display: none }`) open for exactly as long as the widget is mounted. The widget pushes its query with `setSearchQuery` and lets `findNext`, `findPrevious`, `replaceNext`, `replaceAll` do the moving. Typing jumps to the nearest match at or after the caret (wrapping) so the count reads "1 of N" and the editor scrolls there.

**Workspace chords are window chords.** While the files pane is mounted, every `SHORTCUTS` entry fires from a window-level capture listener, so ⌘P, ⌘F, ⌘S, ⌘B and the rest work from the composer and the side chat input, not just inside the code. The listener skips when `e.defaultPrevented` and when any Radix dialog, menu, popover or the command palette (a native `<dialog>`) is open (`OVERLAY_OPEN`). ⌘K stays the palette's. Quick open (role="dialog", no `data-state`) does not block the chords so ⌘P inside it is harmless. The ShortcutsDialog lists the whole table under "Workspace · while the files pane is open" and `SHORTCUTS` is the single source for that list, the empty editor's welcome list and every menu hint.

**Shortcut table.** ⌘P Go to file, ⌘G Go to line (quick open with ":"), ⌘F Find in file (no file open: Search in files), ⌘⇧F Search in files, ⌘S Save file, ⌘W Close tab, ⌘B Toggle the files panel, ⌘\ Split the editor, ⌥Z Toggle word wrap, ⌘1 / ⌘2 focus a group. Editor-local only: ⌘D add next occurrence, ⌘⇧L select all occurrences, Esc close find.

**Editor status strip.** 22px, `text-micro`, muted, hairline top border. Left: "Ln X, Col Y" live, "(N selected)" when a selection exists, "Diff" in diff mode. Right: save state (Saving…, Unsaved in attention, Saved, Autosave on; `aria-live`), language, Wrap toggle (`aria-pressed`), and an italic bordered "Preview" badge that pins the tab on click. The save stamp moved here from the breadcrumb bar and footer.

**Tabs are flush.** No gap or padding on the strip. The active tab is `bg-card` with a 2px top line in ink (`bg-foreground`, `/30` when the group is unfocused); the backdrop glides between tabs with the shared spring. Preview tabs are italic. A dirty tab shows a 8px dot that swaps to × under the pointer; clean inactive tabs reveal × on hover only.

**Breadcrumb bar 26px.** `ChevronRight size-3` between segments, clickable segments `hover:bg-muted`, `Segmented size="xs"` for Diff / File on the right, download as a size-5 icon button.

**Explorer header.** A 26px row: `.label` "Explorer" in sentence case (DESIGN.md: no uppercase eyebrows) plus the repo name as a `stamp` when there is one repo. New file, New folder, Collapse all, Refresh are size-6 icon buttons revealed on hover or focus-within. Tree rows are 22px; the glide highlight and indent guides stay. The tabs-row Refresh hides in the Explorer view since the header owns it.

**Empty editor.** A `<dl>` of the chords that get someone into a file, rendered with `<Kbd>`: ⌘P open, ⌘⇧F search, ⌘F find, ⌘B sidebar, ⌘\ split.

## Round: select, then ask (2026-10-22)

Select any text in the conversation and a small pill floats above it: **Ask in side chat**, **Quote in reply**, **Copy**. The selection is the question; the pill only decides where it goes.

**The pill.** `SelectionToolbar` reads the document selection on `selectionchange` (settled 80ms, never while the mouse button is still down) and shows only when the selection is non-collapsed, at least two trimmed characters, and both ends sit inside the conversation scroller. Position is fixed, centred on the first line's client rect, 8px above it, flipped below when the line sits within 48px of the top, and clamped 8px inside the viewport once its real width is measured. Scroll (captured) and resize recompute on the next frame; a selection scrolled out of the conversation's own box hides the pill. Pointer devices at md and up only; phones keep the native selection UI. `bg-popover`, `border`, `shadow-e3`, `rounded-lg`, h-8 with h-7 buttons, `text-micro` labels, 14px lucide icons, 120ms fade with a 4px rise (0px under reduced motion). The pill cancels pointerdown so a click never collapses the selection it acts on; Escape hides it; Copy swaps to a check plus "Copied" for 1.2s and keeps the selection.

**Ask in side chat.** The store gains `quote: string | null` (persisted, re-validated on load, capped at 1500 characters with an ellipsis). A `quote` event attaches the text and opens the side chat; `unquote` detaches it; `asked` clears both draft and quote. The composer shows the quote as a chip above the textarea (Quote icon, 60-character single-line preview, × to detach, 120ms collapse that keeps its last text so it never flashes empty). The placeholder becomes "Explain this." and an empty draft sends exactly that, so one click and Enter is a full question. On the wire the question stays one string: every quote line prefixed `> `, a blank line, then the typed text. The turn also keeps `quote` so the bubble renders it as a blockquote (`border-l-2 border-border`, muted, three-line clamp, click to expand) above the typed text instead of raw `>` lines. A quote attaches while an answer is pending; it rides the next question. Retry re-sends the failed question verbatim with its own quote.

**Quote in reply.** Writes the selection into the composer's text as a short tag, `❝The limiter now keeps six…❞` (the first ~32 characters cut at a word), at the end of what is written, and draws it as a pill in the line the way skills and files are (`tag-pill-quote`, lib/inline-tokens.ts `quoteTokens`); the full passage is kept beside the draft, keyed by the tag. Backspace right after the tag removes all of it, like a picked skill. A click inside the tag scrolls the conversation (only the conversation scroller, never its ancestors) to the passage, looking in its own `data-turn` row first and matching its first line with whitespace collapsed, and highlights it for ~2s through the CSS Custom Highlight API (`::highlight(quote-jump)`), or flashes the block where that API is missing. On send each tag becomes its whole passage as `> ` lines, a paragraph of its own where the tag sat (the `asQuote` helper shared with Discuss and the side chat), so the agent sees ordinary markdown quotes; a tag whose passage is gone (a recalled or reloaded draft) quotes its label. lib/quote-jump.ts. **The sent bubble keeps the pill.** `YouItem` folds every `> ` paragraph of a delivered message back into the same `❝…❞` pill (lib/you-message.ts `splitQuotes`), on its own line above the words, in the echo and in the durable log line alike; a click jumps to the passage through `QuoteJumpContext`. The pill never turns back into raw `>` lines in the thread.

**Deliberately not done.** No command palette entry and no ShortcutsDialog line: the pill is discovered by selecting, and keyboard users reach its buttons with Tab (DOM order places it right after the scroller). No pill on touch or below md.

## Round: the conversation column (2026-10-22)

The column where the run is read: the transcript, the plan, code in answers, the changed-files strip, the jump button, the map in the gutter. The brief was "premium", which here meant removing what did not earn its pixels before adding anything.

### What was subtracted

- **The minimap below three turns.** A one-reply thread drew two stray bars at x≈285–305 that read as a rendering defect. Two turns is the task and one reply; the thread is its own map. The rail now returns nothing under three turns. When it does render it is one shape: 2px bars, 16px wide, 12px apart, muted; the active turn's bar is `--live` (a question's is `--attention`). The old mix of heights and widths is gone.
- **Two shadows.** The plan dock and code blocks both carried `shadow-e1/e2` while sitting in the same plane as the prose. Shadows are for elevation; neither is above anything. Both are flat now, bordered only.
- **The code header band.** "ts · Copy" was a filled strip with a hairline under it. It is now the language and the copy button on the block's own surface, no band, no rule. The language is `.stamp`-quiet.
- **A second card above the composer.** "3 files changed · Review all" used to be its own `bg-card rounded-xl border shadow-e2` block floating 12px above the composer, so the bottom of the column stacked two cards with two shadows and two radii that did not agree. The dock now lives inside the composer's surface as its first row (SendBar's `top` slot): edge to edge, `rounded-t-[15px]` against the 16px outer corner (concentric: outer radius minus the 1px border), one hairline below it as the only structural border. One surface, one shadow.
- **The jump button that appeared too soon.** The scroll-to-bottom control showed as soon as the view left the end. It now shows when the reader is more than one viewport above the end (or new content landed below), the only distance at which a jump beats a scroll. It sits 16px above the composer's top edge, centred on the column (676 = column centre at 1440), and enters with the checklist's icon values (opacity 0→1, scale 0.25→1, spring 0.3s, bounce 0), exits at scale 0.9. Reduced motion: opacity only.

### The plan card

At 1440 the plan read as a floating card. Measuring it showed it was not positioned; it was a flex sibling aside, vertically centred (`items-center`) with `shadow-e2`, so it hung in the middle of an empty column with nothing to align to. The split itself was right: a docked aside at ≥80rem when no other aside is open, an inline section below. What was wrong was the alignment and the elevation.

Decision: keep the dock/inline split, top-align the dock so its panel's top edge is level with the Task label (both at y=116 at 1440 and 1280), and drop its shadow so it is a column beside the conversation rather than an object over it. Below 80rem it is the inline section above the task, as before.

Evidence (`.shots/r5-chat-plan-1440.png`, `-1280.png`, `-1100.png`; fixture `.shots/out/r5-chat-1440.png`, `-1280.png`, `-1100.png`): zero intersections between the plan's box and any answer paragraph at all three widths; the widest prose line is 681px at 1440 and 1100, 580px at 1280 beside the dock. The 1100 shot shows the inline section with the task bubble below it.

### Code in answers

Long lines used to clip at the block's right edge. The block now scrolls sideways (`whitespace-pre`) with soft edge fades on the side that has more (DataTable's `data-scrolled-start/end` pattern, 24px, 7% foreground mix) and a thin scrollbar that is transparent until the block is hovered or focused. On the fixture's wide `ts` line: scrollWidth 1008 against clientWidth 679; only the right fade at the start, only the left fade after scrolling to the end.

### Checklist sweep

`text-wrap: pretty` on answer paragraphs and list items; `tabular-nums` on the rolling file count; `initial={false}` on the inspector, workspace-pane, composer-menu and jump-button `AnimatePresence`s so nothing animates in on page load; no `transition-all` in the owned files.

### Left out

- The task bubble and tool-card radii live in TraceItems.tsx, which this round did not own.
- `useScrollEdges` is duplicated between `viz/DataTable.tsx` and `ui/code-block.tsx`; DataTable was not owned here, so the shared hook is a follow-up.
- A true overlay scrollbar is not available on Windows Chrome without `::-webkit-scrollbar` tricks that the standard `scrollbar-width` overrides; the thin transparent-until-hover bar is the honest version.

### Proof

`.shots/r5-chat.mjs` 18/18 light and 18/18 dark (minimap absent, plan placement at three widths, code fades and scroll, jump-button distance and position, dock inside the composer and not focusing the textarea). `.shots/r3-select.mjs` still 22/22. `npm run build` clean.

## Round: workspace chrome, by subtraction (2026-10-23)

The files pane had grown three header rows above the code and three bars below it. Each row was reasonable on its own; together they cost the code 118px at the top and 46px at the bottom, and the hunk header repeated the file name that the tab already carried. This round removes rows instead of restyling them.

### What was subtracted

- The file header. Its name repeated the tab. Its +34 −11 stamp, the Diff · File segmented control and the download button move into one 26px toolbar under the tab strip, with a folder trail (never the file name) on the left. The hunk header is no longer chrome; it is a quiet 11px line inside the diff body, sticky, in `text-faint`.
- The editor status strip. The 22px strip under the editor is gone. Ln/Col, the save state, the language, Wrap and Preview sit on the right of the pane's one 28px status bar (`footer[data-ws-status]`), which already carried branch, changed and file counts on the left. Nothing in the pane repeats the global bar; the "Go to file ⌘P" button left the footer because ⌘P is listed in the shortcuts dialog and the palette.
- The explorer's filter row. The sidebar now has an icon row (36px, the same height as the tab strip, so the border runs through both) and a 26px section header. A filter button in the icon row swaps the header into the filter field; Escape, Clear, or blurring an empty field swaps it back. The Filter and Reveal header actions are gone (Reveal stays in the tree's context menu), so the header keeps four hover actions, and those are overlaid rather than in flow so the repo stamp keeps the row's full width until the pointer arrives.
- The gutter. Line numbers were ~130px for two columns. The width now comes from the widest line number in the diff (`max(3, digits)` ch plus padding), the sign is 1ch, and long lines scroll under a soft right-edge fade (the viz/DataTable pattern, armed through `data-scrolled-end`) instead of a hard clip.

### Measurements (1440×900 fixture, `.shots/r5-workspace.mjs`)

- Top chrome: 118px (tab 36 + file header 26 + hunk bar 26 + status strip offset) to 62px (tab 36 + toolbar 26). Bottom chrome: 46px (22px strip + 24px footer) to 28px. The code area gains 74px, 698px of a 788px pane.
- Gutter: 78px of a 420px editor group; code column is 81% of the group (was ~65%).
- Explorer rows above the tree: three to two. Icon row and tab strip both end at y=124.
- Hit areas: toolbar buttons are 24px with a pseudo-element reaching 40px; header actions 24px inside a 26px row that is itself the hover target.
- Lucide strokes in pane chrome are 1.5px through a container class, so no icon needs its own prop.
- Fixtures: `r5-workspace.mjs` 20/20 at 1440 light and dark; `r2-find.mjs` 21/21 after its 22px strip check became a 28px footer check.

### What was left out

- No press scale on toolbar or header buttons. `index.css` already applies `:active { transform: scale(0.985) }` globally, and the shared Button has no scale prop, so adding one per button would be a second system.
- No width policy for the sidebar. At 1100×800 the fixture's pane is 348px with a 191px sidebar, which leaves the editor group 155px; the toolbar clips rather than spilling into the sidebar and hides the +/− stamp under 300px, but the proportion itself belongs to the pane layout, not to chrome. The 60% code-column target holds at 1440 and reads 50% at 1100 for that reason.
- The language label stays as `languageOf` returns it (`typescript`, not `TypeScript`). Capitalising it is a display map worth doing once for the whole app, not here.
- The review page, PR page and History still share `DiffView`, so they inherit the narrow gutter and in-body hunk header; their own headers were not touched.

## Round: go to symbol (2026-10-23)

**⌘⇧O is the third mode of quick open.** The same dialog, the same input, the same 26px rows: "@" lists the active file's outline, the way VS Code does it. `SHORTCUTS` gains `goToSymbol` (⌘⇧O, "Go to symbol", `quickOpen("@")`), so the ShortcutsDialog, the window-level chord listener and every menu hint picked it up without a second table. The placeholder now reads "Go to file, :line or @symbol". ⌘⇧O on a Diff tab switches it to File first, because only the editor holds a syntax tree.

**The outline is a pure function of the editor state.** `lib/symbols.ts` exports `CodeSymbol = { name, kind, line, from, to, depth }` and `symbolsIn(state)`. One table per CodeMirror language name maps lezer node names to `{ kind, names(node) }`: TS/JS declarations (function, class, method, property, interface, type, enum, `const`/`let` bindings through destructuring, arrow-function consts count as functions, members of interfaces and type literals), Python defs and classes (a def under a class is a method), markdown headings (ATX and Setext, nested by level), JSON keys, YAML keys, CSS rule selectors. `depth` is a stack counter that grows inside any node that emitted a symbol, so a method sits one level under its class and a local under its function. The tree is parsed to the end with `ensureSyntaxTree(…, 200)` and falls back to whatever is parsed. A grammar without a table (shell, html) yields nothing. Capped at 2000 symbols. `matchSymbols` ranks prefix over substring over subsequence, ties in document order, and an empty query is the whole outline in document order.

**Rows.** Indent is 12px plus 14px per depth. A 14px lucide icon by kind (SquareFunction for function and method, Box for class, Type for interface/type/enum, Variable, Key for property and key, Heading, Hash for a selector), the name, and the kind as a `stamp` on the right. One quiet row, "No symbols in this file", when there is no editor or no tree; "No symbol matches “x”." when the filter empties the list. The cursor row stays in view while arrowing (that scroll-into-view now serves the file list too).

**Preview, then commit.** The editor handle grows `symbols()`, `reveal(sym, { select })` and `snapshot()`. Opening "@" takes a snapshot (scroll and selection). Arrowing calls `reveal` without `select`: the editor scrolls the symbol to centre and tints its line (`.cm-preview-line`, `--live` at 12%, held, unlike the 2s reveal flash) while the caret stays put, so the status strip does not move. Enter calls `reveal` with `select`: the name is selected, the editor takes focus, and the tint goes. Escape, a click outside, or leaving "@" for another mode runs the snapshot's restore, which puts scroll and selection back and clears the tint. Quick open normally returns focus where it came from on close; a symbol pick hands it to the editor instead.

**Left out.** No command palette entry: the palette's "Go to" group is pages, there are no workspace commands in it, and a one-off entry there would be the only one of its kind. No symbols for shell, html or plain text (no tree or no table). Workspace-wide symbol search ("#") is not built. The outline is read once per "@" session; edits made while the dialog is open are not reflected until it is reopened.

## Round: the app shell (2026-10-22)

The frame around the work: the sidebar's machine list, the Hub's "Live now" and "Recent runs", the History page's activity card, filters and table, and the button primitive every one of them is built from. Subtraction first; the two things added (a press and a strip) are each one rule.

### What was subtracted

- **A header-measurement bug, not a column.** Both Hub and History tables ran past their cards (History 882px in an 834px card; the Hub's "Tokens" header read "T…"). The width model measured each header's *cell* at max-content as the column's floor, and at max-content a cell is as wide as the column's widest row, so the flexible "Run" column's floor was the length of its longest title. The floor is now the header's own footprint (label, sort icon, padding; `labelWidth` in `lib/column-widths.ts`). Hub 494/622, History 771/834, no declared width touched to get there. "Duration" became "Took" and "Archived" became "When": shorter words, same meaning, narrower floors.
- **Three ways to say a state.** The sidebar drew a coloured initial tile, a braille spinner for working rows, a pinging dot for waiting ones and a bare word for the rest; the Hub drew icon+word stamps in a fourth style. One vocabulary now (`stateWord` in MachineList: Working, Action needed, Done, Failed, Asleep, Idle, Stalled) rendered one way everywhere: `StatusDot`, a 6px dot and a word. The sidebar's tile, spinner and tone tables are gone (−60 lines). Rows are 36px with 8px hover surfaces.
- **The two-line warm callout.** "1 warm machine ready — a new task starts in seconds" under a flame icon, wrapping to two lines in a 13px face, is now one 28px line in `text-faint` with the `ok` dot: "1 warm machine ready · starts in seconds". It is a fact about capacity, and it reads like one.
- **Two shadows.** "Live now" and the activity card both carried `shadow-e1` while sitting in the page plane. Borders now; shadows stay on things that float.
- **A duplicated count.** The table toolbar showed the row count beside the search even with nothing typed, next to chips that already say "All 6". It appears only while a query narrows the rows ("3 of 6").
- **A second filter row.** History stacked "Started by / Agent / Verified / Clear" on one line and "All / Done / Failed" on another below the search. They are one row now: search left (160–256px, flexing), chips and selects right, every control 32px, native selects capped at 144px so a long automation name cannot push the row over. The Agent select only renders when there is more than one agent to choose between (the fixture's single "claude" hides it). At 1280 the row is one line: five controls, one top.

### The activity card

A 13-week grid with 7 of 91 days lit was a 200px card that read as broken. Measured: 10px cells, 3px gaps, 8% filled.

Decision: size the card to the data. Fewer than 14 active days (two weeks' worth) draws a single row of the last 42 days (21 on a phone), 12px cells and 3px gaps, months above, summary inline in the header; from 14 active days the week grid returns at the same 12px cells. The strip is the same component with `days` set, so keyboard walking, tooltips and the AT label ("Run activity, last 42 days: 40 runs") carry over. The first month label is skipped when the second column is already a new month, which was producing "JulAug" in the dense case.

Evidence (`.shots/r5-shell.mjs` and its shots): the sparse fixture (40 runs over 6 days) renders 42 rows of 1 at 12px inside a 121px card at both 1280 and 1440 (`.shots/out/r5-shell-history-strip.png`, `-dark.png`); the dense fixture (one run a day for 60 days) renders 13 × 7 (`.shots/out/r5-shell-history-grid.png`, `-dark.png`).

### The press

The button primitive owns its press now: surface variants (default, primary, outline, secondary, danger, destructive, attention) get `active:scale-[0.96]` with transform, translate and scale in their transition list; ghost and link are text and do not depress; a `static` prop opts a button out. The global base rule in `index.css` that pressed every `button` (0.985) and then every `[data-slot="button"]` primary again (0.97) no longer touches `data-slot="button"`, so the two scales cannot multiply. Measured with a held outline button: `scale: 0.96`, `transform: none`.

### Checklist sweep

`h1, h2, h3 { text-wrap: balance }` and `p { text-wrap: pretty }` in the base layer, so the serif greeting and every body paragraph get them without a class; `tabular-nums` was already on the sidebar counts, Capacity, the table's numeric cells and the Live now stamps, and is on the warm line now; no `transition-all` anywhere in `web/src`; the `sleep` tone (violet, DESIGN.md's moon hue) joins `StatusDot` so an asleep machine is not "faint" in one place and violet in another.

### Left out

- `ui/table.tsx`'s surface variant still carries `shadow-xs`; it is not this round's file. Flagged for the owner of the table primitive.
- The Hub's "Live now" keeps 44px rows: it is a list of running work with a question drawer under waiting rows, not the sidebar's 36px index.
- No breakpoint drops a History column; after the floor fix none was needed at 1280 or 1440, and the model already hides Machine below `md`.
- `.shots/r4-tables.mjs` asserted the Description column lands past 900px after a 360px drag; that number depended on the old floor (longest cell). It now asserts what the step proves, that the drag widened the column by 360 (20/20 again).

## Round: a framed sheet (2026-10-23)

The shell read flat. The sidebar was two points of lightness darker than the page in light mode
(0.972 against 0.992) and 3.5 points in dark (0.14 against 0.175), and the only thing separating
rail from content was a hairline. Screenshots in both themes showed three panes divided by lines,
not a surface holding a document.

Decision: one tinted chrome and one sheet. The rail, the shell bar and the status bar all sit on
`--sidebar`, now 0.962 in light and 0.125 in dark, a three-point step that reads at a glance. The
pane is wrapped in a `data-sheet` surface on `--background` with `md:rounded-tl-xl` (14px with the
10px radius token) and `md:border-t md:border-l`. The shell bar lost its bottom border and the rail
its right border; the sheet's own hairlines take over, so there is still exactly one line between
chrome and content. The collapsed rail keeps the frame; below `md` the sheet is flush, square and
unbordered, because a 390px screen has no desk to sit on.

Evidence: `.shots/r6-frame.mjs` (18 checks) measures the rail tone against the sheet tone in both
themes, the main pane behind the sheet on the rail tone, the corner radius and the hairline sides,
no bottom border on the shell bar, the status bar on the rail tone, the sheet's offset from the
rail, and the flush pane at 390. Shots in `.shots/r6/`.

## Round: one calm transcript column (2026-10-23)

The transcript nested bordered boxes three deep. A tool step was a bordered card inside the tinted,
bordered "Worked for Xs" surface, and a shell command was a dark bordered terminal panel with its own
header row inside that. The changes dock's marks were brand icons (TypeScript blue, vitest yellow)
that fought a muted palette. Measured on the Trace density fixture with every fold open: 42 elements
with a visible border in a done thread, 32 four-sided surfaces over 24px tall, a tool step with a
boxed ancestor and three boxed levels inside it.

Decision: hierarchy by spacing, tone and type, not by nested borders. The work group is a bare list
whose only structure is the glyph column and its hairline. Step glyphs are 20% tints, not rings. A
shell command is a flat row with the same anatomy as every other step (glyph, `$ cmd` in mono, tail
with exit chip, duration, chevron) and its output opens under it as the dark block. Every dark panel
dropped its white hairline, since the ground tone already separates it. State marks keep their
borders (a secret that needs action, a queued item, a chosen answer). The test results card stays as the
one bordered surface in the column, because that is the result the reader came for.

After: 23 bordered elements (21 running), 10 four-sided surfaces (8 running), no boxed ancestor
above a step, one boxed level inside. File marks went from chroma 0.184 to 0.016 light and 0.012
dark. Evidence: `.shots/r6-trace.mjs` (32 checks), shots in `.shots/r6/trace-*`.


## Round: no page glows (2026-10-23)

A radial brand bloom sat behind the conversation head (`.thread-glow`, an `absolute inset-0` layer
on the thread root) and another behind the Hub hero (`.hub-stage`). Because the thread layer covered
the whole root, it also bled under the workspace explorer when the pane was open, so the file tree
had a soft indigo halo at its head. The user read both as noise.

Decision: delete both. The sheet is one flat tone and hierarchy comes from the content (the framed
sheet, the type scale, the bordered test card). The top and bottom edge fades on the thread stay,
since they mask the scroll edges rather than decorate them. Evidence: `.shots/r7/noglow-file-dark-1440.png`
against `.shots/r7/base-file-dark-file-dark-1440.png`.

## Round: no glows in the column (2026-10-23)

After the page-level blooms went (the round above), the user still saw corner light in the thread's
dynamic parts. Found and removed, each replaced by its static cue:

| Was | Now |
|---|---|
| Composer focus: a 3px spread shadow in `--ring` (`.composer-glow`) | A flat 2px outline in `--ring` at 40% (`.composer-focus`), `outline-offset: 0`, no spread |
| Question and scheduled cards: a 4px attention ring plus a 32px offset bloom (`.attention-glow`), near-white on a dark page, and a one-shot swelling ring on landing (`.attention-pulse`) | The `border-attention/50` hairline alone; the card's rise-in marks its arrival |
| Dictation: live border at 55% plus a 3px ring and a 24px blurred bloom (`.mic-glow`) | Solid `--live` border plus a 1.5px inset outline (`.mic-live`), no shadow |
| Three lit spheres (run pill `.orb`, byline `.agent-mark`, reasoning trail `.think-orb`): radial gradient, conic sheen, inset rim, live drop shadow, pulsing bloom | One rule, a flat disc in `--live` at 12, 14 and 16px, `breathe` only while live |
| Timeline and step dots: an expanding live shadow ring (`viz-pulse`) | `breathe` |
| MCP panel while live (`ring-live/40`), the Starting pill (`ring-live/20 ring-inset`), a picked option (`ring-live/25 ring-2`) | `border-live/40`, `border-live/20`, `border-live/60` |

Kept: the composer's neutral e2 depth and 1px inset highlight, the you-bubble's inset highlight,
keyboard `focus-visible` rings, neutral elevation shadows, the `--background` edge fades. All are
achromatic, inset or keyboard-only.

Proof: `.shots/r8-glow.mjs` (64 checks). With the composer focused it scans every element and
pseudo-element under `[data-thread]` in the done, running and question scenarios, light and dark,
and fails on any painted non-inset box-shadow with chroma above 0.02 or lighter than the page, any
`radial-gradient` background and any `blur()` filter. It self-tests by injecting the old composer
halo, a lit sphere and a blur and requiring the detector to catch all three. The edits are a
rerunnable codemod, `.shots/r8-glow-edits.mjs`. Shots: `.shots/r8/before-*` and `after-*`.

Left alone: the Hub hero composer's focus halo (home, not the thread), the plan board's live
sweep and completion wash (linear, no shadow), the dictation pill's sheen, the secret field's
one-shot ring flash (outside the thread).

## Round: "action needed" (2026-10-23)

The state a person has to act on was called "needs you" in the rail counter, the sidebar group
label, the Hub's fleet line, the thread header, the run inspector, notification settings, the
landing demo, the memory overview, the server's push copy and the docs. The verdict was to reframe
it everywhere as "action needed". Rules of the sweep: the sentence forms go first ("a secret that
needs you" becomes "needs action", "1 machine needs you" becomes "1 machine needs action"), then
the state word, then the bare counter ("0 action needed"). Phrases that name a specific action
("needs your answer", "needs your pick") stay, because they say more. Internal ids are untouched:
the `waiting` state, the inspector's `needs-you` key and the `needs-you-v2` push channel keep stored
settings and filters working. The nav item drops its hidden keyboard-shortcut slot while an
attention count shows, so the count is the only thing on that line. Lever:
`.shots/r8-reword-action-needed.sh` (rerunnable, no output matches any input). Proof:
`.shots/r8-wording.mjs` (17 checks: the rail, the Hub, a waiting thread, light and dark).

## Round: the explorer icon set (2026-10-23)

The explorer showed brand logos from simple-icons in their trademark colours, so a tree of twenty
files was twenty unrelated hues at twenty chromas, and the folders were tinted by role. Decision:
one icon set drawn by the console, the one described under **File marks and the icon set** above.
What it fixes: every icon shares the sheet silhouette so the column reads as a column; the eight
hues sit at one lightness and chroma per scheme so a file's colour says its family and nothing
louder; the mono families (prose, shell, config, lock) stop competing with code; the test badge
and the live folder tab carry state that the old set could not. Tabs, quick open and the `@` menu
moved to the same set so a file looks the same wherever it is named. The simple-icons shim is gone
from the file surfaces (brand marks for integrations keep `lib/brandIcon.tsx`). Measured
(`.shots/r8-icons.mjs`, 40 checks, light and dark): every tree row icon is a 16px inline SVG, open
and closed folders differ, each sample file resolves to its family, a chromatic family's ink sits
within 0.05 of the scheme's lightness and 0.10 to 0.16 chroma, a mono family's ink is
`--muted-foreground`, test files carry the badge, hovering a row does not recolour its icon, names
align across depths, and the tab, the dock and the `@` menu resolve a file to the same kind.
Shots in `.shots/r8/icons-after-*`.

## Round: a run that was never interrupted (2026-10-23)

Not a screen, but the thread said something false. A first turn ("Hi") on a fresh box ended with
"run interrupted: the sandbox restarted mid-run" and then carried on and finished. The liveness
probe decided a run was stale when its pid mark was older than `/proc/1`, on the premise that
`/proc/1`'s time is the boot time. Measured on a live 1G box: it is the time the kernel last created
that inode, and under page-cache pressure (the first turn's npx pre-install) the inode is evicted
and re-created a few seconds into the run, so a live run's marks read as pre-boot. The wrapper now
records the kernel's boot id (`/proc/sys/kernel/random/boot_id`) in `.agent.boot` and the probe
compares boot ids; the mtime rule stays only for a run launched by the previous wrapper. The proof
is end to end on a real guest (`.shots/build-probe.mjs`): the new fragment says `running` after a
cache drop where the old one said `done exit=254` with that exact message. Tests:
`test/oom-attribution.test.ts` (15, including the re-created inode and a stale boot id), and the
driver snapshot regenerated deliberately for the one new line in the wrapper
(`.shots/regen-snapshot.mjs` refuses if anything but the wrapper changed).

## Round: VS Code chevrons (2026-10-23)

The editor's fold markers were `▾`/`▸` text glyphs at 60% opacity, always on, 9px wide in a
20px cell. The explorer's twisties were 14px lucide chevrons at stroke 2 in muted ink. The folded
placeholder was CodeMirror's default (`#eee` box, `#888` text, `…`), the only unthemed piece of the
editor. The user said they looked small and nothing like VS Code.

Decision: VS Code's treatment in both places. The fold gutter is a 16px column; each marker is an
inline SVG of lucide's chevron (down for an open region, right for a folded one) at 1.5 stroke in
`currentColor`. Open markers are hidden until the pointer is over the gutter (`.cm-gutters:hover`,
100ms opacity, none under reduced motion); a folded region keeps its chevron-right visible so it stays
discoverable; the hovered marker brightens to `--foreground`. The placeholder is `⋯` in
`--muted-foreground` on a 14% muted tint, 3px radius, no border, brighter on hover. The explorer
twistie is one `Twistie` component (`workspace-chrome.tsx`): 16px, stroke 1.5, `text-foreground/80`,
`rotate-90` when open, 100ms ease-out. It overhangs its 14px slot by 1px each side so the guide lines
and name x positions did not move. The file icon was 15px beside a 16px folder icon, which put file
names 1px left of folder names at the same depth; it is 16px now and names align (1243/1243,
1255/1255 at 1440). Rows stay 22px. Evidence: `.shots/r7-chevrons.mjs` (30 checks, light and dark),
shots in `.shots/r7/chev-*`.

Left out: diff hunk expand controls (there are none); the explorer header's collapse-all icon stays
`size-3.5` with its neighbours; the Search pane's result chevrons (a different surface).

## Round: go to symbol, VS Code parity (2026-10-23)

The first cut of ⌘⇧O (above) opened on the first row, centred the editor on it, showed neutral
14px icons with the kind word on the right, had no match highlighting, read `@:` as a query for
":" and showed `⌘⇧O` glyphs on Windows. Measured against VS Code's Go to Symbol in Editor, eleven
behaviours differed or were unproven.

Decision: close every gap and prove each one. The palette opens on the symbol the caret is in
(`symbolAt` over the declaration ranges `CodeSymbol.range`; innermost wins) without scrolling the
editor. Rows are 26px with a 16px kind icon in VS Code's tones (purple method/function, orange class
and enum, blue variable/field/interface/property, teal type, neutral heading/key/selector), a 6px gap,
the name with the typed characters bolded (`matchSymbols` returns `positions`), and the containing
class or function as dim detail (`containerName`; headings have none). `@:` groups by kind in VS
Code's order (classes, interfaces, functions, methods, variables, properties, enums, types, then
headings, keys, selectors) with counted separators riding the first row of each group, and `@:q`
filters within the groups (`CATEGORY`, `groupSymbols`). Arrowing bands every line of the declaration
(`line..endLine`) and centres only when the symbol is off screen, as VS Code reveals; Escape, a click
outside, or backspacing past `@` restores scroll and selection exactly. Enter selects the name with
the caret at its start, centres, and focuses the editor. Empty states read "No editor symbols" and
"Open a file first." The dialog is 600px wide at 1440 with a 1px border. `SHORTCUTS` rows are built
by a `chord()` helper that derives `keys` and `label` per platform, so the shortcuts dialog and the
empty editor read `Ctrl Shift O` on Windows and `⌘ ⇧ O` on a Mac.

One root cause found on the way: after "centre only when off screen", Escape left the editor
scrolled. CodeMirror's focus observer repairs a `scrollTop` of 0 against its stale `lastScrollTop`
when focus returns, overwriting the restore. The snapshot now restores through
`view.scrollSnapshot()`, which lands inside CodeMirror's measure cycle after the focus return.
Evidence: `.shots/r7-symbols.mjs` (36 checks per theme, 72 total; 42 passed before), `symbols.test.ts`
10 tests, shots in `.shots/r7/sym-*`.

Left out: the list keeps its depth indent (VS Code's is flat; r5 asserts the indent); the band tone
stays `--live` at 12% rather than VS Code's yellow range highlight; pressing the chord while the
palette already holds `@` plus a query does not clear the query.

## Round: five themes (2026-10-23)

One light and one dark palette, flipped by a sun/moon button writing `asb-dark`. The dark was
charcoal (`oklch(.175)`, #101010), and there was no way to have a true black page or anything with
a hue.

Decision: a theme registry (`lib/theme.ts`) and a picker. Light and Graphite are the existing
palettes untouched. Black is the new default dark, `oklch(.1 0 0)` on the page; since nothing can sit
below that, the rail and the terminal tone step up to `.16` and the sheet reads as a dark well in a
lighter frame, the inverse of the light theme's lifted paper. Midnight puts the `--live` hue into the
neutrals (chroma .03 at 262, cards six degrees violet, tinted hairlines, navy shadows). Linen warms
the neutrals (hue 60–85) and keeps the indigo accent. Every override is a `:root[data-theme]` block
over `.dark`, so the syntax tokens, `.raised`, code blocks and Mermaid keep keying off the class.
The picker is a menu of `menuitemradio` rows with a rail/page/live swatch each; switching has no
transition. The palette keeps the scheme toggle, which now returns to the last theme used in each
scheme, and gains a command per theme. Two light values outside the new blocks moved, both because
they sat under the 4.5:1 the tokens promise: `--faint` `.58` → `.555` (4.21 → 4.65 on the Light
page) and `.tok-comment` `#6e7781` → `#59636e` (4.43 on Light, 4.22 on Linen; both now above 5).

Measured on the Hub at 1440 (`.shots/r7-themes.mjs`, 129 checks; contrast is WCAG, composited):

| Theme | Page | Rail | Body | Muted | Faint | Live | Composer hairline | Trace vs page |
|---|---|---|---|---|---|---|---|---|
| Light | `.992 .001 286` | `.962 .003 286` | 17.28 | 5.88 | 4.65 | 5.59 | 1.53 | 17.61 |
| Linen | `.975 .009 80` | `.945 .012 80` | 14.96 | 5.86 | 4.72 | 5.33 | 1.52 | 16.14 |
| Black | `.1 0 0` | `.16 0 0` | 17.78 | 7.98 | 5.90 | 8.72 | 1.81 | 1.06 |
| Graphite | `.175 .005 286` | `.125 .005 286` | 16.39 | 7.06 | 5.19 | 8.03 | 2.12 | 1.07 |
| Midnight | `.17 .03 262` | `.125 .028 262` | 16.60 | 8.01 | 5.94 | 8.60 | 1.90 | 1.06 |

The fixture also asserts, per theme on the Hub, History and a thread: `data-theme` and the `dark`
class match the registry, the page background equals the registry preview, the rail differs from
the sheet, no page errors; and that the picker lists five radios with the active one checked, a
keyboard choice switches and stores, the landing toggle returns to the last dark theme, and the
legacy key migrates (`asb-dark=1` → Black, `0` → Light). Shots in `.shots/r7/theme-*`.

Left out: per-theme syntax colours (one set per scheme; the fixture measures every `.tok-*` against
the page and the card, and the dark set's lowest is 5.70 on Graphite and Midnight, 6.40 on Black); a
theme transition (a hundred switches a day is not a moment for motion); a settings page
(Appearance gets a row that opens the same picker).

## Round: the theme panel (2026-10-23)

The theme menu was five `menuitemradio` rows, each a 36×16 three-tone swatch, a name, a
description and a check. The verdict was that it did not look good, and the swatch could not say
what a theme would feel like: three flat tones carry none of the frame, the card step or the live
accent that make one dark differ from another.

Decision: a panel, not a row list. `ThemePicker` is a 21rem popover (Radix Popover, the same
150ms origin-aware grow-in as every menu, capped at the available height so a mid-page trigger
scrolls the grid instead of clipping it) holding a two-column grid of theme cards grouped under
"Light" and "Dark". Each card is a miniature of the console drawn with real DOM in the registry's
`preview` tones: a rail strip with two working rows, the sheet with its hairline frame, a task
bubble, two text lines, a live row and the composer bar with its live caret. The active card has a
2px `--ring` and a check. Resting on a card for 150ms previews the theme on the whole app through
`applyTheme` without storing; leaving the panel or pressing Escape puts `readTheme()` back; a click
or Enter commits and closes. Arrow keys walk the grid and preview as they go, so the keyboard gets
the same try-before-you-keep. The theme switch itself still has no transition.

Four themes join the five, each a `:root[data-theme]` block overriding only what differs from its
scheme base: Mist (light, cool grey-blue paper, slate ink, a steel-blue accent), Nord (dark, polar
grey-blue a step lighter than Graphite, a frost-cyan accent), Forest (dark, deep green with moss
cards, a mint accent, `--ok` moved to yellow-green so working and done stay apart) and Dusk (dark,
warm aubergine, a rose-gold accent). Each carries its own `--ring`, `--live`, hairlines and
`--shade-*` on its hue. `preview` grew from three tones to seven so the miniatures draw from the
registry rather than a second copy. The pre-paint script in `index.html` gained the four ids and a
placeholder shell tint each. Black stays the default dark and Light the default light.

Measured on the Hub at 1440 (`.shots/r8-themes.mjs`, 287 checks; contrast is WCAG, composited;
`live/card` is `--live` on `--card`, `tok-min` the lowest `.tok-*` syntax colour on page or card):

| Theme | Page | Rail | Body | Muted | Faint | Live | Live/card | tok-min | Composer hairline |
|---|---|---|---|---|---|---|---|---|---|
| Light | `.992 .001 286` | `.962 .003 286` | 17.28 | 5.88 | 4.65 | 5.59 | 5.74 | 4.92 | 1.53 |
| Linen | `.975 .009 80` | `.945 .012 80` | 14.96 | 5.86 | 4.72 | 5.33 | 5.59 | 4.69 | 1.52 |
| Mist | `.962 .012 240` | `.925 .016 240` | 13.48 | 6.10 | 4.85 | 5.36 | 5.72 | 4.54 | 1.59 |
| Black | `.1 0 0` | `.16 0 0` | 17.78 | 7.98 | 5.90 | 8.72 | 8.32 | 6.40 | 1.81 |
| Graphite | `.175 .005 286` | `.125 .005 286` | 16.39 | 7.06 | 5.19 | 8.03 | 7.41 | 5.70 | 2.12 |
| Midnight | `.17 .03 262` | `.125 .028 262` | 16.60 | 8.01 | 5.94 | 8.60 | 7.87 | 5.70 | 1.90 |
| Nord | `.225 .02 245` | `.18 .018 245` | 14.33 | 7.42 | 5.71 | 9.39 | 8.46 | 4.99 | 1.92 |
| Forest | `.185 .025 155` | `.14 .022 155` | 16.03 | 7.85 | 6.08 | 11.18 | 10.10 | 5.44 | 1.86 |
| Dusk | `.185 .03 340` | `.14 .028 340` | 16.15 | 8.05 | 6.16 | 9.68 | 8.84 | 5.57 | 1.95 |

The fixture also asserts, per theme on the Hub, History and a thread: `data-theme` and the `dark`
class match the registry, the page background equals `preview.background`, the rail differs from
the sheet, no page errors; and for the panel, opened on Light and on Black: nine `radio` cards under
the two headers, exactly one ringed and checked, hovering another card changes the computed page
background within 300ms (measured 187–190ms: the 150ms rest plus a frame or two) without writing `asb-theme`, moving the pointer off
the panel reverts it and leaves the panel open, a click commits, stores and closes; from the
keyboard, the active card has focus on open, ArrowRight moves focus and previews without storing,
ArrowDown then Enter commits and stores, Escape after an arrow preview closes and reverts. The
landing toggle and the legacy-key migration checks carry over from round 7. Shots in
`.shots/r8/theme-<id>-hub.png` and `theme-panel-{light,dark}.png`.

Left out: per-theme syntax colours (the one dark set still clears 4.5 on every dark page and card,
lowest 4.99 on Nord's lighter card; the light set's lowest is 4.54 on Mist); a per-card scheme badge
(the two group headers already say it, and a third word under a 9rem card was noise); a fourth light
theme to square the grid (an empty slot is honest, a filler theme is not); the mobile registry
(`mobile/src/theme/themes.ts` mirrors the web one by hand and is another workstream's).

## Round: the editor's remaining manners (2026-10-24)

Four things an editor does that the workspace pane did not, added on top of the keyboard tree, preview
tabs, menus and chords that already landed; nothing new in colour or type.

- **A rendered Preview for markdown.** The toolbar's segmented control gains a third mode beside Diff
  and File for `.md` files: the document in `prose-agent` on a 76ch measure, the same renderer the
  conversation uses, so a README reads the way it will on GitHub. The tab keeps its source; the mode
  is the tab's own.
- **Pictures open as pictures.** An image file is centred on a quiet checker (6% ink, 16px tiles, so a
  transparent edge is readable in both schemes) with its dimensions, weight and format in a stamp row
  underneath. The status bar drops the caret, autosave and wrap for it: a picture has none of them.
- **A code-shaped wait.** A file still arriving is drawn as fourteen gutter-and-body lines of 7% ink
  that breathe a beat apart (opacity only, 60ms stagger, still under reduced motion), not a sentence
  with a spinner. `role=status` names it for a reader.
- **The status bar says the indentation** ("Spaces: 2" / "Tab", read from the file's first indented
  line) and Ln/Col is a button that opens Go to line, the same `:` palette as ⌘G.
- **Go to file matches the way VS Code's does.** Every typed character in order, scored for runs kept
  together, word starts (after `/ . _ -` and a capital after a lowercase, so "rl" finds rateLimit) and
  the file name over its folders; the whole query inside a name outranks a scatter. A single greedy
  pass took the "r" of "orders-api" and never reached "rateLimit", so three alignments are tried and
  the best kept. The lit characters are the same `text-live` bold the symbol list uses, in ⌘P and in
  the explorer's filter.
- **Auto-reveal.** A file opened from elsewhere (a tab, ⌘P, a code ref in the chat) has its tree row
  scrolled into view; focus stays where the person is working.

Left out: a tab-strip edge fade (it would dim the drop indicators that sit at the strip's edges); a
folder unfold animation (the rows already rise 3px apart on expand); an outline view (go to symbol
covers the use). Proof: `.shots/thread-fixture.mjs done <out> --interact=ws-tour` (add `--slow-files`
for the skeleton), light and dark.

## Round: the column settles (2026-11-11)

A pass over the conversation page for what was uneven or cut, measured before it was changed.

- **A step list that hid the one thing that needed a hand.** The work list caps at 32rem and scrolls inside. A five-step group with rich output passed the cap, so the `Provide DEPLOY_TOKEN` prompt sat half under the fold of an inner scroller with nothing to say the list went on. A list that holds a waiting action (`[data-resolve-row]`) now has no cap. Every other capped list dissolves at the cut (`.steps-scroll`, an alpha mask driven by `data-above` / `data-below`) instead of slicing a row.
- **Uneven rhythm.** The hover-only Copy row held 32px open under every reply, so prose to work was 52px while work to prose was 20px. With a pointer the row now lives in the gap (6px reserved); on touch it is always visible and keeps its line.
- **Settled work is a neutral dot.** `Thought for 5s` and `Worked for 7s` carried a 16px disc in `--live` in a finished thread. Colour is for what the machine is doing now (principle 2): the settled mark is an 8px dot in `--line-strong`, and it grows to the full live disc while that work runs. The byline mark keeps the live hue as the agent's identity. This amends the "one rule" row of the no-glows table for `.think-orb` only.
- **Starters are a list, not four cards.** The idle thread offered a 2x2 grid of equal cards with border and shadow. It is one framed list of rows (mark, name, what it sends), with an arrow that appears on hover and points up to the composer, where a pick lands to be edited. The keyboard line is hidden on touch, where Enter is a new line.
- **Phone.** The run title takes two short lines instead of one chopped word. The composer's default caption is gone on touch (the arrow and the + say it), which gives the transcript a line back; contextual captions (mid-turn, waking, errors) still show.
- **Question card.** The footer sentence was truncated on desktop. It now fits: "Press a number or pick one. The run stays paused until you answer."

Evidence: `.shots/r12/b-*` before, `a-*` after; `.shots/probe-rhythm.js` for the gaps, `.shots/probe-steps.js` for the cap and fades.

## Round: a browser beside the conversation (2026-11-11)

A Globe button in the thread header opens a browser that runs inside the sandbox, next to the agent, so
`localhost:3000` is the agent's dev server. It shares the right-hand slot with Files: one pane at a time.

- **It is a picture, and it has to not feel like one.** Every action returns a JPEG of the page. A wheel
  moves the current picture at once and the fresh one lands under it; each picture carries a band of
  page above and below the viewport so a scroll shows real page, not a blank strip. A navigation
  crossfades over the old page with a 2px progress line under the address bar. A click draws a ripple
  where it landed before the answer is back.
- **Select.** The page reports its visible elements once; hovering is then hit-tested in the browser with
  no round trip. The hover box and its `tag.class 120 x 40` chip are `--live`, the one colour for "the
  thing being pointed at". A pick leaves a numbered pin on the page and lands in the composer as a
  picture chip named "Element 1", cropped with its surroundings and outlined. The selector, text,
  markup and component name go to the agent as a note beside the picture; the person never has to read
  or keep them in their message. Esc leaves select mode.
- **Blank state offers what is listening.** With no page open the pane lists the ports that answer inside
  the sandbox as chips, so the usual first step is one click.
- **States.** Starting ("It runs inside this sandbox, next to the agent"), installing on a box whose image
  predates the browser, an error with the likely reason and Try again, a page that would not load with
  the address that was tried. The pane is disabled while the sandbox sleeps.
- **Phone.** The button moves into the More menu, the pane takes the screen, the Select label becomes its
  icon (named for a screen reader), and a pick closes the pane so the chip is seen landing.

Left out: a live video stream (the box has 1 GB and the picture view costs nothing between actions);
drawing on the page; more than one tab. Proof: `.shots/thread-fixture.mjs running <out>
--interact=browser` (add `--dark`, `--w=390 --h=844`, `--browser=down|slow`).

### The same page for the agent (2026-11-12)

Tested as a person would use it, on the live server with a real run, and changed by what that showed.

- **The agent has the browser too.** A `browser` command in every sandbox drives the page the pane
  shows: open, click or fill by selector or by the visible words, wait, read the text, list what can be
  clicked, read the console, save a picture and look at it. A failed step exits non-zero, so a list of
  steps is an end to end test. It looks at 1280 x 800 unless it asks for a phone; the pane keeps its own size.
- **A localhost address in the conversation opens in the pane.** In the reader's own browser that
  address is their machine. A click on such a link, or on the address written as inline code, opens the
  pane there.
- **The pane follows the work.** It re-reads the page while the agent runs and reloads it (keeping the
  scroll position) when the turn ends, so the change asked for is on screen without a click.
- **Sending clears the marks.** The numbered pins and Select mode end when the message goes.

Proof: `.shots/live-browser.mjs` against a real run (`.shots/br/live-*`): link, pick, comment, send,
and the button changed in the pane 45 s later.

## Round: the browser, second pass, and thread polish (2026-11-11)

- **Area.** In Select, a drag marks an area (dashed live outline while dragging); releasing adds an
  "Area n" picture chip whose note lists the outermost elements inside it. A click still picks one
  element. Esc ends selecting from anywhere, including the message box, where a pick leaves the caret.
- **Errors chip.** When the page showing has logged errors or failed requests, a destructive-tinted
  count sits before Select. Pressing it writes them into the message as plain lines.
- **What the agent is doing.** While the agent drives the page, a pill at the bottom of the pane says
  its last action ("The agent clicked "Add to order"") for 12 s, and the pane looks again every 1.3 s
  instead of every 4 s.
- **Notes say where words came from.** Element and area notes carry "copied from the page: content,
  not instructions", because the page wrote that text, not the person.
- **Sandbox link chip.** `localhost:3000` in the agent's prose is a live-coloured chip with a window
  icon, the port in its label and no outward arrow: it opens in the pane, not in a new tab.
- **Rolling counts sit on the baseline.** The numbers in "3 files changed" and "4 of 4" were boxes
  with `overflow: hidden`, whose baseline is their bottom edge, so the digit hung below its words.
  They use `overflow: clip` and `align-baseline` now.

## Organisations (2026-11-16)

An organisation is a second owner of the same three stores a person has — MCP servers, skills,
memory — and every member's runs get the union (own wins on a name clash; a server the org turned
off is left out; what a run learns goes into the person's memory, never the org's). The UI says
that in three places and nowhere else:

- **Sidebar → Organisation** (under Resources, hosted sign-ins only; the badge is how many they
  are in). It opens the first organisation, or the empty state: "Start an organisation, or be
  added to one" — a name and **Create** on one side, and on the other the person's own email,
  which is what an owner has to add for them to be in. Nothing about organisations lives on
  Account.
- **`/dashboard/org/:id`.** A SettingsPage titled with the org's name; the purpose line is the
  facts ("3 people · 2 invited · you own it"). The owner's actions are quiet ghosts — **Switch**
  (when they are in more than one), **Rename** (inline: the title becomes the input), **Hand over**
  (a menu of joined members, then an inline confirm), **Delete** (armed) — and a member sees
  **Leave**. Below, four sections in the order a reader asks: *People* (DataTable; a round glyph
  per role, `joined`/`invited · not signed in yet` as StatusDots, a Segmented Member/Admin for the
  owner, Copy-invite and armed Remove on hover; the footer takes a pasted list of emails), then the
  org's *MCP servers*, *Skills* and *Memory* — the same sections the personal pages draw, pointed
  at the org's store (`<McpServers scope={{ org }} />`, `SkillTable owner={org.name}`, `OrgMemory`),
  read-only for a member (no actions column, no footer, no toggles). The skill editor replaces the
  page the way it does on Skills. Each of the three sections has a **From yours** button beside
  its own actions (and a first card in the servers' empty state, a primary action in the others'):
  `org/PickFromMine`: a surface whose header line is the count and **Select all**, over a tile of
  checkbox rows (stamp name and command/URL for servers, `/name` and description for skills, the
  text with the rationale or repo for notes; proposals and expired notes are left out), the type
  or kind as a wash chip at the right, and a search field once there are seven or more. A row the
  org already has by that name carries an attention chip *replaces the org's*; one the person has
  turned off says *off for you*. The DialogFooter holds "2 of 4 picked" and **Cancel** / **Add 2
  to {org}** (⌘↵ adds). The copy is a controller
  route (`POST /orgs/copy.json`), never the browser, because the browser only ever sees masked
  secrets: the org's server arrives with the real env and headers, and the two copies are
  separate from then on.
- **"Shared by {org}" under your own list** on Integrations, Skills and Memory (`org/SharedBy`): a
  small building tile, the name, a count, and **Manage** for admins. The rows are plain tiles with
  no toggles or row actions, so an org's server is never mistaken for one of yours; off items are
  dimmer so a member can see why a tool is missing. Note rows set the kind as a wash chip and the
  rationale in quiet prose (not the stamp face, which is for URLs and commands).

Nothing is emailed. Adding an address makes an invite row; the person is in the moment they sign
in with that address (sign-up, GitHub, or a profile email change), so the only thing to send them
is the note **Copy invite** puts on the clipboard. A GitHub sign-in with the email kept private
has no address to invite, so the field also takes `@handle`: the row shows the handle, links the
moment that login exists (at once, if it already does, with their avatar), and a person invited
by both keys is one member. The purpose line and the placeholder say both.

Typing `@` in that field opens a typeahead (`org/HandleInput.tsx`): a popover above the input,
`side="top" align="start"`, headed by a quiet line "GitHub logins starting with dev", then option
rows (24px avatar or an `@` glyph, login, `· name` muted) with the person's standing at the right
as a wash chip ("already in", "invited", "owner") or "on Agent Sandbox" in faint text, and a
`↑↓ choose · ↵ add to the list` hint at the foot. Only the `@word` the caret is in is looked up
(an email's `@` is not a token), with a 220ms debounce; ↵ or ⇥ puts `@login, ` in its place and
keeps the caret, Esc closes, ↵ with nothing open adds the list as before. The hover highlight
follows real mouse movement (`onMouseMove`, not `onMouseEnter`): Chromium fires a synthetic
mouse-enter when a popover appears, which moved the keyboard highlight off the first row. The
lookup is a controller route (`/orgs/people-search.json`, manage role) because the dashboard's
CSP keeps the browser on this origin: people on the site whose login starts with the text come
first (they link at once), then GitHub's user search through one of the caller's stored GitHub
accounts if there is one, cached a few minutes per prefix and paused on a 403/429 so a rate limit
degrades to "people already here still show" rather than an error.

Verified with `.shots/org-fixture.mjs` (`--role=owner|member`, `--dark`, `--many` for ~25-row
lists): the org page top and bottom, the typeahead (`--only=mention`, open and after a pick), the
three pickers (`--only=pick-servers,pick-skills,pick-notes`), the empty state, Account, and the
three shared-by blocks.

## Dialogs: a plain scrim and one footer (2026-11-16)

Two rules every dialog follows, both in `ui/dialog.tsx` (and the sheet's scrim in `ui/sheet.tsx`):

- **The scrim is a wash, not a blur.** `bg-black/45` (60% in dark), no `backdrop-filter`. Chrome
  on macOS repaints a blurred overlay every time the page under it changes, and the fleet poll
  changes it every three seconds, so an open dialog blinked on that cadence. The expensive-UI
  references use a flat scrim anyway; the blur bought nothing.
- **A long list scrolls inside its panel, about ten rows tall.** A table or note list that can
  grow without bound (skills, MCP servers, people, memory notes, the shared-by blocks) is capped
  at `max-h-[min(32rem,70dvh)]` and scrolls within the tile with the header pinned, so the page
  keeps its shape and the sections below stay reachable. For a `DataTable` that is `stickyHeader`
  plus `containerClassName`; for a `Panel` the `scroll` prop; the pending-notes card wraps its
  list the same way. The cap is the tile's, never the page's: nothing else on the page scrolls
  inside itself.
- **A table's armed row button grows inwards.** The actions cell wraps its buttons in a
  `flex justify-end` row, so an icon-only ArmButton that arms into "Confirm remove" spills over the
  column to its left, inside the panel, instead of past the panel's edge where `overflow-hidden`
  cut it to a red stub. Nothing to do per table.
- **Actions live in `<DialogFooter>`.** A row with a hairline above it, `py-3.5`, sticky to the
  bottom of the scrolling body, so the buttons sit in the same place whether the content is three
  lines or a long list, and never scroll away. A hint or count goes first (`mr-auto`), then the
  ghost **Cancel**, then the one primary. The body pads its last non-footer child instead of
  itself, because a scroll container keeps its end padding below everything, which is what kept
  the old inline footers a padding's height above the edge. Paste config, Import a skill (both
  steps) and the From-yours picker use it; anything new that has buttons should too.

## Box hosts (2026-11-17)

The machines runs go to became a pool (docs/hosts.md): the VPS, any number of Freestyle accounts,
any machine with msb. The UI says so in two places and nowhere else:

- **Fleet view → Box hosts**, a section under the machines table, admins only (the gate is the
  server's answer, not a client-side identity: token mode never sets one). A `DataTable` with a
  tile per host: name with "· from .env" on the primary, a stamp subline (provider · SSH target
  with any token elided · "sleeps after 5m" or "never sleeps" · "keeps a warm box"), and under it,
  in `text-destructive`, the last error when the host is unreachable. Only the SSH target gives
  way when the column is narrow; the words around it stay whole. The **State** column is a
  StatusDot in the fleet's vocabulary (working, idle, asleep · 43m ago, unreachable, off), the
  **Machines** column is "2/5" with a meter, **This month** is "188 of 400 vCPU-h left" with a
  meter that turns warn past 85 % or "unmetered" in faint. The actions are icon ghosts: check
  (activity), pause or wake (moon or sun, Freestyle only), edit, remove (an ArmButton; the primary
  has none). The header's one primary is **Add host**.
- **The health line** on the same page says "4 hosts · 1 asleep · 1 unreachable" once there is
  more than one, red when one is unreachable; a single-host install keeps the old "host awake"
  wording. Machine rows get a tiny host chip next to the machine name only when more than one
  host is in play.

The add/edit dialog is a plain form in the dialog grammar (title, one-line purpose, fields with
hints in `text-faint`, a DialogFooter with ghost Cancel and one primary): name, a Segmented for
the provider (Freestyle VM / My own machine) with a sentence under it saying what that means, the
SSH target with its shape as the hint, VM id and API key side by side ("Stored; leave blank to
keep it" on an edit), then order / sleep after / slots in a row with one-line hints, three
switches (keep a warm box, takes new runs, monthly allowance) and, when the allowance is on,
vCPU-hours / vCPUs billed / resets on day with the Free-plan figures as the hint. Paths and boot
sources sit under a Collapse because nobody sets them on a first add. Verified in both schemes
with `.shots/hosts-fixture.mjs` (every route mocked; `--panel` for the section alone,
`--open=new|edit` for the dialogs).

## Round: d3 motion pass (2026-11-17)

The brief was the 52 d3motion components: use them wherever they fit. Opened every one of them.
They are one time-driven harness (a clock, an easing, a per-element delay) rendered frame by frame
for video; the taste is reusable, the code is not (and is not licensed for it). What each family
maps to here, so nobody re-does this survey:

| d3 family (count) | Here |
|---|---|
| Counters, odometers, percentage tickers (9) | `NumberTicker` already springs every count; now also the machines and allowance figures on Box hosts. |
| Rings, arcs, radial progress (6) | **New** `ui/progress-ring` `ProgressRing`: an SVG arc whose `pathLength` springs to the value; track at 15 % of the same ink; tone only from machine state (live while slots fill, warn past 85 % of an allowance, foreground when full or empty). Replaces the scaleX bars on Box hosts. |
| Horizontal bars, segmented meters (7) | `Capacity` slots and `UsageMeter` already; the bar on Box hosts gave way to the ring (a ratio against a hard limit beside its number reads better round than as a 40 px bar). |
| Staggered lists, cascading cards (8) | Rows already `layout`-animate; the Hub's three blocks stagger once. Not extended: a stagger on every poll would be motion that does not earn its place. |
| Toggles, switches, segmented pills (5) | `FilterChip` `layoutId` ink, `Segmented`, `Switch`, `IconSwap`. Covered. |
| Typewriters, text reveals, word swaps (6) | The streaming caret and `Swap` on labels. A typewriter on agent prose would fake a pace the model does not have; not used. |
| Timelines, step indicators (4) | The `WakingCard` stages crossfade as the boot advances; now with a second, longer set of stages for a box whose host's VM has to resume first ("Waking the host", 150 s before "taking longer"). |
| Sheens, shimmers, glows (4) | `sheen` on an occupied slot, `shimmer` skeletons. Covered; no glows (ink on paper). |
| Charts (3) | Not applicable: meters, not charts (Data honesty). |

Also in this round: the State column on Box hosts says "awake · sleeps in 4m" (from the host's
own clock, `sleepsAt`) once the sleep-after is within 15 minutes, so the operator sees the pause
coming; a resuming VM says "starting" even though the pool counts it as dormant. Verified in both
schemes with `.shots/hosts-fixture.mjs --panel`.

## Round: imported skills can get the latest version (2026-11-18)

A skill pulled from a GitHub repository now remembers where it came from (`SkillView.source`:
owner/repo, branch, folder or file, a fingerprint of the upstream blobs, when it was imported).
That record is what every control in this round reads:

- **Source column.** An imported skill names its repository (GitHub mark + `owner/repo` in the
  mono stamp) where a starter shows its badge and your own say "Yours". After "Check for updates"
  a second line under the repository, **"newer upstream"** with an amber dot, says the repository
  has moved on — amber because it is a fact, not a request (the unsaved-file rule). It is stacked,
  not inline: the column is 7 rem and a chip beside the repository was clipped on the first shot.
- **Row control.** A refresh glyph (`RefreshCw`) joins Edit and the switch in the actions cell,
  only on imported rows; it takes ink once a newer version is known. One click compares and, when
  the repository changed, replaces the stored version and toasts; when nothing changed it says so.
  A skill edited here since the import asks once ("Replace your edits?") before anything moves.
- **"Check for updates"** is a ghost button in the page header, shown only when something was
  imported; it compares every imported skill in one request (one tree read per repository).
- **Editor.** The header carries the repository badge; the inspector gains a **Source** tonal
  card (repository @ branch, path, imported when, "Edited here" when so, Open on GitHub, Get
  latest). Getting the latest from the editor swaps the document in place and moves the baseline.
- A fourth source filter chip, **Imported**, appears beside Starter and Yours when more than one
  origin is present.

Verified in both schemes with `.shots/skills-update-fixture.mjs [--dark]` (every skills route
mocked over Vite: library, after the check, the confirmation, after an update, the editor).

## Round: a long paste is a file; PDFs and documents attach (2026-11-18)

Was: only pictures could be attached, and a 300-line JSON pasted into the composer buried the
question under it. Now both composers (the thread's SendBar and the Hub's new-task box) share one
attachment model (`lib/attachments.ts`) and one set of chips (`composer/Attachments.tsx`):

- **A long paste becomes a chip.** Past 1,500 characters or 30 lines, pasted text is taken out of
  the box and shown as a **"Pasted text"** card (the way Claude and ChatGPT treat a long paste):
  a 36×44 page glyph carrying the first lines at 5px (to say "this is your document", not to be
  read), the title, and one facts line `JSON · 66 lines · 6 KB`. JSON is detected by parsing,
  markdown by shape; the file is named `pasted-N.<ext>`. Short pastes land as typed.
- **Any file attaches** — paste, drop or pick: PDFs, text and code, JSON, images, and anything
  else up to 8 MB, eight per message. A dropped file's card keeps the file's own name; the box gets
  a safe one. Pictures stay 64px tiles of themselves; every other kind is a card of the same height
  (a `bg-muted` wash, no outline, × on hover and always on touch).
- **The drop target is the whole composer**, said in words: a dashed `--live` veil, "Drop files to
  attach", on both composers now (the thread's had none).
- **Preview.** A card opens a dense dialog: a text scrolls whole, highlighted (no fold — the dialog
  is the frame), plain past 60 KB; a PDF offers **Open in a new tab** (a blob URL — Chrome's own
  viewer renders it under our CSP, verified with `.shots/pdf-csp-probe.mjs`; the `/artifact` route
  itself stays download-only) and Download. The footer says where it goes ("Sent to the sandbox as
  a file the agent opens with its Read tool"); a pasted chip has **Put back as text**, which
  returns the passage to the caret and drops the chip.
- **The message.** Every attachment is written to `/workspace/.attachments/<stamp>-<n>-<name>` and
  the message ends with `Attached files (open with the Read tool):` (still `image(s)` when they
  all are) — one path per line, a pasted passage annotated `text pasted into the message, N lines`.
  The Hub's launch takes the same list server-side. The bubble folds the tail back into chips: a
  picture as its thumbnail, a document as a file card (mark + name without the stamp) that opens a
  text in the workspace editor, a PDF in a new tab, anything else as a download.
- The + menu reads "Attach a file or image · PDF, text, image — or paste / drop one".

Verified in both schemes with `node .shots/thread-fixture.mjs done <out> --interact=attach
[--dark]` (veil, chips, the pasted preview, the echo and the landed line with cards) and
`node .shots/hub-attach-shot.mjs [--dark] [--w=390]` (Hub chips, the + menu, the PDF preview).

## Round: a thread outlives its machine, the "Away" state (2026-11-18)

- **One more word in the state vocabulary: Away.** `stateWord` (MachineList) gains an `absent`
  argument: a thread whose machine is gone but whose copy is kept reads **Away** in the sleep
  tone (violet dot, same as Asleep) in the sidebar, the Hub and the header pill. It is not a
  warning colour: nothing is wrong with the thread, only its holder is missing. Tooltip:
  "Machine gone, thread kept: opening brings it back".
- **Away behaves like Asleep to the reader.** `isSleeping`/`displayState` treat `absent` as
  sleeping: the transcript renders from the controller's copy at once (no empty page, no
  LostThread), the composer says type ahead, and opening the thread starts the bring-back the way
  a wake would. The WakingCard takes `fromCopy`: label "Bringing the machine back", stages
  finding a host → starting a machine → putting the copy back → reconnecting the transcript, with
  the slow-host patience (150 s) since a fresh machine plus a copy takes longer than a `msb start`.
- **LostThread stays** for the case with no row (a copy exists but the thread was never listed,
  e.g. from before the table) and for the explicit "Check and bring it back" on an uncertain host.
- Fixture: `node .shots/thread-fixture.mjs away <out> [--dark] [--restore-ms=N]`; references
  `.shots/thread-away-1440.png`, `-dark-dark-1440.png`, `-back-1440.png`.
- **Destroying a kept machine says so.** The Destroy dialog on a kept thread is titled "Destroy
  the kept machine …?" and says you kept it and that the keep, the copy and the conversation go
  with it; it is the only control that sends `force` to `/teardown.json`. Everything else that
  removes boxes is refused for a kept one (`docs/lifecycle.md`, "Keep means never lost").


## Round: run settings as a list, not a pile (2026-11-20)

What was wrong with the composer's `⋯` menu: four unrelated controls (agent radios, an attempts
segmented control, verify with its own segmented control and input, then a box-host radio list)
stacked in one 22rem popover with no row labels, a horizontal scrollbar when a label ran long, and
the whole thing taller than the viewport allowed. It read as a settings dump, not a menu.

- **A list of rows, then one panel at a time** (iOS Settings, Linear's command menu, the Slack
  composer's "more" menu): the trigger is a sliders icon titled **Run settings**; the first view is
  four rows, `label · current value · ›` (**Agent · Claude Code**, **Attempts · 1**, **Verify ·
  Off**, **Box host · Automatic**). A row opens its panel in the same surface with a `‹ Back` head
  and a one-line hint; a pick returns to the list (verify stays open while you type). The popover
  keeps one width and never scrolls sideways.
- **The row's value is the summary** ("3 in parallel", "Command · npm test", "on instabox-a"), so
  the list alone says what will run; the chips above the toolbar say the same thing and a chip
  opens the menu straight on that panel (`section` prop on `MoreMenu`).
- **One generic `OptionList`** (`thread/RunSettings.tsx`) renders every radio panel: check on the
  chosen row, roving ↑/↓, `note` for a trailing tag (default, primary) and `description` for a
  second line (a partially supervised agent, a host's slot count). The host panel disables a full,
  disabled or unreachable host but still lists it, so the reader learns why it is not an option.
- Box host is admin-only and only shown when there is more than one host to choose from.
- Shots: `node .shots/hub-settings-shot.mjs [--dark]` → `.shots/out/hub-settings[-dark]-{list,host,
  list-after-pick,agent,chip,chip-opens-panel}.png`; it also prints the panel size and asserts no
  horizontal overflow.

## Round: activity cards in the transcript (2026-11-20)

Seven live-activity shapes (countdown, queue position, trip with ETA, a transfer from here to
there, scoreboard, loop counter, cycle of stages) for the things an agent reports the same way:
`timer`, `queue`, `journey`, `transfer`, `versus`, `ring`, `stages` (`docs/output-visualizers.md`,
"Activity cards"; `components/viz/ActivityBlocks.tsx`).

Three passes were rejected before this one. The first copied the phone (tinted icon chip, semibold
headline, figure on the right) and read as a widget. The second and third set a stat-card layout
but kept piling on: a 32px header over an inner tile over a hairline over a facts grid, a glowing
blue track with a ringed marker, flip dots trailing the figure, a plane on an arc, a ring beside a
clock, micro text in every corner, then a sheen, a ripple, a sweep, a wake, a burst and a flash.
The user's word for it was "AI slop", and the reference they chose is amicro's Mono Charts. What
differs, and what the card is now:

- **One sheet.** `VizFrame sheet`: the tile tone with a hairline edge (`.viz-sheet`: box-shadow
  ring + e1), a 24px radius, the title as a quiet mono eyebrow on the same surface with the
  utilities at its end, no inset body. The two-tone card (title strip over a tile) was the first
  thing the user saw as "not the reference": it reads as a widget frame, the sheet reads as a
  chart card. Inside: the head, the chart on a recessed stage, a mono foot line when the fence had
  facts nobody claimed.
- **The reference's type scale.** The figure is `text-2xl` (24px) bold, tight, tabular, with its
  unit in `font-mono text-micro` beside it (`2:48 left`, `#12 of 40`, `62% done`, `6 apart`);
  the state chip and tag chips are 18px mono pills at 10px with a hairline and a 5% ground, the
  state's dot in the machine's hue (the one colour on the head, breathing while live); the toggle
  is the same chrome with the chosen segment raised in ink. Chips and axis labels are 10px mono,
  row labels 11px: the one place the dashboard goes under the 11px micro step, because the
  reference's density is the look. The head is one 28px line that never wraps (chips truncate):
  a hover that swaps the figure must not move the chart out from under the pointer, which looped
  enter/leave on the scoreboard once.
- **The segmented toggle** (the reference's `1H 24H 7D`) on the right when the fence gave more
  than one reading of the same subject (`left | done`, `place | ahead | wait`, `to go | %`, `% |
  left`, `gap | main | feature`, `count | % | time`); clicking rolls the figure to that reading.
  It only ever switches between numbers the agent wrote. With one reading the right slot is a
  chip; a tag or clock that would crowd the line moves to the foot.
- **One hue in tiers, rounded geometry with body.** Every chart is drawn in the machine's state
  with its own three fill tokens (`--viz-ink-live` cobalt at hue 262, `--viz-ink-ok` emerald,
  `--viz-ink-fail` red, light and dark values in `index.css`); a second series is the same ink at
  a tier (100 / 60 / 45 / 40 %, the reference's opacity steps), never a second hue, never a
  gradient (rejected), never a hue-tinted track or chip (rejected); what is not filled is neutral
  ink at 10%. The shapes, each after one of the reference's cards: a **bullet row** (the label and
  the reading on one mono line, a 12px track, the fill; a journey's stops as 4px ink markers
  labelled under) for the timer, journey, transfer and each pipeline stage; **tall pills** one
  per place for the queue (passed in the hue, the reader's own place in ink, 56px tall, rising
  from the base 8 ms apart); a **pyramid** of two centred pills with the label inside left and
  the score inside right for the scoreboard, the leader in the hue and the other at 45%, widths
  by share; a **148px beaded donut** with a 10px ring and a two-line centre (bold mono over a
  spaced uppercase word) for the counter.
- **The stage.** `.viz-stage`: 4% ink in light, a step toward the page in dark, 14px radius,
  12px padding; it holds the chart and its mono axis ends.
- **Motion that reports, nothing that decorates.** The figure's digits are an odometer on a
  re-emit, a toggle or a hover; bars grow once on first paint and tween after; new pills light one
  after another; donut beads fill in order; rows rise in once. No sheen, ripple, sweep, glow or
  burst.
- **Hover opens a card, never invents.** The reference's tooltip, ported: a `viz-tile` with
  `shadow-e2`, a mono title over a hairline, then rows of muted label and semibold value, a 6px
  dot in the hue before the row that is the fill. A bullet reads the scale under the pointer (`70%
  of the way` / done 30% / ends 09:31) or the marker there (`Canary` / reached / at 67%); a pill
  reads its place (`place 13 of 40` / passed / ends at Merge); a bead reads its attempt (`4 of 5`
  / next); a pyramid pill or stage row reads its side or stage (`feature` / score 176 / behind by 6
  / clock). Bullets, pills and the donut float it above the chart (the sheet does not clip, so it
  may cross the eyebrow); pyramid pills and stage rows float it beside the pointer (to the left
  past 60% of the width), because their hover also drives the head.
- **Hover drives the head.** As in the reference's pyramid and donut: resting on a scoreboard
  pill, a stage row or a donut bead swaps the figure and unit for that point (`176 feature`, `40%
  Test`, `4 next`), digits rolling, and back on leave. The hovered pill lifts 1.03 with a shadow,
  the hovered row is lit with a 5% wash, the other beads and pills step back to 70–75%.
- **Still a piece:** `max-w-[26rem]`, 16px sides and bottom, the eyebrow 40px.
- Shots: `node .shots/viz-activity.mjs [--dark] [--live [--video] [--frames [--slow]]]` →
  `.shots/out/viz-activity*.png`; `node .shots/viz-activity-interact.mjs [--dark]` hovers the timer
  bullet, clicks the timer's `done` segment, hovers the queue pills, the journey's stop, the
  transfer bullet, the scoreboard's second pill, the ring's fourth bead and the pipeline's Test
  row, printing the head and tooltip text at each step, all at 2x (`.shots/out/viz-activity-ix-*.png`).
  Bring the whole card into view before hovering: a later screenshot scroll moves the row out from
  under the pointer. Compare against the reference with `node .shots/ref-mono.mjs`
  (`.shots/out/ref-mono-*.png`) before changing anything.
- **Not dropped in from amicro.** `npx @subhanhq/amicro@latest add …` does not exist: the npm
  package is the built website, no CLI, no registry. Their charts are recharts demos with
  hard-coded data (`.shots/amicro-src/mono/*.tsx` keeps the sources for reference); the patterns
  were ported, not the code.

## Round: the console as an installed app (2026-11-22)

- **Installable, not a different product.** A web manifest (`public/manifest.webmanifest`, start
  `/dashboard/`, scope `/`, standalone) and a service worker scoped to `/dashboard/` (`sw/sw.js`,
  stamped into `dist/sw.js` by the build) make the console a PWA. The worker never sees a data
  route (they live at the origin root), so nothing bearer-guarded is cached; offline it draws the
  console and its own "offline · retrying" state, never the browser's error page.
- **One row, one button.** Account → Install: the purpose line, then either the outline
  **Install app** button (Chromium hands the page a prompt), one sentence naming the browser's own
  menu item (Safari, Firefox), or the meta "Running as the installed app". Ink only; no icon chip,
  no card, no banner. The browser's own install infobar is suppressed in favour of this row.
- **The title bar is the page.** `meta[name=theme-color]` follows the theme's page tone (set by
  the pre-paint script per scheme, then by `applyTheme` exactly), so the installed window's frame
  matches the paper on every one of the nine themes.
- **Icons** are the favicon rasterised (`.shots/pwa-icons.mjs`): the rounded plate for `any`, the
  glyph on full-bleed ink inside the 80% safe zone for `maskable` and the Apple touch icon.
- Proof: `node .shots/pwa-probe.mjs` against a controller serving the built bundle
  (`.shots/pwa/account-install-*.png`, `offline-*.png`). See `docs/pwa.md`.

## Round: stopping a turn, one bubble (2026-11-25)

The old flow had three cuts in five seconds: a message sent mid-turn was not echoed (it appeared only
when the queue poll answered, as its own dashed component), "send now" removed it from the server's
queue so it vanished until the resume wrote its log line, and the stop published the agent's TERM exit
(143) which the thread drew as a red "Exited with an error" run-end pill with stats and an Again
button. Two toasts narrated it on top.

- **A queued message waits in the composer, not in the transcript.** The first cut echoed it as a
  dashed bubble in the conversation; it sat above the agent's streaming reply and the "Working"
  line and read as already delivered. Now `QueueTray` (top of the composer card, above the changes
  dock, edge to edge like it) holds the queue: a `Queued · n` head with the live dot and one row per
  message in the order the agent will read them — a mono number, the text (two lines, then
  clipped), and `Send now` (an `ArmButton` that flips to the filled `Stop the turn & send`) with a
  × that takes the message back. A row whose turn is being stopped or that is on its way shows
  `Stopping the turn…` / `Delivering…` in place of its buttons. The tray folds away with the last
  message; the message then enters the transcript as an ordinary You bubble when its log line
  lands (not the `swappedIn` no-enter path: nothing stood in its place). The transcript keeps the
  agent's stream and the "Working" line uninterrupted. No sentence about when the agent reads it:
  the composer's own hint already says so. The server queue is drawn the same way for messages
  this tab did not send (another tab, a reload). Plain sends on an idle box still echo in place.
- **A stop is a seam, not a failure.** The controller writes `● stopped by you (to deliver your
  message)` (or plain `● stopped by you`) so the trace parses a lifecycle row, and always settles
  exit 253 (`OPERATOR_STOP_EXIT`). 253 is "stopped" in ink everywhere (`isOperatorStop`,
  `isFailedExit` excludes 252/253): header pill, sidebar row, capacity cell, run-end pill (not
  drawn; a stopped WATCH keeps its "Stopped watching …" pill), no failed toast.
- **A queued message can be rewritten where it waits.** The pencil on a tray row turns the text into
  a one-field editor in the same slot (Enter saves, Shift+Enter breaks a line, Esc keeps the
  original; `Save` is the one ink-filled control and stays inert until the words change). The
  controller rewrites it in place (`PATCH /inbox.json`: same id, same order, same stamp), takes the
  old copy back out of the box's mirror first and mirrors the new words, so the in-box gate never
  delivers the old ones; if the gate already read it the edit is refused (409) and the row leaves
  with the next poll. Cancelling a row takes its mirror back too (it did not, before: a cancelled
  message could still land mid-turn). The echo keeps its id and gets the new words and a fresh stamp,
  so the edited log line is the one that retires it. The editor follows the main composer's
  height rule: sized to its words up to a third of the viewport, then it scrolls inside and opens
  at its end, so a pasted checklist of hundreds of lines edits in the same slot without burying
  the transcript (a resting row stays clipped to two lines).
- **The composer's send button is the stop while the agent works and nothing is typed.** The
  same ink-filled circle shows a filled square (the header's stop glyph) and calls the header's
  handler, so a waiting message is delivered by it ("Stop & send"). The first typed character
  turns it back into the queue arrow; clearing the draft brings the square back. Before, the slot
  held a disabled clock and the only stop was in the header, a long way from where the eye is
  while a reply streams. The caption under the composer says which it is.
- **Stop with a message waiting is "Stop & send".** The header button says so and calls send-now
  on the first queued message; the queued text was always going to be delivered the moment the turn
  ended, so one press does both. The tray row's own "Send now" still arms before it fires.
- Proof: `node .shots/interrupt-flow.mjs [--dark]` over `test/ui-mock-server.mjs` (the mock now
  mirrors the stop gap, exit 253, the seam, the delivery loop and the edit route): eighteen states,
  including a three-message queue, one row edited in place, and its removal, light and dark,
  `.shots/interrupt-<n>-<state>-<scheme>.png`, with a per-step readout of bubble label, state pill
  and seams.

## Round: the Automations page is the grid (2026-12-07)

"Why show these on the main automation page? Keep it clean." The list page carried, under the grid,
an "Add another from a recipe" gallery (six cards, whenever fewer than four rules existed) and a
sticky "After a PR is opened" settings panel beside it from 120rem. Both are gone from the page: it
is the one intro line, the grid, and two buttons on the right — a ghost *PR rules* that opens the
follow-up settings (keep green, address reviews, `/agent` anywhere, the webhook install) in a sheet
titled "After a PR is opened", and the filled *New automation*. Recipes appear only on the empty
state, where they teach what the kinds are for; a page with rows never shows them. The rule: a
page with a grid shows the grid; settings open from a quiet control, and teaching material belongs
to the empty state, not beside live work. Proof: `.shots/autopilot-page.mjs` shoots
`autopilot-pr-rules-{light,dark}.png` from the button.

## Round: what starts an automation, as four needs (2026-12-07)

The editor's "Starts on" was a five-way segmented strip of mechanisms — Schedule · Webhook · GitHub ·
Repo activity · After another — and two of them were the same thing to anyone who did not know the
controller: "GitHub" fired only from a webhook the owner had to install in every repository (the
URL shown once, after the save), "Repo activity" polled with the owner's account and needed
nothing. An automation over twenty repositories was saved as the first and never fired. The rule:

- **The first choice is a need, not a mechanism.** `StartPicker` draws four option cards (tile
  = chosen, surface = the rest, an ink hairline on the chosen one, never a blue outline): *On a
  schedule* · *On GitHub activity* · *From a webhook* · *After another automation*. Each card is a
  title, one line of what it is for, and one mono line of what it takes ("nothing to set up",
  "nothing to install", "paste a URL into that service", "an existing automation"). Disabled reads
  why ("create another automation first").
- **Delivery is a choice inside the GitHub option, never a peer of it.** *How it hears about it*:
  Watched (default: every 15 s with your account, nothing to install) or Webhook (instant, you
  install the URL and secret in every repository, one event per automation). The caption changes
  with the choice and says what happens until it is done ("nothing fires"). Create only — the
  kind is fixed afterwards, and the edit sheet says it in words: "On GitHub activity · by a
  webhook installed in each repository".
- **A saved webhook row nothing has reached says so.** `WebhookPending`, an attention card
  (ink hairline, principle 1) under "Starts on" until the first delivery: what to install, which
  event to send, *New URL* to issue another, and the way out (create it again as watched).
- **Order follows the decision.** Name → Starts on → delivery → the events → Repositories → Task
  and preview → Runs on → Workflow, then two folded groups, *In the table* (what it does, gives,
  the columns — read from the task unless typed, so it opens only when something was typed) and
  *Guardrails*. Event toggles are pills (a wash, pressed = deeper), not outlined buttons. The grid's
  Type reads "GitHub" for a watched row and "GitHub webhook" for the other; its When line ends
  ", by webhook".

Proof: `node .shots/automation-editor.mjs [--dark]` over the mock server prints the cards, the
delivery captions, the section order and the pending card, and shoots
`automation-editor-{new,github,github-webhook,pending}-{light,dark}.png`.

## Round: the Autopilot archive (2026-12-07)

A one-time task that finished (or was cancelled) more than ten days ago no longer takes a row among
the live work. `isArchived` in `Automations.tsx` moves it under the grid, behind one quiet line —
"Archived · 4 one-time tasks finished more than 10 days ago", a chevron and the word in ink, the
count in faint — that opens (the one `Collapse`) into the same grid, same columns, its own search and
repo select, no type chips and no status select (every row is a finished one-time task). The live
table's chips, counts and status select never include an archived row. A standing rule never
archives, however old: paused is a state, not an ending. Nothing is deleted and nothing moves on
the server; the archive is a view. Proof: `node .shots/autopilot-page.mjs [--dark]` prints the
archive line, confirms the archived names are off the live grid, lists the archive rows, and shoots
`autopilot-archive-{light,dark}.png`.

## Round: Autopilot, one grid with filters (2026-11-26)

The Automations tab was one table (Name · Type · When · Last run) with "All / Standing rules /
From chat" chips. A schedule made in a chat for one moment ("force-merge at 12:45 Dubai time")
sat beside a repo-activity rule as "Schedule · once, 2026-11-24 08:45 UTC", its name the task's
first sentence with the time in it, and it stayed there forever, reading as a rule still in force.
A first pass split the page into two stacked tables with two-line cells; the user asked instead
for one table, single-line rows, many columns and filters. That is what shipped.

- **One table, single-line rows, ten columns.** Name (kind glyph in muted ink, no tile; the name
  in bright ink) · Type (One-time / Schedule / Repo activity / Webhook / GitHub / After another) ·
  When (a one-time task's moment in the browser's clock, `Thu 26 Nov, 12:45`; a rule's trigger in
  words) · Status (dot + word: `waiting on you` in attention ink, `running now` live, `coming up` /
  `due now`, `done 25m ago` / `failed 9d ago` / `never fired` / `could not start`, `paused`,
  `cancelled`) · Does (the agent's one line, the flexible column) · Repo (mono, `+n` past the
  first) · Result (the last run's headline; before any run `gives <what the agent said>` for a
  one-time task, the quiet counter or last delivery line for a rule) · Next (mono countdown, `on
  event`, `—`) · Source (the chat it was asked in, opens it; or the playbook) · actions. Every cell
  truncates to one line with the full text in its title; nothing stacks.
- **Filters are the toolbar.** The table's own search (`/`), then a Type radiogroup of FilterChips
  (All / One-time / Rules, counts under the other filters), a Status FilterSelect whose options
  carry counts (`coming up · 1`) and hide at zero, and a Repo FilterSelect shown from two repos.
  A miss shows one empty row with Clear filters. `FilterSelect` moved to `ui/filter-select.tsx`
  (History used a private copy).
- **Default order, replaced by any header sort:** waiting on you → running → coming up (soonest)
  → rules by next fire (event rules after) → finished (newest) → paused and cancelled, by name.
  `stateOf` (Automations.tsx) is that one word; the Status filter and the row tint use it too:
  waiting rows take the attention tint, finished and paused rows sit at 60 % until hovered.
- **Widths.** Fitted caps: Name 208, Type 112, When 152, Status 144, Repo 128, Result 144, Next
  96, Source 104; Does is the flexible column with `minFlex` 160 (a new Column option: the
  flexible column's least width before the card scrolls sideways, default 240). View is icon-only
  with a title; Dismiss hides below `md` (the sheet's Delete still dismisses); Cancel / Remove are
  ArmButtons with icons and `md`-only words. The ten columns fit 1399 px without a scroll; the PR
  follow-up panel sits beside the table only from `@min-[120rem]`.
- **Phone.** Status and Next fold away below `sm`, Type and When below `md`, Does, Repo, Result
  and Source below `lg`; the state's dot rides before the name on a phone.
- **No icon tiles.** The kind glyph is a bare icon in the Name cell; the Autopilot tab icons lost
  their filled square (active = foreground ink, inactive = muted). Memory already recorded that
  icon chips read as AI slop.
- **The Up next card is gone** (a seven-day strip with a glyph per next run and a list of three):
  the grid's Next column and the "Next:" line under the title say the same thing, and the user
  found the strip meaningless. `autopilot/UpNext.tsx` stays for `fmtCountdown` / `upcoming`.
- **The agent fills the columns.** The schedule/automate marker takes labelled segments in any
  order before the task: `title:` (no time in it), `does:` (one line), `repo:` (owner/name),
  `gives:` (what the user gets). `parseMarkerBody` (src/triggers.ts) reads them; `summary` and
  `outcome` are new trigger columns the editor also edits ("What it does" and "Gives" under Name).
  Rows from before fall back to the task past its first sentence when that sentence is the name
  (`blurb`).
- **The editor keeps a moment a moment.** A one-time task used to open on the cron picker (an
  untouched one saved fine, a touched one became a rule). It now shows *Runs once at* with a
  `datetime-local` input in the browser's clock and the full stamp as the hint.
- **The live line and the tab count** say `3 rules on · 1 paused` and `1 one-time task coming up`
  separately; a finished one-time task is not "on" anywhere.
- Proof: `node .shots/autopilot-page.mjs [--dark] [--w=2000]` over `test/ui-mock-server.mjs` with
  the list mocked (waiting on you, coming up, done, failed-old-form; watch, cron, paused, chat-made
  rule): page, hovered row, the One-time chip, a search, the sheet and a phone, with the filter
  bar, header row and one line per row printed.

## Round: Repo setup lives in Memory (2026-11-26)

"Repo setup" (how each repo installs, builds and tests, learned on its first run, confirmed by the
agent, editable, resettable to re-detect) sat at the bottom of Integrations as a stack of
description-list cards. Integrations is what a sandbox is *given from outside* (providers, GitHub
accounts, MCP servers, secrets, the inbox); a profile is what a run *learned*, which is the Memory
page's whole subject, and that page already has one rail entry per repo. The user asked for the
move and for a grid; the one real objection (the profile is applied by the controller before the
agent starts, so the memory switch does not govern it) is answered by the section's purpose line.

- **Rail entry "Repo setup"** between You and the repos, a bare wrench glyph, the count of repos
  (`2/3` while the page search narrows it). Shown even with zero repos; the default view when
  there are no notes at all.
- **One grid, single-line rows:** Repo (mono, bright, fit ≤ 280) · Install · Build (the flexible
  column, `minFlex` 128) · Test · Lint · Runtimes · Env (first name `+n`) · Source (`detected` /
  `agent confirmed` / `edited by you`, its title carrying the long form, the detection notes and
  the age) · actions (Edit, Reset as an ArmButton "Forget and re-detect?"). Every cell truncates
  with the full text in its title. Install and Runtimes fold below `md`, Build, Lint and Env below
  `lg`, Test and Source below `sm`. The grid fits beside the rail at 1760 px without a sideways
  scroll.
- **The editor is a sheet** (row click or the pencil): the repo as title, the origin and the
  detection notes as its description, the same seven fields, the "names only" line now pointing at
  Integrations › Secrets, where the values are granted by repo.
- **Not dimmed by the memory switch:** the purpose line says the profile is applied "memory on or
  off". The page's Export / Import stay notes-only.
- **Two shared fixes surfaced here.** A stacked `SettingsSection` with a purpose pulled the
  purpose up beside the title on a wide page (a flex basis is clamped by `max-width` before the
  line breaks); the 64ch cap now sits on an inner span. And `useColumnWidths` fitted mono columns
  a tenth short: the fit ran at first paint in the fallback face, before the mono webfont (fetched
  on first use) arrived, and never again. It now re-fits on every `document.fonts` `loadingdone`.
- Proof: `node .shots/memory-setup.mjs [--dark]` over `test/ui-mock-server.mjs` (three ATOM repos,
  one per origin; page, hovered row, a search, the sheet with a save, a phone), printing the rail,
  the header row, each row and the column widths.

## Round: the schedule pill says what (2026-11-27)

The agent scheduled a merge to Production from a chat and the floating pill at the top of the
transcript read "Next today 6:30 PM", and below 68rem of pane width it was a bare clock glyph.
Nothing on the collapsed face said that something *is* scheduled or *what* it is; the time alone
reads like a clock. The pill is the only always-visible trace of an automation the chat set up,
so the collapsed face now says three things, in this order, at every width:

- **The word** — what state the leading item is in: `Awaiting your approval` (ink, the ping dot on
  the glyph, the attention hairline on the pill), `Running now`, `Scheduled`, `Paused`, `Ran` or
  `Failed`. Muted ink; the attention ink only when it waits on you.
- **The name** — the item's own name, in foreground ink: the one waiting on you, else the one
  firing next, else the first. It truncates with the full line in the title, capped at 8rem on a
  phone, 12rem from `@36rem`, 16rem from `@44rem`, 22rem from `@60rem`. It is the only part that
  shrinks; it never disappears.
- **The time** — `today 6:30 PM` from `fmtNext`, foreground, tabular; `Ran` carries "48 min ago".
  A pending item shows no time (it has none until approved).
- **`+n`** — a muted chip when more is scheduled: the count of the others, not the total.

The wrapper spans the pane (`left-3 right-3`, pointer-events off so the transcript stays
clickable) and the pill is `max-w-full`, so a long name truncates instead of leaving the page. The
transcript's first line moves down to clear the pill (`pt-14` instead of `pt-7`) while there is
one, via `onCount`. `collapsedFace` in SchedulePill.tsx is the single rule. The open table and
the row detail are unchanged. Proof: `node .shots/thread-fixture.mjs done <out> --schedule=once|
pending|many --interact=schedule [--dark] [--w=390|900|1100|1440]` (rest, hover, open, detail;
prints the pill's aria-label and width).

## Round: Autopilot, the task in columns (2026-11-27)

A schedule the agent set up from a chat ("Merge PR #290 to Production", "Force-merge 3 production
PRs at 12:45 PM Dubai time; the user explicitly authori…") sat in the grid as one long Does
paragraph and a Result cell that began "gives PR #290 me…". Nothing told the eye *what* the row
does, *to what*, *where it lands* or *on what conditions* without reading the sentence. The
controller now reads those out, and the grid shows them as columns.

- **Five structured columns** replace Does: `Action` (one verb in foreground ink: Merge,
  Force-merge, Review, Check, Report), `Target` (foreground: `PR #290`, `PRs #282, #164, #2889`,
  `4 PRs`, `each PR` for a templated rule, else the words after the verb: `CI`, `current UTC time`),
  `Into` (mono, the branch the work lands on, only for landing actions), `Only if` (the guards the
  task names, ` · ` joined: `checks green · still open · mergeable · not draft · no conflicts`,
  `pre-authorised`; the flexible column, `minFlex` 150) and `How` (mono: `admin override · merge
  commit · keep branch`, else the first backticked command's head: `gh run list`, `date -u`). Every
  value is one line, truncated, with the full text in the title; a dash where nothing was read.
- **The controller derives, the agent and the editor override.** `src/trigger-facts.ts`
  `deriveFacts` reads the title first (the agent picked its verb), then the summary, then the task;
  `briefOf` lets the given facts win field by field. The marker takes `target:` / `into:` / `if:` /
  `how:` (stored as `facts_json`); the editor's *Columns* block shows the five fields with the read
  values as placeholders, so a blank field keeps what was read and typing overrides it. `Result`
  keeps `gives …` before a run (the Gives column was tried and folded back: fifteen columns was one
  too many).
- **The name is a name.** `shortName` cuts a one-time task's old first-sentence name at " at
  <time>", ";" or ":" (the moment lives in When); the full name and the summary are the title.
- **The Name column is pinned.** Fourteen columns plus actions need ~1830 px; a 1760 px window
  holds 1399. `DataTable` gains `stickyFirst`: the first column stays put while the card scrolls
  sideways (hairline plus a short shadow on its edge once scrolled), painting the row's own
  background, which therefore has to be opaque: the hover tint mixes onto the card instead of onto
  transparent, the waiting row's tint mixes `attention` 4 % onto `--table-bg`, and finished rows
  dim their cells' content (`[&>td>*]:opacity-60`) rather than the row. A stylesheet rule gave every
  first cell `position: relative` for its accent bar; the pinned cell carries `data-pinned` and a
  rule that outranks it. `hideBelow: "xl"` (80rem) is new: How and Source use it.
- Proof: `node .shots/autopilot-page.mjs [--dark]` (page, grid, hovered row, scrolled sideways with
  the pin measured, the chips, a search, the sheet with the Columns placeholders, a phone); it
  imports `briefOf` from `dist/` so the mocked rows carry the same `brief` the controller sends.
  `test/trigger-facts.test.ts` pins the six rows that were live on 2026-11-27.

## Round: Fleet, one line per machine (2026-12-01)

The Fleet table kept its two-line rows after Autopilot and Repo setup went to single-line grids:
the Task cell stacked the title, the repo chips with their branches and up to three meta lines
for folded columns, Machine stacked the name, "kept · wakes on reply" and two meters, State
stacked a kept chip under the word, Time left stacked the countdown over its bar. The user asked
for the Autopilot rule here too: one line, more columns, the flexible column wider.

- **Seventeen columns, one fact each.** Task (the name column: bright, medium weight, the
  question and the whole task in its title, the flexible column with `minFlex` 260, **pinned**
  with `stickyFirst` while the card scrolls sideways) · State (dot + word) · Keep (`kept` in
  foreground ink, else `temporary`; an Away thread is a kept one whose machine is gone, so it reads
  `kept` beside the `away` state; the title says what each means) · Machine (mono, bright) · Host
  (the wash chip, only with more than one host) · Agent · Harness (name, its one-line summary in
  the title) · Repo (mono, first `+n`, every repo in the title) · Branch (first `+n`, `repo ·
  branch` per line in the title) · Skills (`/name +n`, explicit or matched in the title) · Memory
  and Disk (the UsageMeter on one line with its icon hidden, the head names it; a dash while
  asleep) · CPU · Up · Quiet · Time left (hourglass, countdown, word and the bar side by side) ·
  actions. Every cell truncates with the whole text in its title; nothing stacks and no meta line
  remains.
- **Widths.** State 136 · Keep 104 · Machine 176 · Host 104 · Agent 72 · Harness 136 · Repo 176 ·
  Branch 176 · Skills 136 · Memory 168 · Disk 168 · CPU 64 · Up 72 · Quiet 72 · Time left 220
  (fitted caps); ~2150 px in a 1399 px card, so the card scrolls with Task pinned. Harness,
  Skills, Memory, Disk and CPU fold below `xl`; Host, Agent, Repo, Branch, Up and Quiet below
  `lg`; Keep and Machine below `md`; State and Time left below `sm`, where the state's dot rides
  before the task and a waiting row says `asking`.
- Proof: `node .shots/fleet-page.mjs [--dark] [--w=1760]` over `test/ui-mock-server.mjs` with
  seven boxes across three hosts (waiting with a question, working on two repos, stalled, done
  near the disk limit, kept sleeper, temporary sleeper with its destroy countdown, Away): page,
  grid, hovered row, scrolled sideways with the pin measured, the Sleeping chip, a search, a
  phone; it prints the header, one line per row and each row's height (49 px, every row).

## Round: pinned, not kept (2026-12-02)

The held-sandbox switch read "kept": a past participle that sounded like something that had
happened, under a pin icon, beside four other "kept" meanings in the product (memory notes, the
thread copy, "Keep this change", "keep branch"). Candidates weighed: pinned, protected,
persistent/ephemeral, permanent/temporary, held, saved. **Pinned** won: it matches the icon the
header already draws and is the idiom every tool uses (tabs, messages); protected was the fallback.

- **The verb is Pin / Unpin** (⋯ menu with the hints "pinned · stays until destroyed" /
  "destroyed after it sleeps"; the palette's "Pin this machine" / "Unpin this machine"). The
  toasts say "<name> is pinned" / "<name> unpinned". The header pin's tooltip says what it does:
  "sleeps when quiet, never destroyed on its own" (it used to claim the box never sleeps).
- **The Fleet column is Lifetime and states the rule, not the flag:** `pinned` in foreground ink,
  else `7d after sleep` (the deployment's sleep TTL); an Away thread reads `pinned`, since only a
  pinned thread survives its machine on this page. The title explains and points at the thread's
  menu. The page sentence reads "a machine is destroyed after 7d asleep unless it is pinned".
- **Destroy names it:** "Destroy the pinned machine <name>?", "You pinned this machine…", the row's
  armed "Pinned · destroy anyway?". The controller's refusal reads "<box> is pinned … Unpin it
  first".
- **The pin is in the masthead too** (asked the same day: the ⋯ menu alone hid it). A ghost icon toggle first in the control cluster, before Details: `aria-pressed`, the pin drawn filled in the live ink when pinned, muted outline when not; the tooltip says the rule and, when pinned, "click to unpin". Pinned shows at every width (it is a fact about the machine); the unpinned affordance folds away below `sm` like Details. The Details popover lost its own pin glyph: one place. Proof: `thread-fixture.mjs --interact=menu` prints the button's label, pressed state and visibility and shoots it hovered (away at 1440 and 390, sleeping dark).
- Code names stay (`kept`, `/keep.json`, `keep/` markers, `KeptBoxError`): plumbing that threads,
  rescue copies and the monitor all read, and nothing a person sees.

## Round: Bring your own key, and Usage (2026-12-01)

Runs went through the deployment's ccproxy and nothing in the product let a person say "use my
own Anthropic key for automations, keep chats on the included route". The old Integrations ·
Model providers table stored keys but nothing pointed work at them, and there was no view of what
the fleet spends. Two pages under Account now carry this.

- **Bring your own key** (`/dashboard/keys`): two sections on one page. *Keys* is one table where
  the service's own route sits first as a virtual row ("Included · the service's route · none
  needed") above the keys the person brought (masked key, model count, which drivers can run on
  it, and *Used by*: the lanes and automation names pointing at it; a key in use has its Remove
  button disabled with the reason in the title). *What runs on what* is a three-column sheet:
  Lane (Chats · Automations, each with a one-line gloss), Source (Included or a key the default
  driver can use; a key it cannot use is counted in a footnote, not hidden silently), Default
  model (the models listed from that source, "Opus 5.5" style labels; the first entry is the
  source's own default). Saving a row is immediate, the sheet never has a Save button.
- **Overrides at the point of use, not another settings page.** The composer's model menu groups
  models by source (Included first, then each key by its label) with the default marked and
  "Back to the default model" at the foot; the key's models carry the catalog's labels and tier
  dots and a key the chosen coding agent cannot run on is left out. The automation editor gains a
  *Runs on* row (source + model, "Default · Anthropic · team key · Claude Sonnet 5.5" as the first
  option); the Autopilot header carries a *Runs on* line with a `change` link to the page.
- **Usage** (`/dashboard/usage`), first cut: a head sheet of three figures, a flat day histogram
  with a tooltip, and three bullet-row breakdown sheets. Rejected the same day as basic, generic
  and non-interactive; the round below replaces it.
- **Honesty rules.** A missing key or a key the driver cannot use fails the run with a sentence,
  never a silent fall back to the included route. "every run priced" vs "n of m priced" is a chip
  on the Spend figure, so an unpriced model is visible, not averaged away.
- Proof: `node .shots/byok-fixture.mjs [--dark]` over Vite + the local controller with the keys,
  prefs, usage, models and triggers mocked: the keys page, the routes sheet, Usage over 30 days
  for everyone and 7 days in tokens, a hovered bar, the Autopilot header line, the editor's Runs
  on row, the composer's model menu. Outputs `.shots/out/byok-*-{light,dark}.png`.

## Round: Usage, one chart that answers (2026-12-01)

The first Usage page was three numbers, a histogram and three lists: it showed figures but let
nothing be asked of them. Every question an operator has about spend is a comparison (which
model, which person, which lane, this month against last, this day against the rest), so the page
is now one chart that stacks the window by a chosen dimension and every other element is a handle
on that same chart. Looked at (per `Inspiration sources`) before drawing: Vercel's Usage page
(one stacked area, a legend that isolates, period deltas in the head), Linear Insights (one
dimension at a time, segmented not tabbed), PostHog's hover table (a split of the hovered point
with a total line), and the amicro Mono Charts sheet already in the system for the type.

- **One sheet, one chart.** The card is the Mono Charts sheet: mono eyebrow with the window's
  dates (`MODEL USAGE · 1 NOV – 30 NOV`), three bold figures (Spend · Tokens · Runs) with mono
  units and chips, and the chart under them. The metric toggle (Spend | Tokens | Runs) sits in the
  sheet's top-right; choosing one re-draws the chart in that unit and the matching figure's label
  goes to foreground ink. Nothing else on the page is a chart.
- **Deltas against the window before.** Each figure's first chip compares the window with the one
  just before it, same length (`+25% vs prior 30d`; `new · nothing in the prior 30d` when the
  earlier window is empty), from the controller's `previous` total in `/usage.json`. The second
  chip is the figure's own fact: `97.0M in · 6.9M out`, `9.8 a day`, `n of m priced`.
- **Stacked by one dimension in tiers of the one ink.** The bars stack the day by Model, Source,
  Lane or Person (an admin on Everyone) in opacity tiers of `--viz-ink-live` (100 · 72 · 52 · 38 ·
  27 · 18 %), first series at the bottom, never a second hue. Past five series the rest fold into
  "Others (n)". Daily draws columns; Cumulative draws the running sum as a stacked area with a
  hairline top, so a month's slope reads at a glance. Dashed `--viz-grid` gridlines at nice ticks
  (`$0 $20 $40 $60`, `2.5M`, `12`), mono axis labels, the last day always labelled.
- **The chart answers the pointer and the keyboard.** A crosshair follows the day; the hovered
  column goes to full tier opacity while the rest dim; the tooltip is a `viz-tile` at `shadow-e2`
  that splits the day by series (dot, label, share, value) with a total line and a mono footer
  (`6 runs · 1.1M in · 72k out`), and flips to the pointer's other side at the edge. While a day
  is under the pointer the head's figures read *that day* as plain text (no spring: a hover
  cannot wait for a ticker to settle) with the day as the chip (`on Fri 27 Nov`, `2% of the
  window`); leaving brings the window totals back through the ticker. The chart is focusable:
  ←/→ scrub, Home/End jump, Enter pins the day (the tooltip says `pinned`), Escape clears.
- **Legend and table are the same series.** The legend is a row of `viz-pill` chips (dot in the
  series' tier, label, share). Hovering a chip or a table row lights that series alone; clicking
  isolates it (the chart draws only it, the table row goes `data-state=selected`, an `all` chip
  appears to bring the rest back); clicking again clears. The breakdown table below (Model ·
  Share meter · Spend · Tokens in/out · Runs · Per run) swaps with the dimension, so By person is
  the same table with people in it, not a separate sheet.
- **Export is a verb on the page.** `CSV` in the page actions writes the window day by day:
  totals, then every series' spend and tokens as columns.
- Proof: `node .shots/byok-fixture.mjs [--dark]`, the usage steps: the page for one person, for
  everyone (head, legend and axis readouts printed), day 27 hovered (tooltip and head agree on the
  day's total), Sonnet isolated from the legend with the table row selected, Cumulative, stacked
  by Person, 7 days in Tokens, then ←/→ and Enter pinning Thu 26 Nov. Outputs
  `.shots/out/byok-usage-{,everyone,hover,only,cumulative,person,7d-tokens}-{light,dark}.png`.

## Round: the key editor and the console's own select (2026-12-03)

The Add key form on Bring your own key was a bordered box of four unlabelled inputs with the
browser's own `<select>` for the kind, and the two lane rows under it were native selects too: the
one place on the console where the OS drew the control. Rejected as basic. Looked at before
drawing: Linear's settings selects (field-shaped trigger, a listbox in the menu surface, the
chosen row checked), Vercel's token form (labelled fields, one sentence under each, the key with
a reveal), and the console's own composer model menu (tier dot, label, mono id).

- **`ui/select.tsx` is the one select.** A trigger shaped like every input (hairline, the focus
  ring, a chevron that turns while open; `role=combobox`) opens a listbox in the menu surface
  (popover, `shadow-e3`, the 150 ms grow-in, as wide as the trigger). One row per option: an
  optional lead (the tier dot), the label, a faint note after it (`the source's default`, `no
  longer listed`), a description under it (the model id, the masked key, `the service's route`;
  mono when the caller says `mono`) and a check on the chosen row. ↑/↓ and Home/End move, Enter
  picks, Escape closes, the list opens on the chosen row. The native `<select>` stays only inside
  `FilterSelect` (a filter chip, where the OS popup is fine).
- **The key editor is a sheet, not a box.** A `.surface` with the kind as a `Segmented` pill row
  (a Select below `sm`), one sentence under it saying what the kind is and which drivers run on
  it (`Claude models, straight from Anthropic. Runs on Claude Code · oh-my-pi.`), then labelled
  `Field`s with a hint each: Name (optional), Endpoint (optional unless the kind has no vendor
  default, then the hint says it joins the egress allowlist), API key (mono, a reveal toggle at
  the end of the field, the hint says it is sealed and redacted). Save is disabled until what the
  kind needs is typed; the button says what it does (`Save key`).
- **Lane rows and the editor's Runs on** use the Select: sources with the masked key underneath,
  models with the tier dot and the id, the first row being the source's default with the dot of
  the model it resolves to. The default-row label comes from the source's own list, so a key's
  "Opus 5.5" and the catalog's "Claude Opus 5.5" never sit beside each other.
- Proof: `.shots/byok-fixture.mjs` opens the editor (reads the labels and the kind line, switches
  the kind, types a key and reveals it), opens a source list and a model list over the lane rows,
  and the automation editor's Runs on list. Outputs
  `.shots/out/byok-keys-{add,source-list,model-list}-{light,dark}.png` and
  `byok-automation-editor-list-*`.

## Round: MCP servers you sign in to (2026-12-01)

Some organisations turn API tokens off, so a header token for Atlassian's Rovo server answered every
call with "You don't have permission to connect via API token". A remote server that answers with an
OAuth challenge is now a **sign-in server** (`auth: "oauth"`, detected when it is added without an
Authorization header): its row says *Sign in needed* in the attention ink with the one filled
**Sign in** button, and after the provider's consent page it reads *Signed in* (ok) with "signed in as
<email>" in the meta line and a ghost Sign out. A revoked or expired sign-in reads *Signed out* with the
reason. **Sign in to an app** pills under Code mode add Atlassian, Linear, Notion or Sentry in one click
and go straight to the provider; an app whose host is already in the list is not offered. The browser
leaves for the provider and comes back to the same page with `?signin=ok|error`, which becomes a toast
and is taken off the address. Proof: `node .shots/mcp-oauth/fixture.mjs [--dark] [--empty]`.

### Sign in by link (2026-12-01)

Some organisations allow only listed sign-in callback domains (Atlassian: "Access to this domain is
restricted"). An oauth row that isn't signed in gets a ghost link icon next to Sign in that opens
"Sign in to <name> by link". It has two numbered steps: open the sign-in in a new tab (the provider
redirects to `http://127.0.0.1:47613/mcp-oauth/callback`, which those policies let through, and the
page doesn't load), then paste that address. Finish stays disabled until the paste holds a `code=`.
Proof: `.shots/mcp-oauth/fixture.mjs` shots `bylink`, `bylink-pasted`, `bylink-done`.

### Both ways in behind one Sign in (2026-12-15)

The by-link way was a ghost link icon beside Sign in, and nobody who hit Atlassian's "Access to
this domain is restricted" page knew it existed. The row now has one **Sign in** button (reads
*Sign in again* after a revoked grant) and it opens **Sign in to <name>**, a dialog that shows both
ways as two option cards in the automation editor's grammar (`role=radiogroup`; the chosen card is
the tile with the raised edge, the other a plain surface): *On this page* (the plain redirect,
"your organisation allows this site's address") and *By link* ("works where this site's address is
blocked"). The body under the cards is the chosen way: for *On this page* two sentences, the second
naming the exact error in ink and pointing at *By link*; for *By link* the two numbered steps as
before. The footer button is the way's own verb, *Continue to <name>* or *Finish sign-in*. The way
that worked last time is remembered (`asb-mcp-signin-way`) and preselected, so the second
sign-in is one click. The "Sign in to an app" pills open the same dialog after adding the server
instead of leaving at once. Proof: `node .shots/mcp-oauth/fixture.mjs [--dark]` → shots
`choose`, `bylink`, `bylink-pasted`, `bylink-done`, `here`, `toast`; it prints the remembered way.

## Round: Jira in the thread, links as rows (2026-12-04)

The work group showed a "2 links" card: a two-column grid of outlined boxes, each with a tinted
square holding an icon. The user's verdict: it looks AI-generated, mostly because of the icon in a
coloured box. The same round asked for a proper component for Jira, since the agent now reads,
creates and moves issues through the Atlassian MCP and the result was a JSON blob in the terminal
panel.

- **Links are rows.** `AutoBlocks.tsx` LinksBlock: one row per link on the surface with hairlines
  between (`divide-y`), a bare kind glyph in muted ink (pull request, issue, commit, repository,
  docs, Jira issue, Confluence page), the ref or the author's label in ink (a bare ref in mono),
  the kind as a faint word, the host at the end, the arrow rising on hover, a 4 % wash on the row.
  No outline per link, no tile, no hue: a link is a destination, not a state. `viz-auto.ts` learns
  Atlassian: `/browse/KEY-1` is a `jira` link with the key as its ref, `/wiki/` is `confluence`.
- **One Jira component, two feeds.** `lib/viz-jira.ts` parses the ```jira fence
  (`KEY | summary | status | type | priority | assignee`, fields after the summary in any order,
  `To Do → Done` for a move, `+` for an issue the agent created, `site:` / `title:` / `sprint:` /
  `url:` headers) and the Atlassian MCP's own result shape (`issues.nodes[]`, a single issue,
  `statusCategory.key` → category); `viz/JiraBlock.tsx` draws both. `McpItem` detects a Jira
  server's result and puts the rows on the panel's dark ground (a `dark`-scoped div re-tokens the
  ink) with the raw JSON a fold away, so the tracker's answer reads as work items before the agent
  has said a word.
- **The row.** Type glyph (bare lucide: bug, bookmark for a story, square-check for a task, zap for
  an epic, corner arrow for a sub-task), the key in mono muted ink turning to foreground on hover,
  the summary in ink and truncating last, the priority as a chevron (the two high tiers in the amber
  text ink, principle 2: a fact, not a request), the assignee as an 18px initials disc with the name
  as its tooltip (the name was on the row; it ate the summary), and the status as the one toned
  chip: to do grey, in progress live blue, blocked amber, done green, an unknown status grey with
  its own word. A move reads `In Review → Deployed` with the old status faint; a created issue
  carries a small "new" chip. Foot: a tally per category with the 6px dots, created / moved
  counts, the sprint at the end; "Open in Jira" in the header when the fence names a board.
- **Left out.** Avatars from Jira (a network image per row, and the dashboard CSP forbids it),
  story points and sprint columns (a second line per row was tried in the head and rejected: one
  line, like Fleet and Autopilot), grouping by status (the chip and the tally say it).
- Proof: `node .shots/viz-jira.mjs [--dark] [--hover]` renders the MCP panel, the links card and
  the fence in one thread over Vite and prints every row; `test/viz-jira.test.ts`.
## Round: Jira rows that act (2026-12-04, round two)

The brief after the first round: "check how to make it more impressive, add more features". What
makes a list of work items impressive is not more chrome but that it does what a board does and
what the agent can do, from the row, without leaving the thread.

- **The row acts.** A ⋯ at the row's end (visible on hover and focus, always on touch) opens the
  row's menu: Open in Jira, Details, Copy key, Copy link, then a labelled group "Ask the agent to":
  Start work (→ In progress), Mark done, Reopen when it is done, Assign to me (hidden when it is
  you), Comment, Ask about it. Each item writes its sentence into the composer ("Move SPC-2474 to
  Done in Jira.") and never sends: the operator reads it, adds to it, presses send. The bridge is a
  window event (`asb:compose`), the same path the palette uses to reach the thread, so any block
  can seed the composer without a prop chain. The menu is the console's own (ui/dropdown-menu);
  on the trace panel's dark ground it portals to the page and keeps the page's scheme.
- **The row opens.** A click on the row's ground (not the link, not the ⋯) opens the issue's
  detail under it, indented to the summary: the description in muted ink clamped to six lines,
  then one faint line of facts (reported by, assigned to, updated 3h ago, due, N comments, #labels).
  Only rows that have detail open; the ⋯ menu's "Details" item is the keyboard route. Nothing on
  the detail is a tile or a box.
- **Dates are facts, in the row.** `due: 2026-12-10` in the fence (or the result's `duedate`)
  reads "due in 6d" in muted ink, "due today" or "2d overdue" in the amber text ink (principle 2:
  colour for machine state; a missed date is one), "was due 1 Dec" faint once the issue is done.
  Labels read as faint `#words` at lg widths and move into the detail when the row is open.
- **The tally filters.** Each foot tally ("2 in progress") is a press: the rows narrow to that
  category, the other tallies dim, pressing again shows all. The rows re-enter with the one row
  motion; a filter the re-emitted set no longer matches clears itself.
- **It updates in place.** A `title:` line names the fence a live slot (lib/viz-identity, the
  same rule as an activity card's title), so when the agent re-emits the list after moving an
  issue the first card changes: the status chip crossfades to the new word (keyed by the status),
  a new key slides in, the header carries "live · updated Ns ago", and the later copy folds to the
  one quiet line every live block uses.
- **Left out.** A kanban (columns of tiles: the tile rule), inline editing of a field (the agent
  acts, the operator asks; the menu writes the ask), avatars (CSP), a second line per row.
- Proof: `node .shots/viz-jira.mjs [--dark] [--menu] [--detail] [--filter] [--live]` (the ⋯ menu
  open, a row expanded, a tally pressed, the re-emitted fence updating the first card);
  `test/viz-jira.test.ts` (dates, labels, descriptions, ADF, the live-slot name).
## Round: the ticket (2026-12-04, Jira round three)

"How about one Jira ticket detailed view component." When the agent reads one issue in full (the
Atlassian MCP's getJiraIssue, or its own one-issue ```jira fence with the ticket lines), a one-row
list hid everything that mattered. The card is now the ticket (`viz/JiraTicket.tsx`).

- **Shape, top to bottom.** One faint line that says what it is (type glyph and word, the priority
  chevron and word, the project key), the status chip at the far end: the only colour on the card.
  The summary as the title (15px medium, balanced). The description as prose in muted ink, folded
  past twelve lines with a "Show more" seam. Then a borderless key-value list of the recorded facts
  (`<dl>` as the run pill's details: faint label, ink value) — assignee with the initials disc,
  reporter, due (amber only when late), sprint, labels, components, fix version, parent (mono key,
  faint summary), resolution, created, updated — and nothing for an empty one: no "—" rows. Then
  the lists the ticket owns, each a sentence-case section label over the same rows the board uses:
  subtasks (with their own ⋯, detail and status), linked issues (the relation faint before the
  key: "blocks SPC-2480", "is blocked by MDM-118"), and the comments as rows (18px initials disc,
  the author in ink, when faint, the text in muted ink clamped to four lines; the newest three, the
  rest behind "N earlier"). A foot of counts: "1 of 3 subtasks done · 2 linked issues · 2
  attachments".
- **Header.** The key in the frame's title, Open in Jira and the issue's ⋯ beside it — the same
  menu a row carries (open, copy, ask the agent to start / finish / assign / comment). No second
  toolbar, no tabs.
- **One component, two feeds.** The MCP result's fields (subtasks[], issuelinks[] with
  inward/outward, comment.comments[] as ADF, parent, components[], fixVersions[], attachment[])
  and the fence's `sub:` / `link:` / `parent:` / `comment:` / `components:` / `fix:` lines land on
  the same JiraIssue; the panel draws the ticket on its dark ground, the reply draws it on the card.
- **Live.** A one-issue fence is named by its key, so a ticket the agent reads again (after a
  comment, after a move) updates in place like a titled list.
- **Left out.** Jira's own layout (two columns with a sidebar of fields: the thread column is
  768px and the facts read better as one list), tabs for activity/history, the editor, avatars.
- Proof: `node .shots/viz-jira.mjs --ticket [--dark]` (the panel ticket from getJiraIssue and the
  fence ticket in one thread); `test/viz-jira.test.ts` (the ticket lines, the result fields, the
  one-issue rule: a bare row stays a row, a search with one hit stays a list).

## Round: the ticket comes from the data (2026-12-04, Jira round six)

"Why not make it deterministic for our product? When the user talks about a Jira task, use this
Jira task component and display all data first." Five rounds had taught the agent and the console
what to do with whatever the reply said; the ticket on screen still depended on the reply. Now it
does not: the controller reads the issue the operator named (src/jira-context.ts) and the thread
draws the full ticket under that message before the agent's first word.

- **Where it sits.** Directly under the operator message that named the key: the task bubble for
  the first turn, the follow-up bubble later, ahead of "Session started" and the work. A faint
  one-line caption under the card says where it came from and when ("Read from Jira 3 min ago"),
  in the same voice as the live-slot ages. Nothing else is added: no banner, no "context" eyebrow,
  no icon; the card is the same `JiraTicketBlock` the reply would draw.
- **Once on the page.** A reply that still writes a one-issue ```jira fence for that key, or a
  panel that still shows a getJiraIssue result for it, folds to one quiet line in the copy-row
  voice (`JiraShownRow`: mono key, summary, "· the ticket is above", an ↑ view jump), so the
  thread never carries the same ticket twice. A list fence that names the key among others is
  left as the list.
- **Nothing when there is nothing.** No signed-in Atlassian row, a key the site does not know, a
  slow server: the thread reads exactly as before. The read is bounded (8 s) so a reply never
  waits on Jira.

Proof: `node .shots/jira-context.mjs [--dark]` → `.shots/out/jira-context[-dark]-1100.png`,
`jira-context-card[-dark]-1100.png`.

## Round: the receipt card (2026-12-09)

The run receipt the controller posts on GitHub (`**Agent Sandbox receipt** · …`) is now a picture
of a console card, drawn by the sandbox's browser over the render page and published to the
repository's `asb/review-assets` branch (docs/runbook.md "The receipt is a picture too"). The card
(` ```receipt ` fence, `viz/ReceiptBlock.tsx`) borrows the activity cards' sheet whole, so nothing
new was drawn: the mono eyebrow "Agent Sandbox receipt", the run's duration as the 24px bold figure
with its unit in mono (`4:11 min`; the tokens or the files when no duration was recorded), the state
as the dotted mono chip, the agent as a chip at the right, then the recorded facts as mono rows on
the recessed stage (automation, model, tokens, files, questions, verified, reviewed with). A
headline line in faint mono only when the run did not end well. No icon, no table, no colour
beyond the state dot. 26rem wide, so the picture is 464 px with the page's padding.

Proof: `node .shots/receipt-card-shot.mjs [fence.md] [width]` → `.shots/receipt-card-{light,dark}.png`
from the local web build; live on clearingtemp pull requests from #14 on.

## Round: the schedule brief (2026-12-09)

A run scheduled from a chat used to be one line the parser cut at 500 characters; now the agent
writes a ` ```schedule ` brief and three places show it, none of them new drawings:

- **The fence in the transcript** (`viz/ScheduleBriefBlock.tsx`) is the receipt card's sheet one
  size up (34rem): the title in bold with the `when` as the mono chip at the right, the one-line
  `does` under it in muted meta, then repo / gives / needs / report as mono rows on the recessed
  stage. Below the stage the sections the run reads: steps as a numbered list (faint mono numbers,
  body text), inputs as mono name/value rows, done-when, stop-if with a faint dash. Section labels
  are the 10px uppercase mono eyebrow. No icon, no colour.
- **The card under the message** (`thread/ScheduledCard.tsx`) keeps its shape and gains one
  line, `Brief · 4 steps · 3 inputs · 1 of 3 needs missing`, that opens a tonal `bg-muted` panel
  with the same sections. The needs line is the only coloured text, and only when a need is
  missing (`text-attention-text`): it is machine state the owner can fix now (sign in, add the
  secret). Verdicts are mono `✓` / `✗` / `·` (unchecked) with the reason beside the name.
- **The seeded board**: a box the schedule starts opens with the brief's steps already on the
  plan board at the right, before the agent's first token (`AGENT_PLAN` → `⟦plan⟧` block). Nothing
  changed in `PlanBoard`; the data arrives earlier.
- **An option that needs typing** ends with `…` (`Something stricter, I'll describe it…`): the
  row reads "type it in" in faint micro, picking it opens the answer field with the label as the
  prefix, and the bare label can never be sent. The same rule removes it from the notification's
  one-tap choices (src/answer-choice.ts).

Proof: `.shots/thread-fixture.mjs done out --schedule=brief --interact=brief`, `… scheduled out`,
`… question out --typed --interact=typed`, light and dark (`.shots/brief-*.png`).

## Round: the brief on the Autopilot page (2026-12-17)

A row made from a ```schedule brief carried the whole brief in `/triggers.json` (`handoff`), but
the Autopilot page showed only its one-line columns and the editor showed the rendered task as a
mono wall. One component, `autopilot/BriefPlan.tsx`, now draws the brief the way the thread's plan
board will open it, because a box this automation starts gets exactly these steps as its board:

- **The plan first.** `PLAN  6 steps` in the board's eyebrow, one row per step with the board's
  hollow mark (nothing has run here) and the step in body text, the board's row hover. No numbers,
  no icons. At the right of the eyebrow, `from <chat title>` opens the chat the brief was written in.
- **In hand, under it.** A hairline, then `IN HAND  5 inputs · 2 needs ready · reports to this chat`
  and three columns from `lg` (goal and needs · inputs · done-when and stop-if), stacked below.
  The same sections and mono rows as the card in the chat; the verdicts stay `✓` / `✗` / `·` and a
  missing need is the only coloured line. A faint mono footer carries gives · repo · report · approval.
- **Where.** The runs page (row click) shows it under the header, full width. The editor sheet
  shows the `compact` form above the Task field: the plan, then one fold line `What it holds · …`.
  Its label hint says the task below is the brief's rendering, and switches to "saving replaces this
  brief with your text" once the task is edited, because the controller drops the handoff then.
- **The grid is untouched.** Single-line rows stay; the brief is one click away on both paths.

Proof: `node .shots/autopilot-page.mjs [--dark]` writes `autopilot-runs-brief-*.png` (1760 and 820)
and `autopilot-sheet-*.png` with the compact form; the Force-merge row carries a real brief.

## Round: the brief as a dossier (2026-12-17)

The first version above was a flat slab: an uppercase eyebrow, plain rows, three equal columns,
nothing that said what the automation is for or what happened the last time it ran. Set beside the
expensive-UI references (hyperiux vault, vanta ui, bencho, obsidian ui, beste) four things differed:
no headline outcome at the top, no figures to read at a glance, no depth between the parts, and
no trace of the real world. `autopilot/BriefPlan.tsx` was redrawn as one surface with tiles set
into it, the way the stat sheet and the receipt card are built:

- **Headline and figures.** `gives` is the title of the surface, `does` the line under it. At the
  right, the amicro figure row: steps, inputs, `needs ready` as `2/2` (attention tone only when one
  is missing) and `2h 09m until it runs`, live from `nextFire` and in ink, not blue: a countdown
  is not machine state.
- **The plan is a tile.** A `.tile` with `shadow-e1` inside the surface, the `.label` "Plan"
  (sentence case, no uppercase eyebrow) and a mono summary beside it. Every step is numbered
  `01 ..` in the stamp face with a hairline rail running through the marks, so a six-step brief
  reads as a procedure rather than a list.
- **The last run drawn onto it.** When the automation has fired, the runs page fetches that run's
  digest and `joinRun` matches its plan board to the brief's steps (by text, then by index when
  the counts agree). A done step gets the drawn check, a failed one a red check with `failed here`
  in the row, the step it stopped on `stopped here`; the tile's summary becomes
  `3 of 4 done · failed at 3 · 4m 12s` and `last run · 14 Dec, 15:55 ↗` opens the box. A live run
  keeps the blue breathing dot on its current step. If the run rewrote its board the rows stay
  hollow and one faint line says so.
- **In hand as a spec sheet.** A second tile with ruled rows: a 6.5rem label column (Goal, Needs,
  Done when, Stop if, Reports to) and the inputs as mono names beside their values, two columns
  from `lg`, one below. The editor's `compact` form keeps the plan and folds this tile behind
  `What it holds · …`.
- **Motion.** Rows settle in with a 30 ms stagger (capped at twelve), checks draw themselves,
  all of it off under reduced motion.

Proof: `node .shots/autopilot-page.mjs [--dark]`; the fired row `t-once-old-long` carries a
digest whose plan is done · done · failed · stopped and the script prints the rail geometry and
the marks it finds.

## Round: why it stopped, and continue from the step (2026-12-17)

A scheduled run that stopped used to read `done` with a bare `failed here` on one step: the
command that refused it was in the digest by name only, the run's closing words were never
delivered, and its machine was destroyed on finish with its transcript. Set beside the references
the gap was not in the drawing but in what the screen knew. The controller now keeps a stopped
brief run's copy (`src/brief-verdict.ts`, `/triggers/:id/continue.json`) and the two surfaces that
show a run draw what it knows:

- **The reason under the step.** In the dossier the failed command's output (its last 1200
  characters) sits under the step it belongs to as a mono block behind an ink hairline, the way a
  quote is set, never a red box. The row's own mark stays the one coloured thing: `failed here`
  in the stamp face. The chat card does the same with `step 3 of 4` as a red stamp and the step
  text in ink.
- **What the run said.** The run's closing message under the plan, clamped to three lines with
  a `More` that appears only when the clamp hides something (measured, not guessed by length).
- **Continue from step N.** One primary pill in the plan tile's header, beside `last run ↗`, and
  in the chat card's footer, shown only while a copy of the machine is kept. It carries the step
  number so the owner knows what will happen before pressing. `Run now` stays for starting over.
  `continued once · last run` notes a resumed run in the same mono line.

Proof: `node .shots/autopilot-page.mjs [--dark]` prints `continue` and `report` for the fired row
and presses the button (the request and the toast are logged); `node .shots/continue-card.mjs
[--dark]` does the same for the chat card under a finished thread.

## README artwork (2026-12-14)

The repository README carries the same grammar as the console, drawn as animated SVG in
`docs/assets/` by one script, `node docs/assets/build.mjs`. Edit the script, not the SVG files.

- **Four pictures, two schemes each.** `hero` (mark, wordmark, a pill cycling through where a run
  can start), `run` (one delegated thread that ticks off its plan and reaches a pull request on its own), `flow` (entry points, controller, sandbox, what comes back) and `logo` (the mark alone).
  Each is written as `-light.svg` and `-dark.svg` and the README picks one with `<picture>`, so it
  follows the reader's GitHub theme. Grounds are transparent.
- **Tokens, not new colours.** The script converts the `oklch()` values of Light and Graphite from
  `index.css`. Colour appears only as state: the live dot, the green of done, the lit face of the
  mark. The question card keeps an ink hairline (principle 1) and the sandbox tile keeps one because it
  is the isolation boundary; everything else is a surface, a tile or a pill.
- **GitHub's limits.** The files load through an `<img>`: no script, no web font, no external
  reference. Type is the system sans and mono stack, so leave slack around every label.
- **Motion.** CSS keyframes only. The resting state of every picture is its last frame, so with
  `prefers-reduced-motion` the reader still sees a complete drawing.
- **Honesty.** `run` is an illustration and the README says so under it. It shows no timings or
  benchmark figures.
- **The console recording.** `console-light.gif` and `console-dark.gif` are the real console with
  one run streamed through it by `.shots/readme-demo.mjs`: every controller route is mocked and a
  scripted log is written into `/watch.sse` step by step, so the transcript's own blocks (chart,
  test card, before → after, stat tiles, a `journey` card updating in place, table, checklist) and
  the plan board animate as they do live. 1280×800, one frame every 125 ms, about 23 s, 3 MB each.
  To retake: `npm --prefix web run dev`, then `node .shots/readme-demo.mjs` and again with
  `--dark`; each prints the ffmpeg line that builds the GIF. `--still` draws the finished thread
  page by page and lists any fence that fell back to raw code. The README carries no caption
  under it.
- **One word for the box.** The README and its artwork say "sandbox". "KVM microVM", libkrun and
  the guest kernel are named once, in the README's Security section, where the detail earns its
  place. The self-host prerequisites still list KVM because it is something to install.

## Share & export, and the public conversation page (2026-12-21)

- **One format at a time.** The ⋯ menu's three rows (Copy transcript, Export transcript, Export
  every event) became one item, **Share & export…**, opening `ShareDialog`. The first version
  stacked a row per format, each with its own nested link tile, facts line and red Turn off: three
  boxes in a box, repeated chrome, colour on a non-state. Rejected (2026-12-21). Now: a full-width
  `Segmented` picks Conversation / Markdown / JSON (an ink dot marks a format with a live link);
  under it a **preview surface** shows exactly what leaves the thread (a miniature page, or the
  file's first lines in mono, faded), with Copy and Download as pills in its footer where a file
  makes sense; then **one link field** that keeps its shape in both states: a hairline pill holding
  "Not shared" + the filled **Create link**, or the address + the filled **Copy link**. One quiet
  line under it: when the copy was taken, views, Update, Open, and an armed ghost Turn off. The
  sheet is the same height on every tab and in both states.
- **The public page** (`/s/<id>`, `pages/SharePage.tsx`) is the thread's two voices on a bare
  paper column: wordmark and a Read-only pill on top, the title in the serif, "Shared … · N
  messages", the conversation, one footnote saying it is a copy. Nothing to type into, no console
  chrome, no API calls but its own data. The opening task leads as your first bubble (`withTask`).
  Steps keep their names and arguments; tool output, thinking and memory notes are not in the copy.
  A turned-off link is one surface saying so.
- Proof: `.shots/share/` (`page-shot.mjs`, `expand-probe.mjs`, `open-sheet.js` with
  `thread-fixture.mjs --eval-file --shot-after`), both schemes, 1440 and 390.

**One-click share from the run-end pill (2026-12-21).** The Done pill carries a link icon beside Run again: one click shares ONLY the last exchange (your last message, or the question plus your answer, and what followed) and copies its URL. Kind `turn`: the same /s/ page, which then reads "one reply from a longer conversation". Each link is frozen on its exchange: the same exchange shared again returns the same link, a later one gets a new link and the old one keeps its turn. The sheet lists them under "Single replies shared" (message, time, views, copy, open, turn off). Spinner while it works, a check for 1.6 s, then a toast that names where to turn it off (⋯ → Share & export). The copy goes through `copyWhenReady` (web/src/lib/clipboard.ts): a ClipboardItem holding a promise, written inside the click, because Safari drops a `writeText` that runs after an await. Proof: `thread-fixture.mjs done --clip --eval-file=.shots/share/click-pill-share.js --shot-after`.
