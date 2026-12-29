/** @type {import('next').NextConfig} */
const indexingAllowed = process.env.ALLOW_INDEXING === 'true';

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
