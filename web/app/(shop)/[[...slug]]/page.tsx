import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { priceSoldHere, readCatalogue } from '@/lib/catalogue';
import { INFO_PAGES } from '@/lib/info-pages';

interface Params {
  slug?: string[];
}

const TOP_LEVEL = new Set(['books', 'authors', 'cart', 'checkout', 'orders', 'updates', 'library', 'account', 'profile', 'order', 'cancel']);

/* The only address with three parts: /book/salt-road/reviews. */
const isReviews = (slug: readonly string[]): boolean => slug.length === 3 && slug[0] === 'book' && slug[2] === 'reviews';

/* The storefront draws the page in the browser. This file gives each address its own title,
   description and structured data, so search results and shared links show the right book. */
/* Made again after a change in the admin, and at least every ten minutes. */
export const revalidate = 600;
const catalogue = cache(readCatalogue);

export async function generateStaticParams(): Promise<Params[]> {
  const { books, authors } = await catalogue();
  return [
    { slug: [] },
    ...[...TOP_LEVEL].map((page) => ({ slug: [page] })),
    ...books.map((book) => ({ slug: ['book', book.id] })),
    ...authors.map((author) => ({ slug: ['author', author.id] })),
    ...INFO_PAGES.map((id) => ({ slug: ['info', id] })),
  ];
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug = [] } = await params;
  const [page, id] = slug;
  if (page === 'book' && id) {
    const book = (await catalogue()).books.find((b) => b.id === id);
    if (!book) return { title: 'Page not found' };
    if (isReviews(slug)) return { title: `${book.title}: ratings and reviews`, description: `What readers say about ${book.title} by ${book.author}.`, alternates: { canonical: `/book/${book.id}/reviews` } };
    return {
      title: `${book.title} by ${book.author}`,
      description: book.blurb,
      alternates: { canonical: `/book/${book.id}` },
      openGraph: { title: `${book.title} by ${book.author}`, description: book.blurb, type: 'book' },
    };
  }
  if (page === 'author' && id) {
    const author = (await catalogue()).authors.find((a) => a.id === id);
    if (!author) return { title: 'Page not found' };
    return { title: author.name, description: `${author.name}. ${author.writes}. ${author.quote}`, alternates: { canonical: `/author/${author.id}` } };
  }
  if (page === 'books') return { title: 'Books', description: 'Browse every Inked Feather title in hardcover, paperback and e-book.' };
  if (page === 'authors') return { title: 'Authors', description: 'The writers published by Inked Feather.' };
  return {};
}

export default async function Page({ params }: { params: Promise<Params> }) {
  const { slug = [] } = await params;
  const [page, id] = slug;
  if ((slug.length > 2 && !isReviews(slug)) || (page && !TOP_LEVEL.has(page) && !['book', 'author', 'info'].includes(page))) notFound();

  const { books, authors } = await catalogue();
  const book = page === 'book' ? books.find((b) => b.id === id) : undefined;
  if (page === 'book' && !book) notFound();
  if (page === 'author' && !authors.some((a) => a.id === id)) notFound();
  if (page === 'info' && !INFO_PAGES.some((name) => name === id)) notFound();
  if (!book || isReviews(slug)) return null;
  const price = priceSoldHere(book);
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Book',
    name: book.title,
    author: { '@type': 'Person', name: book.author },
    description: book.blurb,
    ...(book.isbn ? { isbn: book.isbn } : {}),
    numberOfPages: book.pages,
    datePublished: String(book.year),
    /* A book sold only on other websites is not offered as ours. */
    ...(price === null ? {} : { offers: { '@type': 'Offer', priceCurrency: 'INR', price, availability: 'https://schema.org/InStock' } }),
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />;
}
