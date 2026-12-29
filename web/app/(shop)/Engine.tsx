'use client';

import { useEffect } from 'react';

interface Props {
  scripts: readonly string[];
}

/* Loads the storefront scripts once, in order, after the page frame is on screen. */
export default function Engine({ scripts }: Props): null {
  useEffect(() => {
    const flag = '__inkedFeatherEngine';
    const host = window as unknown as Record<string, boolean>;
    if (host[flag]) return;
    host[flag] = true;

    const load = (src: string): Promise<void> => new Promise((resolve, reject) => {
      const tag = document.createElement('script');
      tag.src = `/${src}`;
      tag.async = false;
      tag.onload = () => resolve();
      tag.onerror = () => reject(new Error(`Could not load ${src}`));
      document.body.appendChild(tag);
    });

    (async () => {
      for (const src of scripts) await load(src);
    })().catch((error: unknown) => {
      console.error(error);
      host[flag] = false;
      const main = document.getElementById('main');
      if (main && !main.childElementCount) main.innerHTML = '<div class="wrap page narrow"><h1>We will be right back</h1><p>The shop could not load just now. Please wait a moment and refresh the page.</p></div>';
    });
  }, [scripts]);

  return null;
}
