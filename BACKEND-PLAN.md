# Inked Feather: backend plan

Written 28 December 2026.

**Progress:** phases 0 to 5 are built and tested on this computer, with a test payment page. Phase 6 (launch) is not started. Nothing is committed, pushed or live.

It builds on `USER-FLOW.md`, which lists the storefront's API calls, and adds the admin.

## 1. Where things stand

The shop and the admin look finished, but there is no shared database behind them. Everything is saved in the visitor's own browser.

- An order placed on a customer's phone never reaches the admin on your computer.
- A book added in the admin shows only in that same browser.
- Print runs, trade orders, royalties, submissions and staff changes are held in memory and go back to the samples on refresh.
- The sign-in code is always `123456`, payments are pretend, and no email or SMS is sent.
- `server/` holds a small local server: page views in Postgres, one shared password, and file uploads. It is not deployed.

What helps us: the rules are already written and tested (pricing, stock, cancelling, returns, refunds, who may review, staff permissions). They move to the server. They are not invented again.

### Two problems to close first

1. **The live admin is open.** At `/admin/index.html` anyone can enter as a sample staff member. (`/admin` itself has been a blank page since the move to Next.js.) *Fixed on this computer. The live site changes only when this is deployed.*
2. **E-book downloads are not checked.** In `server/api.js`, `GET /api/files/ebook/:id` hands the file to anyone who has the address. It must not be deployed that way. *The new server does not have that address. It gives an e-book only to the signed-in account that paid for it. The old `server/` must still not be deployed.*

## 2. What we will use

| Need | Choice | Why |
|---|---|---|
| API | Next.js route handlers in `web/app/api` | The site already runs there. No second server to look after. |
| Database | Postgres on Neon, Singapore | Neon has no India region. Singapore is the closest. API functions run in Singapore too, beside the database. |
| Database code | Drizzle, with migrations kept in git | Typed queries, and every change to the tables is recorded. |
| Files | Vercel Blob: public for covers, private for e-books | Vercel functions accept at most 4.5 MB, so files upload straight from the browser with a short-lived permit. |
| Sign-in | Our own small module, `web/lib/server/staff-auth.ts` | First planned with Better Auth, but its two-step sign-in is built around passwords and we only use codes. Ours is short and has its own tests. |
| Payments | Cashfree (chosen 30 December 2026) | UPI, cards and refunds in one place. The connection is built and tested against a stand-in; it has not yet run with real sandbox keys. |
| Email | Brevo (chosen 30 December 2026) | Order emails and sign-in codes. The connection is built and tested against a stand-in; it has not yet sent through a real account. |
| SMS | MSG91, second step | India requires DLT registration before any SMS. Email codes work until it is approved. |
| Courier | Shiprocket, with typing by hand still possible (built 30 December 2026) | Staff press "Book courier" on a packed order. Built and tested against a stand-in; Shiprocket has no test mode, so check the first real booking, especially the cash to collect. |

Two copies of everything: a **test** copy for `development` and a **live** copy for `main`. Test orders never mix with real ones.

## 3. The admin, page by page

"Browser" means the change is saved only in that browser today. "Lost" means it goes on refresh.

| Admin page | Today | What the backend must do | Phase |
|---|---|---|---|
| Sign in, Staff, Roles | Sample people, lost | Real accounts, invite by email, two-step, roles checked on every request | 1 |
| Books, CSV import | Browser | Save books and prices, drafts, import with a preview | 1 |
| Cover, backdrop, e-book, free pages | Browser, or local server | File storage, checks on type and size | 1 |
| Authors | Browser | Save authors and photos | 1 |
| Inventory | Browser | Stock per warehouse and format, with a history of every change | 1 |
| Home page, Store pages | Browser | Featured book, New this season, policy pages | 1 |
| Offers | Browser | Codes, limits, dates, one use per customer | 1 |
| Settings, Warehouses | Browser | Delivery fee, free-over amount, cut-off times, delivery zones | 1 |
| Activity log | Browser | Who changed what and when. Cannot be edited | 1 |
| Orders | Browser, plus samples | Pack, ship, deliver, cancel, returned by courier | 3 |
| Payments | Browser | Online payments, cash collected by couriers, refunds | 3 |
| Returns | Browser | Approve, reject, receive, refund | 3 |
| Notifications | Written to a list, never sent | Send real email and SMS, show failures, send again | 3 |
| Customers | Built from orders | Real customers, notes, blocking | 4 |
| Reviews | Browser | Approve or hide | 4 |
| Messages | Browser | Contact form inbox, replies by email | 4 |
| Search terms | Browser | Count searches from all visitors | 4 |
| Overview, Sales reports | From samples | Real totals from orders | 5 |
| GST report, invoices | From samples | Numbered invoices and monthly totals | 5 |
| Royalties, Your books | Lost | Contracts, statements, payouts. An author sees only their own | 5 |
| Print runs | Lost | Orders to printers, stock added on arrival | 5 |
| Trade orders | Lost | Bookshop orders, discount, stock | 5 |
| Submissions | Lost | Manuscripts sent in, with files kept private | 5 |
| Analytics | Works on the local server | Move page views to the new database | 5 |

