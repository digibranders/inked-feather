import type { MetadataRoute } from 'next';

/* Lets the shop be added to a phone's home screen. iPhones only allow messages from a shop that was. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Inked Feather Publication', short_name: 'Inked Feather', id: '/', start_url: '/', scope: '/', display: 'standalone',
    background_color: '#f4efe3', theme_color: '#f4efe3',
    icons: [
      { src: '/assets/app/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/assets/app/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/assets/app/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
