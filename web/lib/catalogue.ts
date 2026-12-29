import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shopState } from './server/catalogue-state.ts';

/* What page titles, search engines and the sitemap need. From the database when there is one, else the built-in samples. */
export interface Book {
  id: string;
  title: string;
  author: string;
  genre: string;
  pages: number;
  year: number;
  blurb: string;
  isbn?: string;
  prices: { hardcover?: number; paperback?: number; ebook?: number };
  /* Editions sold on another website: printed copies and the e-book apart. */
  sales?: { print?: unknown; ebook?: unknown };
}
export interface Author {
  id: string;
  name: string;
  writes: string;
  quote: string;
}
export interface Catalogue {
  books: Book[];
  authors: Author[];
}

function samples(): Catalogue {
  const source = readFileSync(join(process.cwd(), 'public', 'js', 'data.js'), 'utf8');
  const sandbox: { exports: { BOOKS?: Book[]; AUTHORS?: Author[] } } = { exports: {} };
  new Function('module', source)(sandbox);
  const { BOOKS, AUTHORS } = sandbox.exports;
  if (!BOOKS || !AUTHORS) throw new Error('public/js/data.js did not export BOOKS and AUTHORS. Run "npm run sync".');
  return { books: BOOKS, authors: AUTHORS };
}

export const readCatalogue = async (): Promise<Catalogue> => (process.env.DATABASE_URL ? shopState() : samples());

/* The lowest price among the formats bought at our own checkout, or null when every one is sold elsewhere. */
export function priceSoldHere(book: Pick<Book, 'prices' | 'sales'>): number | null {
  const here = Object.entries(book.prices).filter(([format]) => !book.sales?.[format === 'ebook' ? 'ebook' : 'print']).map(([, price]) => price);
  return here.length ? Math.min(...here) : null;
}