## 4. The shop side

| Shop feature | What the backend must do | Phase |
|---|---|---|
| Books, authors, search, home | Read from the database | 1 |
| Pincode and delivery days | Pick the warehouse that has stock | 2 |
| Cart | Stays in the browser. The server prices it again at checkout and never trusts the browser's total | 2 |
| Sign in, profile, addresses, saved books | Real accounts that follow the customer to any device | 2 |
| Checkout, COD, UPI, card | Create the order, hold the stock, take the payment | 2 |
| Order page, tracking, cancel, return | Real order status | 2 and 3 |
| My library | E-book links that expire, only for the buyer | 4 |
| Reviews, contact, feedback, newsletter | Save and show in the admin | 4 |

### What a customer still misses

I used the shop on a phone as a new customer, from a shared link to an order. These are the gaps, in the order they cost sales.

| Gap found | Fix | Phase |
|---|---|---|
| Shared links with tracking tags (`?utm_source=whatsapp`, `?fbclid=`) open "Page not found" | Fixed on this computer | 0 |
| A guest who changes phone or clears the browser cannot see their order again | Done: secret link in the email, plus "Find my order" with order number and email | 2 |
| No order email. The screen says "We will notify you", but nothing is sent | Done: emails for confirmed, shipped, delivered, cancelled, refunded | 2 and 3 |
| `FIRSTPAGE10` says "first order", but works on every order | Done: checked on the server per customer. The table is ready | 2 |
| Pincode 999999, which is not real, is accepted with a delivery date | Partly done: pincodes from areas that do not exist are refused. The couriers' full list is still needed | 2 |
| A Mumbai pincode with the city "Chennai" is accepted | Done: fill city and state from the pincode | 2 |
| No state in the address, which a GST invoice needs | Done: added to the tables. Add it to the form | 2 |
| The book page shows no delivery date. The FAQ tells people to check their pincode there, but there is no box for it | Done: "Deliver to" pincode and date beside Add to cart | 2 |
| Return days, cash on delivery and secure payment are not shown near the buy button | Done: one short line under it | 2 |
| The printed price (MRP) is stored but not shown | Show MRP and the saving | 1 |
| "Out of stock" is a dead end | "Email me when it is back". The table is ready | 4 |
| Star ratings and reviews are made up | Remove them before launch. Show only real ones | 6 |
| No GST invoice to download | Invoice on the order page | 5, needed for launch |
| Staff had to keep the admin open to learn of an order | Done: emails to the shop for new orders, cancellations, returns, messages and manuscripts (addresses in Settings), and a bell in the admin | 4 |
| News about an order was only in email | Done: an Updates page with a count on the account icon | 4 |
| Customers had no messages on their phone | Done: web push for order steps, returns and refunds (`push.ts`, `push-crypto.ts`, `sw.js`, table `push_devices`). Its key comes from `AUTH_SECRET`, so changing that secret means customers turn it on again. Needs https. iPhones need the shop on the home screen | 4 |
| Nobody asked buyers for a review | Done: one email a week after delivery, sent by `/api/jobs/orders` | 4 |
| Contact details, returns, privacy and terms are placeholders | Words from the client. Cashfree checks these pages | 6 |
| An unpaid order holds its stock for ever | Done: released after 30 minutes | 2 |

## 5. Database tables

- **People:** users, sessions, addresses, favourites, staff, roles, blocked customers
- **Catalogue:** books, editions (format, price, ISBN, HSN), authors, files, sample pages
- **Stock:** warehouses, delivery zones, stock, stock movements
- **Selling:** orders, order lines, order events, payments, refunds, returns, shipments, offers, offer uses, invoices
- **Contact:** reviews, messages, feedback, newsletter, notifications sent
- **Publishing:** contracts, royalty payouts, print runs, trade orders, submissions
- **Site:** pages, home settings, settings, searches, page views, activity log

An order line keeps its own copy of the title, price and tax. Changing a book later never changes an old order.

## 6. Rules the server must hold

1. **Money:** every total is worked out on the server.
2. **Stock:** taking a copy is one locked step, so two people cannot buy the last one.
3. **Unpaid orders:** held stock is released after 30 minutes. The server does this now. A scheduled call to `/api/jobs/orders` must be set up when it goes live.
4. **Payment:** an order is paid only when Cashfree says so: our server asks it, or reads a message it has signed. The same message arriving twice changes nothing.
5. **Permissions:** checked on the server for every admin action. Hiding a button is not security.
6. **Orders are private:** order numbers can be guessed, so a guest needs their browser session or a secret link from the email.
7. **Refunds:** need the refund permission, cannot exceed what was paid, and are written to the activity log.
8. **Codes:** 5 minutes, 5 tries, 30 seconds between sends, and a daily limit per number and per address.
9. **Card details:** never touch our server. Cashfree's window collects them.

