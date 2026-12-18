/* Search engines stay out until the site launches. Set ALLOW_INDEXING=true on Vercel to let them in. */
export const indexingAllowed: boolean = process.env.ALLOW_INDEXING === 'true';

export const SITE_URL: string = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://inked-feather-site.vercel.app';
