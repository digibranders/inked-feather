# Inked Feather: storefront mockup

A clickable design mockup of an online bookshop for Inked Feather Publication. Plain HTML, CSS and JavaScript, with no build step.

## Run it

```bash
createdb inked_feather
```

```bash
node dev-server.js 4173
```

Then open http://localhost:4173, or http://localhost:4173/admin/ for the admin. The first command is needed once. It needs Postgres running on this computer.

## Analytics

The store sends each page view to `/api/collect`, and the admin's Analytics page reads `/api/report`. Without Postgres the store still works and only the figures are missing.

The report needs a password. One is made on the first run and saved in `server/.env`, which is not committed.

| Setting | What it does |
|---|---|
| `ANALYTICS_PASSWORD` | Replaces the generated password |
| `DATABASE_URL` | Database name or connection address (default `inked_feather`) |
| `SAMPLE_TRAFFIC=1` | Adds made-up traffic to the report, to show the design. It is never saved |
| `TZ` | Where a day starts and ends (default `Asia/Kolkata`) |

WhatsApp and many apps send no referrer, so their visitors show as direct. To count them, share links ending in `?utm_source=whatsapp` (also `instagram`, `facebook`, `x`, `linkedin`, `google`), placed before any `#`.

Views are kept without IP addresses. The country comes from the hosting provider's header when there is one, and is otherwise guessed from the time zone.

## Test it

```bash
node --test tests/*.test.js
```

The database test makes and removes `inked_feather_test`, and is skipped without Postgres.

## What is in it

| Path | Contents |
|---|---|
| `site/` | The storefront: home, books, book pages, authors, cart, checkout, order tracking, warehouses |
| `site/js/data.js` | Sample catalogue, authors, warehouses, delivery routing and pricing |
| `server/` | Collects page views, saves them in Postgres and reports them to the admin |
| `tests/` | Tests for routing, pricing, catalogue consistency and analytics |
| `research-notes.md` | Reference sites studied and the design decisions taken from them |
| `logos/` | An early hand-drawn SVG approximation of the logo. The site uses the client's artwork in `site/assets/` |

## Before this goes anywhere near launch

- Titles, authors, bios, quotes, prices, stock, warehouses, sample pages and the offer code are all made up.
- Book covers are placeholder art drawn in code.
- Nothing is sent or charged. Checkout and the newsletter form only validate what is typed.
- Author accounts, royalty and admin dashboards are not built.
