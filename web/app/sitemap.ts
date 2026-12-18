import type { MetadataRoute } from 'next';
import { authors, books, INFO_PAGES } from '@/lib/catalogue';
import { SITE_URL, indexingAllowed } from '@/lib/indexing';

export default function sitemap(): MetadataRoute.Sitemap {
  if (!indexingAllowed) return [];
  const paths = [
    '/', '/books', '/authors',
    ...books.map((book) => `/book/${book.id}`),
    ...authors.map((author) => `/author/${author.id}`),
    ...INFO_PAGES.map((id) => `/info/${id}`),
  ];
  return paths.map((path) => ({ url: `${SITE_URL}${path}` }));
}