## 7. Order of work

Each phase ends with something you can open and test.

**Phase 0: Ground work** (built on this computer)
- Done: database tables, sample data, staff sign-in by emailed code, locked admin, tests, and the file that runs them on GitHub.
- Waiting for your go-ahead: committing the unsaved admin work, pushing, and creating the online test database and file storage.

**Phase 1: Admin saves for real** (built on this computer)
Inviting staff and changing roles, two-step sign-in, books, authors, files, stock, offers, home page, settings, activity log. The shop reads its books from the database.
*Done when:* you add a book in the admin on your computer and see it on your phone.

**Phase 2: Customers can order** (built on this computer, with a test payment page until the Cashfree account exists)
Sign-in codes by email, profile, addresses, saved books, delivery check, checkout with COD, then Cashfree in test mode, order emails.
*Done when:* a test order from your phone appears in the admin. *The order is saved in the database. The admin's order page shows it, and new orders appear there within a minute.*

**Phase 3: Staff can run orders** (built on this computer: packing, shipping, tracking, cancel, returns, refunds, courier cash and emails)
Pack, ship, tracking, cancel, returns, refunds, cash collection, customer notices.
*Done when:* one order goes from paid to delivered, and one goes through return and refund.

**Phase 4: After the sale** (built on this computer: library and downloads, reviews, messages, newsletter, customers and blocking, search terms, and "email me when it is back". SMS waits for DLT)
E-book library, reviews, messages, customers, search terms, SMS once DLT is approved.
*Done when:* a buyer can download their e-book and nobody else can.

**Phase 5: Publishing and reports** (built on this computer. Before launch the client must confirm the GSTIN, address, invoice wording, GST rates, royalty rates and tax deducted)
Sales, GST and invoices, royalties, print runs, trade orders, submissions, analytics.
*Done when:* the reports match a set of test orders added up by hand.

**Phase 6: Launch**
Load the real books and stock, remove every sample, security review, practise restoring a backup, live Cashfree keys, one real order and refund, then allow search engines.

The shop can launch after phases 0 to 4 with invoices added. The rest of phase 5 can follow while it is selling.

## 8. How the current code changes

- `site/js/api.js` already has the shape of a real API. The Next.js version gets a second file with the same function names that calls the server. The mock stays for tests and design work.
- **The admin is the bigger job.** It changes data in memory and then saves everything at once (`bridge.js`, `publish.js`). Each action needs its own request, plus loading and error messages.
- The tested rules in `data.js`, `api.js`, `model.js` and `business.js` move into server files with their tests.
- From `server/`, keep the file-type checks and page-view code. Replace the shared password, the `psql` program calls and the disk storage, because none of them suit Vercel.
- Books added in the admin on your computer are only in that browser. Export them with the admin's own Backup before the switch, so they can be imported.

## 9. What we need from you or the client

**Start now, because other companies must approve them**
- Cashfree account: business PAN, bank account, and finished refund, privacy, terms and contact pages
- DLT registration for SMS: business details, sender name, message wording
- A domain name, needed for email as well as the site

**Information**
- Book list, covers, e-book files, author details (the message to the publisher is already drafted)
- Real warehouses, stock counts and delivery areas
- GSTIN, registered address, invoice wording
- Return, refund and delivery policies
- Staff names, emails and roles

**For the accountant**
- GST on printed books and e-books. The code assumes 0% and 5%. Current websites disagree with each other, so do not launch on that guess.
- Royalty rates and TDS.

## 10. Decisions

| Question | My suggestion |
|---|---|
| Launch before SMS is ready? | Yes, with email codes. Add SMS when DLT is approved. |
| Allow guest checkout? | Yes, as now. E-book buyers verify their email so they can download. |
| Offer cash on delivery? | Yes, with an order limit, because refused parcels cost money. |
| Hold stock when? | At order, released after 30 minutes if unpaid. |
| One warehouse or four? | Whatever is real. The four in the site are made up. |
| Lock e-books (DRM)? | No. Put the buyer's name in the file instead. DRM costs more and annoys readers. |
| Does the shop sell other publishers' books? | Must be settled. One of the new books is from Caitanya Publishing House, which changes stock, invoices and royalties. |

## 11. Running costs to expect

- **Vercel:** you are already on Pro. File storage is billed by use.
- **Neon:** the free plan (1 GB) is enough for building. Move to a paid plan for launch.
- **Cashfree:** a fee on each payment. Confirm the current rate when the account is opened.
- **SMS, email, courier:** by use. Get quotes, since I could not confirm current SMS prices.
