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
- The admin stays a static page at `/admin`.
- Search engines are kept out by default: every page sends `noindex, nofollow` and `robots.txt` blocks everything. Set `ALLOW_INDEXING=true` on Vercel (and rebuild) at launch to turn on normal indexing and the sitemap. `NEXT_PUBLIC_SITE_URL` sets the address used in the sitemap and share links.
