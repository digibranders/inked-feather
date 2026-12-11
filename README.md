# Inked Feather: storefront mockup

A clickable design mockup of an online bookshop for Inked Feather Publication. Plain HTML, CSS and JavaScript, with no build step.

## Run it

```bash
python3 -m http.server 4173 --bind 127.0.0.1 --directory site
```

Then open http://localhost:4173.

## Test it

```bash
node --test tests/data.test.js
```

## What is in it

| Path | Contents |
|---|---|
| `site/` | The storefront: home, books, book pages, authors, cart, checkout, order tracking, warehouses |
| `site/js/data.js` | Sample catalogue, authors, warehouses, delivery routing and pricing |
| `tests/` | Tests for routing, pricing and catalogue consistency |
| `research-notes.md` | Reference sites studied and the design decisions taken from them |
| `logos/` | An early hand-drawn SVG approximation of the logo. The site uses the client's artwork in `site/assets/` |

## Before this goes anywhere near launch

- Titles, authors, bios, quotes, prices, stock, warehouses, sample pages and the offer code are all made up.
- Book covers are placeholder art drawn in code.
- Nothing is sent or charged. Checkout and the newsletter form only validate what is typed.
- Author accounts, royalty and admin dashboards are not built.
