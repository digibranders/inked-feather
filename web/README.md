# Inked Feather on Next.js

The storefront running inside Next.js, with real addresses (`/book/salt-road`) in place of `#/book/salt-road`.

```bash
cd web
npm install
npm run dev     # http://localhost:3100
npm run build   # also checks types
```

How it works for now:

- `npm run sync` copies `../site` into `public/` and points the engine at real addresses (`scripts/sync-engine.mjs`). `../site` stays the source of truth until cutover. Never edit `public/js`, `public/css`, `public/assets`, `public/admin` or `shell/` by hand.
- `engine/route.js` lets the engine keep calling `location.hash` while the browser shows `/paths`. Old `/#/book/x` links still work.
- `app/[[...slug]]/page.tsx` gives each book, author and list page its own title, description and schema.org data. `app/sitemap.ts` and `app/robots.ts` cover search engines.
- The page body is still drawn in the browser by the engine. Moving each screen into React components, one at a time, is the next phase.
- The admin at `/admin` is only for signed-in staff. Its files are copied to `admin-files/`, outside `public/`, and `app/admin` hands them over after checking the session. Books, authors, stock, offers, pages, settings, staff, the activity log, orders, payments, returns, refunds and customer emails are saved in the database. So are customers, messages, reviews and searches, drawn by `site/admin/live-readers.js`. Reports, GST, royalties, print runs, trade orders and manuscripts are drawn by `site/admin/live-business.js`. Invoices and credit notes are made by `lib/server/invoice-make.ts`, and are never changed afterwards. Each warehouse needs its state filled in, because that decides how GST is split. `lib/server/admin-orders.ts` decides what each role sees of an order, and `site/admin/live-orders.js` draws it.
- Search engines are kept out by default: every page sends `noindex, nofollow` and `robots.txt` blocks everything. Set `ALLOW_INDEXING=true` on Vercel (and rebuild) at launch to turn on normal indexing and the sitemap. `NEXT_PUBLIC_SITE_URL` sets the address used in the sitemap and share links.

## Database and staff sign-in

First time on a computer, with Postgres running:

```bash
cp .env.example .env.local     # then fill in AUTH_SECRET
createdb inked_feather_dev
npm run db:migrate             # makes the tables
npm run db:seed                # sample books, stock and staff. Refused for any database not on this computer
```

Open `/admin`, enter `owner@inkedfeather.example`, and read the code at `/dev/mail`. That inbox exists only on this computer.

The owner can also sign in with a password when `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12 characters or more) are set. The first such sign-in adds the owner to the database, five wrong tries within 15 minutes mean a wait, and the page counts it down, and removing either setting switches it off. It still needs `DATABASE_URL` and `AUTH_SECRET`.

Customer codes and order emails arrive in the same inbox. To play the warehouse on a test order:

```bash
npm run order:move -- IF-10500 packed
npm run order:move -- IF-10500 shipped Delhivery DL12345678
npm run order:move -- IF-10500 delivered
```

It also takes `rto`, `return approved`, `return rejected <reason>`, `return received` and `refund`, and works only with a database on this computer.

| Command | What it does |
|---|---|
| `npm test` | Tests. Needs `createdb inked_feather_web_test` once. That database is emptied on every run |
| `npm run db:generate` | Writes a migration after `db/schema.ts` changes |
| `npm run staff:add -- name@example.com "Full Name" owner` | Adds a real staff member |

On Vercel, each production deployment runs `db/deploy.ts` first: it updates the tables, gets the file storage ready and, only if the database is completely empty, loads the demo books. Preview deployments never touch the database. After adding or changing a setting in Vercel, redeploy.

Without `DATABASE_URL` the shop still works and the admin stays shut. Emails cannot be sent from a live server until an email service is added.

## How saving works

- The shop loads `/catalogue.js` just after its built-in samples and replaces them with what the database holds. With no `DATABASE_URL` it shows the samples. If the database is set but cannot be reached, the shop says it will be right back. It never shows made-up prices.
- The admin sends each change to `/api/admin/...`. Every address and the permission it needs is listed in `lib/server/admin-routes.ts`. Each change and its activity record are saved together.
- Uploaded covers, photos, e-books and manuscripts are kept in `.files/` on this computer. When the four `AWS_...` settings are present they are kept in Neon's file storage instead, in a private bucket named `inked-feather-files`. Connecting Neon in Vercel adds those settings, and `db/deploy.ts` makes the bucket and tests it on each production deployment. On Vercel without them, uploads are refused.
- Vercel limits a request to 4.5 MB, so the browser sends a bigger file straight to that storage through a signed link that lasts 10 minutes (`lib/server/uploads.ts`). The server then opens the file and checks what it is before it counts. Pictures are kept near visitors by Vercel, so the storage is not asked for them on every visit.
- E-books: `lib/server/library.ts` gives a link that works for 10 minutes, and only for the signed-in account that paid. `ebook-stamp.ts` puts the buyer's name in each copy: a last page in an EPUB, a hidden line in a PDF. After the first download the customer cannot cancel that order themselves. Staff still can.
- A book's printed copies and its e-book can each be sold on another website instead: the shop shows "Buy on …", and checkout refuses that edition. A linked e-book needs no file.
- Reviews show in the shop only after staff approve them. A made-up book shows its labelled samples until its first real review.
- `/api/jobs/orders` also sends the "back in stock" emails. A live site must call it every few minutes, with `CRON_SECRET` set.
