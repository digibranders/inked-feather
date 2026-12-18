import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { authorById, bookById, books, authors, INFO_PAGES, lowestPrice } from '@/lib/catalogue';

interface Params {
  slug?: string[];
}

const TOP_LEVEL = new Set(['books', 'authors', 'cart', 'checkout', 'orders', 'library', 'account', 'profile', 'order', 'cancel']);

/* The storefront draws the page in the browser. This file gives each address its own title,
   description and structured data, so search results and shared links show the right book. */
export function generateStaticParams(): Params[] {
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
    const book = bookById(id);
    if (!book) return { title: 'Page not found' };
    return {
      title: `${book.title} by ${book.author}`,
      description: book.blurb,
      alternates: { canonical: `/book/${book.id}` },
      openGraph: { title: `${book.title} by ${book.author}`, description: book.blurb, type: 'book' },
    };
  }
  if (page === 'author' && id) {
    const author = authorById(id);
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
  if (slug.length > 2 || (page && !TOP_LEVEL.has(page) && !['book', 'author', 'info'].includes(page))) notFound();

  const book = page === 'book' && id ? bookById(id) : undefined;
  if (!book) return null;
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Book',
    name: book.title,
    author: { '@type': 'Person', name: book.author },
    description: book.blurb,
    numberOfPages: book.pages,
    datePublished: String(book.year),
    offers: { '@type': 'Offer', priceCurrency: 'INR', price: lowestPrice(book), availability: 'https://schema.org/InStock' },
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}
