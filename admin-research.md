# Admin dashboard: research and design rules

## What was looked at
| Reference | Used for |
|---|---|
| Linear (app mock on linear.app, measured) | About 13px UI text, 28px nav rows, weights 400 and 510, grey secondary text, hairlines instead of boxes |
| Medusa admin (medusajs.com) | Commerce layout: narrow sidebar with search and shortcut, stacked sections with thin borders, order detail as labelled rows |
| Attio (attio.com product mock) | Dense, quiet navigation; grouped sidebar; white work surface |
| Stripe, Mercury, Shopify help and developer docs | Restraint, warm off-white canvas, order lifecycle wording |
| Publisher Champ, KDP and Draft2Digital help pages | Publishing reports are about channel freshness and per-format numbers |
| Dribbble "admin dashboard", Muzli 2026 roundup, shadcn example | What to avoid |

## Rules taken from it
1. **Work first, charts second.** The first screen says what needs doing today: parcels to pack before each warehouse cut-off, low stock, returns, reviews.
2. **No grid of KPI cards with green percentage pills.** One summary strip, divided by hairlines.
3. **One type scale.** 12 / 13 / 14 / 20 / 28px. Body is 14px, weights 400, 500 and 700. Numbers are tabular and right-aligned.
4. **One grid.** 8px spacing, 24px page gutter, table cells 12px, rows 44px. Headings, table edges and buttons share the same left and right lines.
5. **Status is a small dot plus a word**, not a filled coloured pill.
6. **Colour is for meaning.** Ink blue for the primary action; amber, red and green only for state.
7. **Light surfaces.** Off-white canvas, white panels, 1px borders, shadow only on things that float.
8. **No glass, gradients, glow or emoji.**
9. **Details open in a side panel** so the list keeps its place. Ctrl/⌘ K finds anything.
