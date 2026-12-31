/** @type {import('next').NextConfig} */
const indexingAllowed = process.env.ALLOW_INDEXING === 'true';
const development = process.env.NODE_ENV !== 'production';

/* Files go straight from the browser to online storage, so the pages must be allowed to reach it. */
const storage = process.env.AWS_ENDPOINT_URL_S3 ? new URL(process.env.AWS_ENDPOINT_URL_S3) : null;
const storageHosts = storage ? `${storage.origin} https://*.${storage.host}` : '';

/* What a page may load and talk to. Anything not listed is refused by the browser, which limits what a slipped-in script can do.
   Inline scripts are allowed because Next.js writes its own into every page. */
const POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ''} https://sdk.cashfree.com`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://api.fontshare.com",
  "font-src 'self' data: https://fonts.gstatic.com https://cdn.fontshare.com",
  "img-src 'self' data: blob: https:",
  `connect-src 'self' https://*.cashfree.com ${storageHosts}${development ? ' ws:' : ''}`.trim(),
  "frame-src 'self' blob: https://*.cashfree.com",
  "worker-src 'self' blob:",
  "form-action 'self' https://*.cashfree.com",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  /* The admin's files are read from disk by app/admin, so they must travel with it to the server. */
  outputFileTracingIncludes: { '/admin/[[...path]]': ['./admin-files/**/*'] },
  /* Never packed, whatever the build thinks it needs: settings, the test inbox, uploads kept on this computer, and tests. */
  outputFileTracingExcludes: { '/*': ['./.env*', './.mail/**/*', './.files/**/*', './tests/**/*'] },
  async headers() {
    const always = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Content-Security-Policy', value: POLICY },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ...(development ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }]),
    ];
    /* Also covers the images, which carry no meta tag. */
    const hidden = { key: 'X-Robots-Tag', value: 'noindex, nofollow' };
    return [
      { source: '/:path*', headers: indexingAllowed ? always : [...always, hidden] },
      ...['/admin/:path*', '/staff/:path*', '/dev/:path*'].map((source) => ({ source, headers: [hidden] })),
    ];
  },
};

export default nextConfig;
