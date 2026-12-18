import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/* The catalogue lives in the storefront's own data file, so the server and the browser read one source. */
export interface Book {
  id: string;
  title: string;
  author: string;
  genre: string;
  pages: number;
  year: number;
  blurb: string;
  prices: { hardcover?: number; paperback?: number; ebook?: number };
}

export interface Author {
  id: string;
  name: string;
  from: string;
  writes: string;
  quote: string;
  bio: string[];
}

interface Catalogue {
  BOOKS: Book[];
  AUTHORS: Author[];
}

function loadCatalogue(): Catalogue {
  const source = readFileSync(join(process.cwd(), 'public', 'js', 'data.js'), 'utf8');
  const sandbox: { exports: Partial<Catalogue> } = { exports: {} };
  new Function('module', source)(sandbox);
  const { BOOKS, AUTHORS } = sandbox.exports;
  if (!BOOKS || !AUTHORS) throw new Error('public/js/data.js did not export BOOKS and AUTHORS. Run "npm run sync".');
  return { BOOKS, AUTHORS };
}

const data = loadCatalogue();

export const books: readonly Book[] = data.BOOKS;
export const authors: readonly Author[] = data.AUTHORS;
export const bookById = (id: string): Book | undefined => books.find((book) => book.id === id);
export const authorById = (id: string): Author | undefined => authors.find((author) => author.id === id);

export const INFO_PAGES = [
  'about', 'publishing', 'faqs', 'contact', 'shipping', 'returns', 'trade', 'how-to-order', 'catalogue', 'terms', 'privacy', 'cookies',
] as const;

export function lowestPrice(book: Book): number {
  const prices = Object.values(book.prices).filter((value): value is number => typeof value === 'number');
  return Math.min(...prices);
}
