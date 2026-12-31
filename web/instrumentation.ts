/* Errors while a page is being made. The API's own errors are reported in lib/server/http.ts. */
export async function onRequestError(error: unknown, request: { method: string; path: string }): Promise<void> {
  /* Written this way round so the build leaves the mail code out of the Edge runtime, which cannot run it. */
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { alertError } = await import('./lib/server/error-alerts.ts');
    await alertError(`${request.method} ${request.path.split('?')[0]}`, error);
  }
}
