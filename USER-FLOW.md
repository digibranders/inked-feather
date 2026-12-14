# Inked Feather: user flow and frontend/backend contract

Frontend (this repo) owns the screens and the client state. The backend developer owns the data, the rules and the money. This page says where the line is, step by step.

## 1. The standard flow

```
Land → Browse / Search → Book page → Cart → Checkout → Pay → Confirmation → Track → After-sale
                │             │         │        │                                   │
              Filters      Reviews   Coupon   Address + pincode check          Returns, reviews
              Free pages   Wishlist  Shipping  Payment method
```

## 2. Where the mockup is today

| Step | Status | Notes |
|---|---|---|
| Browse, filter, sort, search | Built | Runs on `site/js/data.js` in memory. Needs an API. |
| Book page (formats, price, stock, delivery estimate) | Built | Delivery estimate uses the pincode → warehouse routing in `data.js`. |
| Free pages reader | Built | Three sample books have text. Real books need a sample endpoint. |
| Reviews and ratings | Built (demo data) | Static. Needs real reviews, plus a "who may review" rule. |
| Wishlist | Partial | Saved in `localStorage` only. Needs an account to follow the user. |
| Cart | Partial | In memory, lost on refresh. Needs persistence. |
| Coupon | Mock | One code, `FIRSTPAGE10`, checked in the browser. Must be checked by the server. |
| Checkout (address, shipping, payment choice) | Mock | Form and totals exist. No validation against a server, no real payment. |
| Order confirmation, order list, tracking | Mock | Orders live in memory. |
| Account, sign-in, order history | Missing | No auth at all. |
| Returns, cancellations, invoices | Missing | Policy pages only. |
| E-book download after payment | Missing | Needs signed download links. |
| Transactional email / SMS | Missing | Order placed, shipped, delivered. |

## 3. Decisions to make first

1. **Sign-in:** guest checkout plus optional account, or account required? Recommended: guest checkout with phone-number OTP, account created behind the scenes.
2. **Payments:** Razorpay (UPI, cards, netbanking, COD) is the usual choice in India.
3. **Tax:** GST on books is 0% for printed books but not for every item. Confirm what the invoice must show.
4. **Stock rule:** reserve stock when an order is placed, or only when payment succeeds?
5. **Shipping:** flat rate and free-over-₹499 as in the mockup, or carrier rates?

## 4. Contract: what the frontend asks, what the backend answers

All amounts are integers in rupees. All endpoints are JSON, under `/api`.

### Catalogue
| Call | Purpose |
|---|---|
| `GET /books?genre=&format=&author=&free=&q=&sort=&page=` | Listing and search. Returns `{ items, total }`. |
| `GET /books/:id` | One book: title, author, genre, pages, year, blurb, `prices{format}`, `stock{format}`, `cover` URL. |
| `GET /books/:id/sample` | The free pages (text). 404 if none. |
| `GET /authors`, `GET /authors/:id` | Authors and their books. |
| `GET /search/suggest?q=` | Fast suggestions for the search panel. |

### Delivery
| Call | Purpose |
|---|---|
| `GET /delivery?pincode=&bookId=&format=&qty=` | Which warehouse ships it and how many days. Returns `{ serviceable, warehouse, days }`. Replaces `route()` in `data.js`. |

### Cart
Cart lives on the server once the user has a session (guest or signed in).
| Call | Purpose |
|---|---|
| `GET /cart` | Lines with live price and stock, subtotal, shipping, discount, total. |
| `POST /cart/lines` `{ bookId, format, qty }` | Add. |
| `PATCH /cart/lines/:id` `{ qty }` / `DELETE /cart/lines/:id` | Change or remove. |
| `POST /cart/coupon` `{ code }` / `DELETE /cart/coupon` | Apply or remove. Server validates. |

The server returns the totals. The frontend never works out money on its own.

### Checkout and payment
| Call | Purpose |
|---|---|
| `POST /checkout` `{ contact, address, pincode, paymentMethod }` | Validates the cart again, reserves stock, creates an order in `pending_payment`. Returns `{ orderId, payment: { gatewayOrderId, amount } }`. |
| Gateway popup on the frontend | Pays the `gatewayOrderId`. |
| `POST /payments/verify` `{ orderId, gatewayPaymentId, signature }` | Confirms the payment. Order becomes `paid`. |
| Gateway webhook → backend | The real source of truth. The frontend result is only a hint. |

### Orders
| Call | Purpose |
|---|---|
| `GET /orders/:id` | Order, lines, address, status, parcels, tracking events. |
| `GET /orders` (signed in) | History. |
| `GET /orders/:id/invoice` | PDF. |
| `GET /orders/:id/downloads/:lineId` | Signed link for an e-book. |
| `POST /orders/:id/cancel`, `POST /orders/:id/return` | After-sale. |

Order status: `pending_payment → paid → packed → shipped → delivered`, plus `cancelled`, `return_requested`, `refunded`.

### Account
| Call | Purpose |
|---|---|
| `POST /auth/otp` `{ phone }`, `POST /auth/verify` `{ phone, code }` | Sign in. |
| `GET/PUT /me`, `GET/POST/DELETE /me/addresses` | Profile and saved addresses. |
| `GET/PUT/DELETE /me/favourites/:bookId` | Wishlist. |

### Reviews
| Call | Purpose |
|---|---|
| `GET /books/:id/reviews?rating=&sort=` | List plus the rating breakdown. |
| `POST /books/:id/reviews` | Only for people who bought it. |

## 5. What changes in the frontend

- `data.js` keeps only formatting helpers. Catalogue, routing, pricing and coupon logic move to the API.
- `state` in `ui.js` becomes a thin cache of what the API returns. Cart and orders stop being local arrays.
- Every screen gets three states: loading, error, empty. The mockup only has "ready".
- Checkout needs real validation (phone, pincode, address) and a failed-payment path.
- The cart needs a sign-in or guest-session step.

## 6. Suggested order of work

1. Catalogue read endpoints. The site can then run on real data with no other change.
2. Delivery check.
3. Cart and coupon on the server.
4. Guest checkout, then payment, then webhook. Test with the gateway's sandbox.
5. Order page, confirmation email and tracking.
6. OTP sign-in, order history, saved addresses, wishlist sync.
7. Reviews, returns, e-book downloads, invoices.

Until the API exists, keep a mock API layer in the frontend (a single `api.js` with the same function names). Then switching to the real backend is one file, not a rewrite.
