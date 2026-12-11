# Inked Feather: research notes and design decisions

## What was studied

| Group | Sites |
|---|---|
| References you sent | Stripe Press, Thames & Hudson, Twelve Books |
| Publishers | NYRB, Fitzcarraldo, Penguin India, Hachette India, MIT Press, Phaidon |
| Indian stores and distributors | Atlantic, Bookswagon, Prakash Books, Gardners (UK), IPG (US) |
| Author platforms | Notion Press, Pothi, BookLeaf, KDP, Publisher Champ, Draft2Digital |
| Component guidance | NN/g (sticky headers, mobile navigation, bottom sheets, tables, steppers, touch targets), Material 3 navigation bar, Smashing Magazine, The Good |
| Money | Razorpay settlements, Pothi payouts, two royalty-statement explainers |

Faber and Bookshop.org blocked automated visits and were skipped.

## How a book distributor works

1. A publisher or author supplies a title. The distributor lists it by format.
2. Print stock sits in warehouses. An order routes to the warehouse that has stock and is closest to the buyer's pincode.
3. The same title sells on the own site, marketplaces (Amazon, Flipkart) and to bookshops.
4. Each sale becomes a royalty line for that title's author: gross, less discounts and returns, times the rate for that format, less TDS.
5. Authors are paid monthly above a minimum balance.

## Component decisions

| Component | Decision | Why |
|---|---|---|
| Top bar (phone) | Search, your logo lettering centred, cart. Thin ink offer strip above. Hides on scroll down, returns on scroll up. | NN/g: small, opaque, partially persistent |
| Bottom dock | Floating ink bar: Home, Books, Ship from, Orders. Current page in a paper pill. | NN/g: five at most, every one labelled |
| Menu | No hamburger on phones for the store. The dock covers it; the rest is in the footer. | Visible options beat hidden ones |
| Buy bar | Pinned above the dock on a book page: chosen format, price, one button. | The Good; the button is otherwise below the fold (Thames & Hudson, Notion Press) |
| Format picker | Three visible tiles, each with its price. Never a dropdown. | Price differences decide the format |
| Buttons | Solid ink, 52px tall, full width on phones. One solid button per view. | NN/g: 1cm minimum target |
| Book grid | Two columns, cover first, title, author, price. | Twelve Books |
| Hero | The book as a physical object with a large serif title. | Stripe Press |
| Filters | Chips in view; sort in one bottom sheet with a close button. | NN/g: one sheet, clearly dismissible |
| Cart | Drawer with quantity stepper, ships-from line, one checkout button. | Thames & Hudson drawer |
| Delivery | Pincode check beside the price, naming the warehouse and days. | Indian stores show delivery time by the price |
| Order tracking | Current status first, then a timeline with the warehouse and city. | Baymard |
| Type | Libre Caslon for titles and figures; Instrument Sans for interface. Body 17px, inputs 16px or more. | Classical paper look; no zoom on iOS inputs |
| Colour | Paper #F4EFE3, ink blue #162B52, brass #9A7B45 for rules only. | Taken from your logo and brief |

## Revisions after review

| Area | Now |
|---|---|
| Logo | Sliced from the transparent file you sent |
| Type | Body 15px, hero title about 33px, section titles 22px, fields 16px so iPhones do not zoom |
| Corners | Pill buttons and search, 14 to 24px on cards; book covers stay square-edged |
| Icons | Phosphor (MIT), drawn inline; filled on the tab bar |
| Tab bar | Frosted capsule in the iOS manner: Home, Books, Orders |
| Hero | Three books and the quill in one inset card, copy on the same 16px edge |
| Original lines above | Where they differ from this table (body size, bottom dock), this table applies |

## Scope of this mockup

Storefront only. Author accounts, royalty and admin dashboards are deferred at your request; the research on them above is kept for later.

| You asked | Where it is |
|---|---|
| Ink blue and classical paper look | Whole site |
| Where an order comes from | Pincode check, checkout and order tracking name the warehouse |
| E-book, paperback, hardcover | Format picker with its own price and stock |
| The offer card style you liked | Pop-up on the home page |
| Ideas from your 2 December concept | Look inside reader, Book of the week, delivery promises |

## Open questions for the client

1. Real titles, covers, prices and warehouse cities.
2. Is there an offer, and do you really offer cash on delivery and free replacement?
3. For later: is a "client" an author, a partner publisher, or both?

## Current design (replaces the component table where they differ)

| Reference | What was taken |
|---|---|
| Taschen | Home page order: colour slide per book, centred four-across shelf, full-width banner, three "Discover more" tiles |
| Thames & Hudson | Edge-to-edge width; hover preview on covers; footer link groups |
| Twelve Books | Small, quiet product text on desktop |
| Stripe Press | Turning pages in 3D: ten free pages, then buy |
| Aardvark | Footer: deep panel with rounded top, tilted book, mailing list, thin base strip |

Type: EB Garamond for titles and reading, Figtree for interface. Chosen after setting four pairings side by side.
Covers: eight original placeholder designs drawn in SVG, one colour world each.
