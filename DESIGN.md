# Udhaar Saathi design

Style: **hand-drawn shop notebook**. Money talk is awkward, so the app should feel friendly, like doodles on paper.

References: flat hand-drawn finance icons, spot characters and hero illustrations with cream backgrounds and loose ink lines. Use them for mood only. All artwork in the app is drawn for the app; never copy or trace the reference art.

## Principles

1. **Ink first.** Every surface and control has a visible black outline.
2. **Flat colour.** No gradients, blur or soft shadows. A shadow is a solid ink offset.
3. **Slightly wrong on purpose.** Uneven corners and fills offset from their outline.
4. **Numbers stay readable.** Decoration never competes with an amount.
5. **One primary action per area.**

## Colour

| Token | Hex | Use |
|---|---|---|
| `--paper` | `#F3EFDF` | Page background |
| `--card` | `#FFFCF2` | Cards, inputs, dialogs |
| `--ink` | `#161616` | Text, outlines, shadows |
| `--soft` | `#55524A` | Secondary text |
| `--mint` | `#46D98F` | Primary action, money received |
| `--blue` | `#8FA6FA` | Profile header, information |
| `--peach` | `#FFC08A` | Highlights, "You will get" |
| `--pink` | `#F6B5CC` | "You gave", warnings |
| `--red` | `#B3261E` | Amounts owed (text) |
| `--green` | `#0F6B40` | Amounts received (text) |

Accents are fills with ink text on top. Never use an accent as a text colour. Colour is never the only signal: amounts always carry a label such as "You'll get".

## Type

| Role | Font | Size |
|---|---|---|
| Titles, amounts, buttons | Kalam 700 (Latin and Devanagari, bundled) | 17 to 28px |
| Body, forms, messages | system-ui | 13 to 16px |

## Shape

- Outline: `2.5px solid var(--ink)`.
- Corners: `--wobble` for cards and buttons, `--wobble-alt` for every other one.
- Shadow: `3px 3px 0 var(--ink)` on things you can tap or that group content.
- Press: move 2px toward the shadow.
- Spacing steps: 4, 8, 12, 16, 24px.
- Touch targets: at least 44px for primary actions.

## Icons and doodles

- SVG symbols in `index.html`, 48 x 48 viewBox.
- 3px ink stroke, round caps and joins.
- One mint (or accent) blob behind the line, shifted 2 to 4px.
- Add dots or three short "spark" strokes, at most one detail per icon.

## Components

| Component | Rule |
|---|---|
| Totals | Two cards side by side: mint "You will give", peach "You will get" |
| Customer row | Card with round initial avatar in a rotating accent, name, last activity, amount |
| Tabs | Pills. The active pill is filled ink with cream text |
| Primary button | Mint fill |
| Secondary button | Card fill |
| Destructive button | Pink fill |
| Entry actions | Fixed bottom bar: pink "You gave", mint "You got" |
| Message bubble | Mint, outlined, aligned right |
| Empty state | Piggy bank doodle, one sentence, one button |

## Motion

Doodles should feel redrawn by hand: stepped, small and playful.

| Moment | Motion |
|---|---|
| Logo and empty state | Slow bob |
| Spark strokes, piggy tail | Stepped twinkle and wag |
| Piggy tick | Draws itself |
| Hover or tap on an icon button | One wiggle |
| Opening a page or dialog | Cards pop in, 60ms apart |
| "You gave" / "You got" saved | Coins / piggy burst, 1.2s |
| Message sent | Paper plane flies off, 1.2s |

- Animate `transform`, `opacity` and stroke offset only.
- Motion never blocks a tap and never moves an amount after it has settled.
- All of it stops under `prefers-reduced-motion`.

## Accessibility

- Keyboard focus: 3px blue outline, offset 2px.
- Icon-only controls need an `aria-label`.
- Decorative SVG is `aria-hidden`.
- Honour `prefers-reduced-motion`.
