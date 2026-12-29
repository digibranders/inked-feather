import type { Metadata, Viewport } from 'next';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { SITE_URL, indexingAllowed } from '@/lib/indexing';
import Engine from './Engine';

const shell = (name: string): string => readFileSync(join(process.cwd(), 'shell', name), 'utf8');

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  robots: indexingAllowed ? { index: true, follow: true } : { index: false, follow: false, nocache: true },
  title: { default: 'Inked Feather Publication', template: '%s | Inked Feather' },
  description: 'Books from Inked Feather Publication in hardcover, paperback and e-book, shipped from the warehouse nearest you.',
  icons: { icon: '/assets/logo-feather.webp', apple: '/assets/app/apple-touch-icon.png' },
  appleWebApp: { title: 'Inked Feather', statusBarStyle: 'default' },
  openGraph: { siteName: 'Inked Feather Publication', locale: 'en_IN', type: 'website' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#f4efe3',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const scripts = JSON.parse(shell('scripts.json')) as string[];
  return (
    <html lang="en-IN">
      <head>
        <base href="/" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;0,500;0,600;1,400;1,500&display=swap" rel="stylesheet" />
        <link rel="preconnect" href="https://api.fontshare.com" />
        <link href="https://api.fontshare.com/v2/css?f[]=satoshi@400,500,700&display=swap" rel="stylesheet" />
        <link rel="stylesheet" href="/css/styles.css" />
        <link rel="stylesheet" href="/css/confirm.css" />
      </head>
      <body suppressHydrationWarning>
        <div style={{ display: 'contents' }} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: shell('top.html') }} />
        <main id="main" tabIndex={-1} suppressHydrationWarning />
        <div style={{ display: 'contents' }} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: shell('bottom.html') }} />
        {children}
        <Engine scripts={scripts} />
      </body>
    </html>
  );
}
