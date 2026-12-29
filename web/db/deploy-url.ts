/* The database a deployment prepares, or null when it should leave every database alone. Preview deployments never change one.
   Tables are changed over the direct connection when the host offers one, since a pooled one can drop session locks. */
export function deployDatabaseUrl(env: Record<string, string | undefined>): string | null {
  if (env.VERCEL_ENV !== 'production' || !env.DATABASE_URL) return null;
  return env.DATABASE_URL_UNPOOLED || env.DATABASE_URL;
}
