/* Gives the storefront engine real addresses (/book/salt-road) while it keeps reading "#/book/salt-road".
   The engine asks IFRoute.hash() where it is and calls IFRoute.go() to move. Both map to the URL path. */
(function (root) {
  'use strict';

  const OWN = /^\/(?!admin(\/|$)|assets\/|js\/|css\/|vendor\/|_next\/|api\/)/;

  /* The part after "?" is left out: a link from WhatsApp or Instagram adds its own, and the page is the same one. */
  const hash = () => {
    const path = root.location.pathname.replace(/\/+$/, '') || '/';
    return `#${path}`;
  };
  let last = hash();

  function announce(oldHash) {
    last = hash();
    root.dispatchEvent(new HashChangeEvent('hashchange', {
      oldURL: `${root.location.origin}/${oldHash}`,
      newURL: root.location.href,
    }));
  }

  function move(target, mode) {
    const path = String(target).replace(/^#/, '') || '/';
    const next = path.startsWith('/') ? path : `/${path}`;
    if (`#${next}` === hash()) return;
    const old = last;
    root.history[mode](root.history.state, '', next);
    announce(old);
  }

  /* Old links of the form /#/book/salt-road open the matching real address. */
  if (root.location.pathname === '/' && /^#\/./.test(root.location.hash)) {
    root.history.replaceState(root.history.state, '', `${root.location.hash.slice(1)}${root.location.search}`);
    last = hash();
  }

  root.addEventListener('popstate', () => {
    if (hash() !== last) announce(last);
  });

  root.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
    const href = link.getAttribute('href') || '';
    const path = href.startsWith('#/') ? href.slice(1) : href;
    if (!path.startsWith('/') || path.startsWith('//') || !OWN.test(path)) return;
    event.preventDefault();
    move(path, 'pushState');
  }, true);

  root.IFRoute = { hash, go: (target) => move(target, 'pushState'), replace: (target) => move(target, 'replaceState') };
}(window));
