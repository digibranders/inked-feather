/** @type {import('next').NextConfig} */
const indexingAllowed = process.env.ALLOW_INDEXING === 'true';

const nextConfig = {
  reactStrictMode: true,
  /* Also covers the static admin page and the images, which carry no meta tag. */
  async headers() {
    return indexingAllowed ? [] : [{ source: '/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }];
  },
  async rewrites() {
    return [
      { source: '/admin', destination: '/admin/index.html' },
      { source: '/admin/', destination: '/admin/index.html' },
    ];
  },
};

export default nextConfig;
