import { asScript, shopState } from '@/lib/server/catalogue-state';

export const dynamic = 'force-dynamic';

/* The live catalogue, loaded by the shop just after its built-in sample data. */
export async function GET(): Promise<Response> {
  const headers = { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' };
  /* With no database at all, the shop shows its built-in samples. */
  if (!process.env.DATABASE_URL) return new Response('/* No database: the built-in sample catalogue is shown. */', { headers });
  try {
    return new Response(asScript('IFServer', await shopState()), { headers });
  } catch (error) {
    /* Never fall back to the samples here: a customer would see made-up books and prices. */
    console.error('The catalogue could not be read:', error);
    return new Response('/* The catalogue is not available */', { status: 503, headers });
  }
}
