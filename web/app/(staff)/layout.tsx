import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './staff.css';

export const metadata: Metadata = {
  title: { default: 'Inked Feather staff', template: '%s · Inked Feather staff' },
  icons: { icon: '/assets/logo-feather.webp' },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#faf9f6' };

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-IN">
      <head>
        <link rel="preconnect" href="https://api.fontshare.com" />
        <link href="https://api.fontshare.com/v2/css?f[]=satoshi@400,500,700&display=swap" rel="stylesheet" />
      </head>
      <body>{children}</body>
    </html>
  );
}
