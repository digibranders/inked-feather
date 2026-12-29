import type { MetadataRoute } from 'next';
import { readCatalogue } from '@/lib/catalogue';
import { INFO_PAGES } from '@/lib/info-pages';
import { SITE_URL, indexingAllowed } from '@/lib/indexing';

export const revalidate = 600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!indexingAllowed) return [];
  const { books, authors } = await readCatalogue();
  const paths = [
    '/', '/books', '/authors',
    ...books.map((book) => `/book/${book.id}`),
    ...authors.map((author) => `/author/${author.id}`),
    ...INFO_PAGES.map((id) => `/info/${id}`),
  ];
  return paths.map((path) => ({ url: `${SITE_URL}${path}` }));
}
