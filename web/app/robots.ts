import type { MetadataRoute } from 'next';
import { SITE_URL, indexingAllowed } from '@/lib/indexing';

export default function robots(): MetadataRoute.Robots {
  if (!indexingAllowed) return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/admin', '/cart', '/checkout', '/orders', '/account', '/profile', '/library', '/updates', '/cancel', '/order/'] },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
