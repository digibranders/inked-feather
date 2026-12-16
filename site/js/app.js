/* Routing and events. */
(function (root) {
  'use strict';
  const D = root.IFData;
  const U = root.IFUI;
  const V = root.IFViews;
  const { state } = U;
  const api = root.IFApi;

  const $ = (selector) => document.querySelector(selector);
  const main = $('#main');
  const buybar = $('#buybar');
  const tabbar = $('.tabbar');
  const chosenFormat = {};
  let cleanup = null;
  let purchaseActions = null;
  let buybarFrame = 0;

  function syncBuybar() {
    if (!purchaseActions || root.innerWidth >= 1040 || purchaseActions.querySelector('.buy-main')?.disabled) {
      buybar.classList.remove('show');
      buybar.inert = true;
      return;
    }
    const bottom = Number.parseFloat(getComputedStyle(buybar).bottom) || 0;
    const barTop = root.innerHeight - bottom - buybar.offsetHeight;
    const show = purchaseActions.getBoundingClientRect().bottom <= barTop;
    buybar.classList.toggle('show', show);
    buybar.inert = !show;
  }

  const apiMessage = (error) => (error && error.message) || 'Something went wrong. Please try again.';

  /* Pages that need data from the API load it first, so each view stays a plain function of state. */
  let routeTicket = 0;
  async function loadRoute() {
    const [page = '', id = ''] = location.hash.replace(/^#\/?/, '').split('/');
    try {
      const me = await api.auth.me();
      state.session.phone = me.phone || '';
      state.session.email = me.email || '';
      if (page === 'book' && D.bookById(id)) {
        const [feedback, gate] = await Promise.all([api.reviews.list(id), api.reviews.eligibility(id)]);
        state.feedback[id] = feedback;
        state.eligibility[id] = gate;
      }
      if (page === 'orders' || page === 'account') state.myOrders = (state.session.phone || state.session.email) ? await api.orders.list() : null;
      if (page === 'orders' || page === 'order') state.returns = await api.returns.overview();
      if (page === 'library' || page === 'account') state.library = (state.session.phone || state.session.email) ? await api.library.list() : null;
      if (page === 'orders' && state.myOrders) {
        /* Which of the books ordered can still be reviewed, so each order can offer the button. */
        const ids = [...new Set(state.myOrders.flatMap((o) => o.lines.map((l) => l.bookId)))];
        const gates = await Promise.all(ids.map((bookId) => api.reviews.eligibility(bookId)));
        ids.forEach((bookId, i) => { state.eligibility[bookId] = gates[i]; });
      }
      if (['profile', 'account', 'checkout'].includes(page)) {
        state.profile = (state.session.phone || state.session.email) ? await api.profile.get() : null;
        const saved = page === 'checkout' && state.profile && state.profile.addresses.find((a) => a.isDefault);
        if (saved) state.pincode = saved.pincode;
      }
      if (page === 'order' || page === 'cancel') {
        state.orderView = null;
        state.orderError = '';
        try {
          state.orderView = await api.orders.get(id);
          const gates = await Promise.all(state.orderView.lines.map((l) => api.reviews.eligibility(l.bookId)));
          state.orderView.lines.forEach((l, i) => { state.eligibility[l.bookId] = gates[i]; });
        } catch (error) { state.orderError = apiMessage(error); }
      }
    } catch { /* the page falls back to sample data */ }
  }

  async function navigate({ keepPlace = false } = {}) {
    const ticket = ++routeTicket;
    await loadRoute();
    if (ticket === routeTicket) render({ keepPlace });
  }

  function resolve() {
    const [page = '', id = '', section = ''] = location.hash.replace(/^#\/?/, '').split('/');
    const isReviewPage = page === 'book' && section === 'reviews';
    document.body.dataset.page = isReviewPage ? 'reviews' : page || 'home';
    const routes = {
      '': V.home, books: V.books, book: () => (isReviewPage
        ? V.reviews(id, state.reviews.rating, state.reviews.sort)
        : section ? V.notFound() : V.book(id, chosenFormat[id])),
      checkout: V.checkout, cart: V.cartPage, orders: V.orders, library: V.library, account: V.account, profile: V.profile, order: () => V.track(id), cancel: () => V.cancelPage(api.CANCEL_REASONS), info: () => V.info(id), author: () => V.author(id), authors: V.authors,
    };
    return (routes[page] || V.notFound)();
  }

  /* Quiet scroll reveal: headings, cards and the footer ease in once as they enter the screen. */
  const calm = root.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in root);
  let revealObserver = null;
  function reveal(scope, selector) {
    if (calm) return;
    const targets = [...scope.querySelectorAll(selector)];
    if (!targets.length) return;
    revealObserver = revealObserver || new IntersectionObserver((entries) => {
      const shown = entries.filter((e) => e.isIntersecting);
      shown.forEach((entry, i) => {
        const el = entry.target;
        revealObserver.unobserve(el);
        el.style.setProperty('--d', `${Math.min(i, 6) * 70}ms`);
        el.classList.add('in');
        setTimeout(() => el.classList.remove('rv', 'in'), 1100 + i * 70);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    targets.forEach((el) => {
      el.classList.add('rv');
      revealObserver.observe(el);
    });
  }
  const REVEAL = '.block-title, .grid > *, .voices > li, .tiles > *, .banner, .view-all';

  /* keepPlace: re-render in place (a format or pincode change) without jumping to the top. */
  function render({ keepPlace = false } = {}) {
    U.persist();
    if (cleanup) cleanup();
    document.body.removeAttribute('data-hero-detail');
    const view = resolve();
    const scroll = root.scrollY;
    main.innerHTML = view.html;
    document.title = view.title === 'Inked Feather Publication' ? view.title : `${view.title} | Inked Feather`;
    cleanup = view.mount ? view.mount(main) : null;
    document.querySelectorAll('[data-tab]').forEach((a) => {
      if (a.dataset.tab === view.tab) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    buybar.innerHTML = view.buyBar || '';
    purchaseActions = view.buyBar ? main.querySelector('.product-purchase-actions') : null;
    root.scrollTo(0, keepPlace ? scroll : 0);
    if (document.body.dataset.page === 'checkout') loadConfirm();
    syncBuybar();
    if (!keepPlace) reveal(main, REVEAL);
    if (freshOrder && !keepPlace) playConfirmation();
  }

  /* The animation and its library are only needed after an order, so they load on the way to one, not with every page. */
  let confirmLoading = null;
  let confirmRun = null;
  const addScript = (src) => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => { script.remove(); reject(new Error(`Could not load ${src}`)); };
    document.head.append(script);
  });
  function loadConfirm() {
    if (!confirmLoading) {
      confirmLoading = addScript('vendor/gsap.min.js?v=3.12.5')
        .then(() => addScript('js/confirm.js?v=16'))
        /* The order page is complete without the animation; try again on the next order. */
        .catch(() => { confirmLoading = null; });
    }
    return confirmLoading;
  }

  /* After a new order: the books go onto the shelf, the camera pulls through it and the page opens on "Order Confirmed". */
  async function playConfirmation() {
    const fresh = freshOrder;
    const order = state.orderView;
    const page = main.querySelector('.page');
    if (!order || order.id !== fresh.orderId || !page) return;
    await loadConfirm();
    if (freshOrder !== fresh || !page.isConnected || !root.IFConfirm) return;
    freshOrder = null;
    const asBook = (b) => ({
      id: b.id, title: b.title, author: b.author, coverHtml: U.cover(b),
      spineColor: root.IFCovers.style(b.id).spine, thickness: 34 + Math.round((b.pages || 200) / 9),
    });
    const bought = fresh.bookIds.map(D.bookById).filter(Boolean);
    if (!bought.length) return;
    /* What is already on the shelf: books from this reader's earlier orders. */
    let earlier = [];
    try {
      const orders = await api.orders.list();
      const ids = [...new Set(orders.filter((o) => o.id !== order.id).flatMap((o) => o.lines.map((l) => l.bookId)))];
      earlier = ids.filter((id) => !fresh.bookIds.includes(id)).map(D.bookById).filter(Boolean);
    } catch { /* a guest has no earlier orders to show */ }
    if (location.hash !== `#/order/${order.id}` || main.querySelector('.page') !== page) return;
    /* The confirmation sits under the page's back bar, above the heading it replaces. */
    const slot = document.createElement('div');
    slot.className = 'cf-slot';
    const bar = page.querySelector('.pg-bar');
    if (bar) bar.after(slot); else page.prepend(slot);
    const physical = order.lines.filter((l) => l.format !== 'ebook');
    const days = physical.reduce((most, l) => Math.max(most, l.days || 0), 0);
    const run = root.IFConfirm.play({
      newlyPurchasedBooks: bought.map(asBook),
      previousBooks: earlier.map(asBook),
      revealTarget: slot,
      confirmation: {
        title: 'Order Confirmed',
        copy: physical.length
          ? 'Your order has been placed successfully. We will notify you when your items are shipped.'
          : 'Your order has been placed successfully. Your download link is on its way to your email.',
        eta: physical.length && days ? `Arriving by ${U.dayText(days)}` : '',
        orderId: order.id,
        shopHref: '#/books',
        items: bought.map((b) => ({ title: b.title, meta: b.author, coverHtml: U.cover(b) })),
      },
    });
    confirmRun = run;
    if (run.timeline) page.classList.add('cf-fresh');
  }

  function updateCount() {
    U.persist();
    const count = state.cart.reduce((sum, l) => sum + l.qty, 0);
    document.querySelectorAll('[data-count]').forEach((el) => {
      el.textContent = count;
      el.hidden = count === 0;
    });
  }

  /* The top-bar heart is filled whenever at least one book is saved. */
  function fillFavHeart() {
    const filled = state.favourites.length > 0;
    document.querySelectorAll('.fav-btn').forEach((btn) => btn.classList.toggle('has-saved', filled));
  }

  function updateFavCount() {
    const count = state.favourites.length;
    fillFavHeart();
    document.querySelectorAll('[data-fav-count]').forEach((el) => {
      el.textContent = count;
      el.hidden = count === 0;
    });
  }

  const currentBookId = () => {
    const [page = '', id = ''] = location.hash.replace(/^#\/?/, '').split('/');
    return page === 'book' ? id : '';
  };

  /* On desktop and tablet the bag is a page of its own; on phones it stays a full-height sheet. */
  const bagIsPage = () => !root.matchMedia('(max-width: 719px)').matches;
  const showCart = () => {
    if (!bagIsPage()) { U.openSheet('Your cart', V.cartLines(), { full: true }); return; }
    if (location.hash === '#/cart') render({ keepPlace: true });
    else location.hash = '#/cart';
  };
  const showFavourites = () => U.openSheet('Favourites', V.favouritesLines(currentBookId(), chosenFormat));

  /* A heart leaps from the Save button in an arc and lands on the heart in the top bar.
     `onLand` runs when it arrives, or straight away when there is nothing to animate. */
  function flyToFavourites(source, onLand) {
    const target = [...document.querySelectorAll('.fav-btn')].find((el) => el.getClientRects().length);
    if (calm || !target || !source.animate) {
      onLand();
      return;
    }
    const centre = (el) => {
      const box = el.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    };
    const from = centre(source.querySelector('.icon') || source);
    const to = centre(target);
    /* The high point of the arc: above both ends, but never off the top of the screen. */
    const peak = { x: from.x + (to.x - from.x) * 0.35, y: Math.max(8, Math.min(from.y, to.y) - 90) };
    const along = (t, a, b, c) => (1 - t) ** 2 * a + 2 * (1 - t) * t * b + t ** 2 * c;
    const frames = Array.from({ length: 25 }, (_, i) => {
      const t = i / 24;
      const scale = 1 + Math.sin(t * Math.PI) * 0.9 - t * 0.2;
      return { transform: `translate(${along(t, from.x, peak.x, to.x)}px, ${along(t, from.y, peak.y, to.y)}px) translate(-50%, -50%) scale(${scale}) rotate(${Math.sin(t * Math.PI) * -18}deg)` };
    });
    const heart = document.createElement('span');
    heart.className = 'fav-flyer';
    heart.setAttribute('aria-hidden', 'true');
    heart.innerHTML = U.icon('heart');
    document.body.append(heart);
    heart.animate(frames, { duration: 750, easing: 'cubic-bezier(.45, .05, .35, 1)', fill: 'forwards' }).finished
      .catch(() => {}) /* a cancelled flight still has to land */
      .then(() => {
        heart.remove();
        onLand();
        target.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(.92)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' });
      });
  }

  /* The heart arrives: it fills first, then the number follows. */
  const FILL_BEFORE_COUNT_MS = 300;
  function landFavourite() {
    fillFavHeart();
    setTimeout(updateFavCount, FILL_BEFORE_COUNT_MS);
  }

  function toggleFav(bookId, source) {
    const idx = state.favourites.indexOf(bookId);
    if (idx >= 0) state.favourites.splice(idx, 1);
    else state.favourites.unshift(bookId);
    try { localStorage.setItem('if-favourites', JSON.stringify(state.favourites)); } catch { /* ignore */ }
    const saved = state.favourites.includes(bookId);
    /* The count changes as the heart lands, so it reads as the heart arriving. */
    if (saved && source) flyToFavourites(source, landFavourite);
    else updateFavCount();
    document.querySelectorAll(`[data-action="toggle-fav"][data-book="${bookId}"]`).forEach((btn) => {
      if (btn.classList.contains('action-pill')) {
        btn.setAttribute('aria-pressed', String(saved));
        const label = btn.querySelector('span');
        if (label) label.textContent = saved ? 'Saved' : 'Save';
      }
    });
    if ($('#sheet').open) showFavourites();
  }

  function runSearch(query, chosen = {}) {
    if (query) api.searches.record(query, root.IFSearch.countFor(query));
    Object.assign(state.filters, {
      query, genre: 'All', format: 'all',
      genres: [...(chosen.genres || [])], formats: [...(chosen.formats || [])], authors: [...(chosen.authors || [])],
      free: Boolean(chosen.free),
    });
    U.closeSheet();
    if (location.hash === '#/books') render();
    else location.hash = '#/books';
  }

  function cartChanged() {
    updateCount();
    if ($('#sheet').open) U.openSheet('Your cart', V.cartLines(), { full: true });
    if (location.hash === '#/checkout' || location.hash === '#/cart') render({ keepPlace: true });
  }

  function add(bookId, format, openCart = true) {
    const line = state.cart.find((l) => l.bookId === bookId && l.format === format);
    if (!line) state.cart.push({ bookId, format, qty: 1 });
    else if (format === 'ebook') U.toast('That e-book is already in your cart.');
    else line.qty = Math.min(10, line.qty + 1);
    updateCount();
    if (openCart && !(format === 'ebook' && line)) showAdded();
  }

  /* A green pill at the top, "Added to cart", with a button to open the cart. It goes by itself after a few seconds. */
  let addedTimer = 0;
  function showAdded() {
    const box = document.getElementById('added');
    box.innerHTML = `<span class="added-mark">${U.icon('check')}</span><span class="added-text">Added to cart</span>
      <button type="button" class="added-go" data-action="added-view">View cart</button>
      <button type="button" class="added-x" data-action="added-close" aria-label="Dismiss">${U.icon('close')}</button>`;
    box.hidden = false;
    requestAnimationFrame(() => box.classList.add('show'));
    clearTimeout(addedTimer);
    addedTimer = setTimeout(hideAdded, 5000);
  }
  function hideAdded() {
    const box = document.getElementById('added');
    clearTimeout(addedTimer);
    box.classList.remove('show');
    setTimeout(() => { if (!box.classList.contains('show')) box.hidden = true; }, 250);
  }

  const offerBox = $('#offer');
  let offerTimer = 0;

  /* Shown once per visit, and only on the home page, so it never interrupts a purchase. */
  function scheduleOffer() {
    clearTimeout(offerTimer);
    const onHome = ['', '#/', '#'].includes(location.hash);
    if (!onHome || sessionStorage.getItem('offer-seen')) return;
    offerTimer = setTimeout(() => {
      if ($('#sheet').open) return;
      offerBox.innerHTML = V.offer();
      offerBox.showModal();
      /* Focus rests on the pop-up, not on Close, so opening it draws no focus ring on the button. */
      offerBox.focus({ preventScroll: true });
      sessionStorage.setItem('offer-seen', '1');
    }, 2800);
  }

  function closeDropdowns(except) {
    document.querySelectorAll('.dropdown').forEach((box) => {
      if (box === except) return;
      box.querySelector('.dropdown-menu').hidden = true;
      box.querySelector('.dropdown-button').setAttribute('aria-expanded', 'false');
    });
  }

  function openDropdown(box) {
    closeDropdowns(box);
    box.querySelector('.dropdown-menu').hidden = false;
    box.querySelector('.dropdown-button').setAttribute('aria-expanded', 'true');
    box.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
  }

  /* Arrow keys move through an open menu; Escape returns to its button. */
  function dropdownKeys(event) {
    const box = event.target.closest?.('.dropdown');
    if (!box) return;
    const button = box.querySelector('.dropdown-button');
    const menu = box.querySelector('.dropdown-menu');
    const options = [...menu.querySelectorAll('.dropdown-option')];
    const at = options.indexOf(event.target);
    const moves = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: options.length - 1 };
    if (event.key in moves) {
      event.preventDefault();
      if (menu.hidden) openDropdown(box);
      else options[(moves[event.key] + options.length) % options.length].focus();
    } else if (event.key === 'Escape' && !menu.hidden) {
      event.preventDefault();
      closeDropdowns();
      button.focus();
    } else if (event.key === 'Tab') {
      closeDropdowns();
    }
  }
  document.addEventListener('keydown', dropdownKeys);

  /* Re-draw the sheet and the page behind it, so the count and the results stay in step. */
  function refreshFilters() {
    const body = document.querySelector('#sheet .sheet-body');
    if (location.hash.startsWith('#/books')) render({ keepPlace: true });
    if (body && $('#sheet').open) body.innerHTML = V.filterSheet();
  }

  const actions = {
    dropdown: (el) => {
      const box = el.closest('.dropdown');
      if (box.querySelector('.dropdown-menu').hidden) openDropdown(box);
      else closeDropdowns();
    },
    choose: (el) => {
      const name = el.closest('.dropdown').dataset.dropdown;
      const scope = el.closest('.dropdown').dataset.scope === 'reviews' ? state.reviews : state.filters;
      scope[name] = el.dataset.value;
      if (name === 'format') state.filters.formats = [];
      render({ keepPlace: true });
      $(`[data-dropdown="${name}"] .dropdown-button`)?.focus({ preventScroll: true });
    },
    'read-list': () => U.openSheet('Free to read', V.freeList()),
    read: (el) => {
      U.closeSheet();
      root.IFReader.open(el.dataset.book);
    },
    'toggle-free': (el) => {
      state.filters.free = !state.filters.free;
      el.setAttribute('aria-pressed', String(state.filters.free));
      $('#results').innerHTML = V.resultsHtml();
      $('#count').textContent = V.countText();
    },
    'close-reader': () => root.IFReader.close(),
    turn: (el) => root.IFReader.turn(Number(el.dataset.step)),
    'buy-from-reader': (el) => {
      root.IFReader.close();
      add(el.dataset.book, el.dataset.format);
    },
    'shelf-pick': (el) => el.closest('.shelf-hero').pick(el.dataset.book),
    'shelf-back': (el) => el.closest('.shelf-hero').back(),
    'close-offer': () => offerBox.close(),
    'take-offer': () => {
      state.coupon = D.OFFER.code;
      offerBox.close();
      location.hash = '#/books';
      U.toast(`${D.OFFER.code} applied. It comes off at checkout.`);
    },
    /* The promo code line on the bag page: try the code, keep the line open so the answer is seen, and show the new total. */
    'bag-coupon': async () => {
      const code = ($('#bag-coupon')?.value || '').trim();
      state.promoOpen = true;
      if (!code) { U.toast('Enter a promo code.'); return; }
      const quote = await api.price({ lines: U.chosen(), coupon: code });
      state.coupon = quote.coupon.status === 'applied' ? quote.coupon.code : state.coupon;
      U.toast(quote.coupon.status === 'applied' ? `${quote.coupon.code} applied.` : (quote.coupon.message || 'That discount code is not valid.'));
      cartChanged();
    },
    'bag-coupon-remove': () => { state.coupon = ''; state.promoOpen = false; cartChanged(); },
    'apply-coupon': async () => {
      const code = ($('#coupon-code')?.value || '').trim();
      if (!U.chosen().length) return;
      if (!code) {
        state.coupon = '';
      } else {
        const quote = await api.price({ lines: U.chosen(), coupon: code });
        state.coupon = quote.coupon.code;
        U.toast(quote.coupon.status === 'applied' ? `${quote.coupon.code} applied.` : (quote.coupon.message || 'That discount code is not valid.'));
      }
      U.persist();
      $('#summary').innerHTML = V.summaryHtml();
    },
    add: (el) => add(el.dataset.book, el.dataset.format),
    'buy-now': (el) => {
      add(el.dataset.book, el.dataset.format, false);
      if (!gateCheckout()) location.hash = '#/checkout';
    },
    'continue-guest': () => {
      guestOk = true;
      signin.then = '';
      U.closeSheet();
      location.hash = '#/checkout';
    },
    'go-back': (el) => {
      const form = $('[data-form="checkout"]');
      if (form && form.dataset.step === 'pay') {
        form.dataset.step = 'review';
        root.scrollTo(0, 0);
        return;
      }
      if (history.length > 1) history.back();
      else location.hash = el.dataset.fallback || '#/books';
    },
    'open-cart': showCart,
    'added-view': () => { hideAdded(); showCart(); },
    'added-close': hideAdded,
    'open-favourites': showFavourites,
    'fav-add': (el) => {
      const book = D.bookById(el.dataset.book);
      add(el.dataset.book, el.dataset.format, false);
      if (book) U.toast(`${book.title} is in your cart.`);
      showFavourites();
    },
    'toggle-fav': (el) => toggleFav(el.dataset.book, el.classList.contains('action-pill') ? el : null),
    similar: () => {
      const next = main.querySelector('.product ~ .block');
      if (next) next.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else location.hash = '#/books';
    },
    'share-book': async (el) => {
      const b = D.bookById(el.dataset.book);
      if (!b) return;
      const url = location.href;
      if (navigator.share) {
        try {
          await navigator.share({ title: `${b.title} — Inked Feather`, text: `${b.title} by ${b.author}`, url });
          return;
        } catch (err) {
          if (err?.name === 'AbortError') return;
        }
      }
      let copied = false;
      if (navigator.clipboard?.writeText) {
        try { await navigator.clipboard.writeText(url); copied = true; } catch { /* fall back */ }
      }
      if (!copied) {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
        document.body.appendChild(ta);
        ta.select();
        try { copied = document.execCommand('copy'); } catch { copied = false; }
        ta.remove();
      }
      U.toast(copied ? 'Book link copied to clipboard.' : 'Share link ready in your address bar.');
    },
    'footer-toggle': (el) => {
      const expanded = el.getAttribute('aria-expanded') === 'true';
      el.setAttribute('aria-expanded', String(!expanded));
    },
    'close-sheet': U.closeSheet,
    qty: (el) => {
      const line = state.cart[Number(el.dataset.index)];
      line.qty = Math.max(1, Math.min(10, line.qty + Number(el.dataset.delta)));
      cartChanged();
    },
    'toggle-line': (el) => {
      const line = state.cart[Number(el.dataset.index)];
      if (!line) return;
      if (el.checked) delete line.selected; else line.selected = false;
      cartChanged();
    },
    'toggle-all': (el) => {
      state.cart.forEach((l) => { if (el.checked) delete l.selected; else l.selected = false; });
      cartChanged();
    },
    remove: (el) => {
      state.cart.splice(Number(el.dataset.index), 1);
      cartChanged();
    },
    filter: (el) => {
      const { group, value } = el.dataset;
      state.filters[group] = value;
      if (group === 'genre') state.filters.genres = [];
      if (group === 'format') state.filters.formats = [];
      document.querySelectorAll(`[data-group="${group}"]`).forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.value === value)));
      $('#results').innerHTML = V.resultsHtml();
      $('#count').textContent = V.countText();
    },
    'open-filters': () => U.openSheet('Filters', V.filterSheet()),
    fchip: (el) => {
      const { group, value } = el.dataset;
      if (group === 'free') state.filters.free = !state.filters.free;
      else {
        const list = state.filters[group];
        const at = list.indexOf(value);
        if (at < 0) list.push(value); else list.splice(at, 1);
        /* the chips take over from the single-choice tabs and menu */
        if (group === 'genres') state.filters.genre = 'All';
        if (group === 'formats') state.filters.format = 'all';
      }
      refreshFilters();
    },
    'filters-clear': () => {
      Object.assign(state.filters, { genre: 'All', format: 'all', genres: [], formats: [], authors: [], free: false });
      refreshFilters();
    },
    'filters-show': () => U.closeSheet(),
    'clear-filters': (el) => {
      Object.assign(state.filters, { genre: 'All', format: 'all', genres: [], formats: [], authors: [], query: '', free: false });
      if (el.tagName !== 'A') render();
    },
    'review-filter': (el) => {
      const { rating } = el.dataset;
      state.reviews.rating = rating;
      render({ keepPlace: true });
      main.querySelector(`[data-action="review-filter"][data-rating="${rating}"]`)?.focus({ preventScroll: true });
    },
    'open-signin': (el) => {
      if (el.dataset.then !== undefined) signin.then = el.dataset.then;
      if (el.dataset.mode) signin.mode = el.dataset.mode;
      showSignIn();
    },
    'signin-mode': (el) => {
      switchSignInMode(el.closest('form'), el.dataset.mode);
    },
    'resend-code': (el) => resendCode(el),
    'sign-out': () => U.openSheet('Sign out?', V.signOutConfirm(), { popup: true }),
    'confirm-sign-out': async () => {
      U.closeSheet();
      await api.auth.signOut();
      state.session.phone = '';
      state.session.email = '';
      state.myOrders = null;
      U.toast('You are signed out.');
      await navigate({ keepPlace: true });
    },
    'edit-address': (el) => {
      state.editingAddress = el.dataset.id || 'new';
      render({ keepPlace: true });
      $('#f-address')?.focus();
    },
    'cancel-address': () => {
      state.editingAddress = null;
      render({ keepPlace: true });
    },
    'remove-address': async (el) => {
      if (!el.dataset.armed) {
        el.dataset.armed = '1';
        const label = el.querySelector('span');
        label.textContent = 'Tap again to remove';
        setTimeout(() => { delete el.dataset.armed; label.textContent = 'Remove'; }, 4000);
        return;
      }
      try {
        await api.profile.removeAddress(el.dataset.id);
        U.toast('Address removed.');
      } catch (error) { U.toast(apiMessage(error)); }
      await navigate({ keepPlace: true });
    },
    /* The seal moves to the new address in place, with no page reload. */
    'default-address': async (el) => {
      const address = state.profile?.addresses.find((a) => a.id === el.dataset.id);
      if (!address) return;
      el.disabled = true;
      try {
        state.profile = await api.profile.saveAddress({ ...address, isDefault: true });
      } catch (error) {
        el.disabled = false;
        U.toast(apiMessage(error));
        return;
      }
      const section = document.querySelector('[aria-labelledby="addresses-title"]');
      if (!section) return;
      section.outerHTML = V.addressBook(state.profile);
      if (calm) return;
      const card = document.querySelector(`.address-card[data-id="${address.id}"]`);
      card?.animate([{ backgroundColor: 'var(--paper-deep)' }, { backgroundColor: 'var(--paper)' }], { duration: 700, easing: 'ease-out' });
      card?.querySelector('.address-default')?.animate(
        [{ opacity: 0, transform: 'translateY(-6px) scale(.7)' }, { opacity: 1, transform: 'none' }],
        { duration: 420, easing: 'cubic-bezier(.22, 1, .36, 1)' },
      );
      document.querySelectorAll('.address-card').forEach((other) => {
        if (other !== card) other.querySelector('.address-links')?.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 400 });
      });
    },
    'use-address': (el) => {
      const address = state.profile?.addresses.find((a) => a.id === el.dataset.id);
      const form = el.closest('form');
      if (!address || !form) return;
      Object.entries({ address: address.line1, address2: address.line2, city: address.city, pincode: address.pincode }).forEach(([name, value]) => {
        form.elements[name].value = value;
        showError(form.elements[name], '');
      });
      form.querySelectorAll('.address-choice').forEach((choice) => choice.setAttribute('aria-pressed', String(choice === el)));
      state.pincode = address.pincode;
      $('#summary').innerHTML = V.summaryHtml();
      refreshCheckoutPhone(form);
    },
    'track-order': (el) => U.openSheet('Track order', V.trackSheet(el.dataset.order)),
    'orders-filters': () => U.openSheet('Filters', V.orderFilterSheet()),
    'orders-filter-tab': (el) => {
      $('#sheet .sheet-body').innerHTML = V.orderFilterSheet(el.dataset.tab);
    },
    'orders-filter-clear': () => {
      state.ordersFilter = { q: '', status: 'all', time: 'all' };
      const search = $('.od-search input');
      if (search) search.value = '';
      refreshOrderList();
      if ($('#sheet').open) $('#sheet .sheet-body').innerHTML = V.orderFilterSheet();
    },
    'orders-filter-done': () => U.closeSheet(),
    'toggle-offer': () => {
      state.coupon = state.coupon === D.OFFER.code ? '' : D.OFFER.code;
      showCart();
    },
    'ck-offer': async (el) => {
      const form = el.closest('form');
      if (D.discountFor(U.chosen(), state.coupon)) state.coupon = '';
      else {
        const quote = await api.price({ lines: U.chosen(), coupon: D.OFFER.code });
        if (quote.coupon.status !== 'applied') { U.toast(quote.coupon.message || 'That discount code is not valid.'); return; }
        state.coupon = quote.coupon.code;
      }
      U.persist();
      $('#summary').innerHTML = V.summaryHtml();
      refreshCheckoutPhone(form);
    },
    'ck-edit': (el) => {
      const form = el.closest('form');
      form.dataset.step = 'review';
      form.classList.add('is-editing');
      form.querySelector('.ck-fields input')?.focus();
    },
    'ck-done': (el) => {
      const form = el.closest('form');
      if (!validateDetails(form)) return;
      form.classList.remove('is-editing');
      refreshCheckoutPhone(form);
    },
    'ck-continue': (el) => {
      const form = el.closest('form');
      if (!validateDetails(form)) return;
      form.classList.remove('is-editing');
      form.dataset.step = 'pay';
      refreshCheckoutPhone(form);
      root.scrollTo(0, 0);
    },
    'return-item': (el) => {
      const order = (state.myOrders || []).find((o) => o.id === el.dataset.order) || state.orderView;
      if (order) U.openSheet('Return a book', V.returnForm(order, api.RETURN_REASONS));
    },
    'return-advance': async (el) => {
      await api.returns.advance(el.dataset.return);
      await navigate({ keepPlace: true });
    },
    'library-download': async (el) => {
      try {
        const file = await api.library.download(el.dataset.book);
        const link = document.createElement('a');
        link.href = file.dataUrl || URL.createObjectURL(new Blob([file.content], { type: file.mime }));
        link.download = file.filename;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      } catch (error) { U.toast(apiMessage(error)); }
    },
    'order-pay': (el) => {
      const order = [state.orderView, ...(state.myOrders || [])].find((x) => x && x.id === el.dataset.order);
      if (order) openPayment({ orderId: order.id, payment: { amount: order.total, method: order.payment.method } });
    },
    'pay-fail': async (el) => {
      try {
        await api.payments.gatewayCharge({ orderId: el.dataset.order, outcome: 'fail' });
      } catch (error) {
        openPayment(pendingPayment, { error: apiMessage(error) });
      }
    },
    'order-advance': async (el) => {
      await api.orders.advance(el.dataset.order);
      await navigate({ keepPlace: true });
    },
    'order-cancel': (el) => { location.hash = `#/cancel/${el.dataset.order}`; },
    'write-review': (el) => openReviewForm(el.dataset.book),
    /* The form dropdown: shows the choice on its button, keeps it in the hidden input, and closes the list. */
    'pick-field': (el) => {
      const box = el.closest('.dropdown');
      box.querySelector('input[type=hidden]').value = el.dataset.value;
      box.querySelector('.dropdown-button span').textContent = el.dataset.value;
      box.querySelectorAll('.dropdown-option').forEach((o) => o.setAttribute('aria-selected', String(o === el)));
      closeDropdowns();
      box.querySelector('.dropdown-button').focus({ preventScroll: true });
    },
    /* One topic at a time, like the chips in the filter sheet. */
    'feedback-topic': (el) => {
      const form = el.closest('form');
      form.querySelectorAll('[data-action="feedback-topic"]').forEach((c) => c.setAttribute('aria-pressed', String(c === el)));
      form.elements.topic.value = el.dataset.value;
      form.querySelector('#e-f-topic').hidden = true;
    },
    'open-feedback': () => U.openSheet('Share your feedback', V.feedbackForm(), { popup: true }),
    'open-search': () => finder.open(),
    'pick-genre': (el) => {
      Object.assign(state.filters, { genre: el.dataset.genre, format: 'all', genres: [], formats: [], authors: [], query: '' });
    },
    'pick-format': (el) => {
      Object.assign(state.filters, { format: el.dataset.format, genre: 'All', genres: [], formats: [], authors: [], query: '' });
    },
  };

  const accountToggle = $('[data-account-toggle]');
  const accountPop = $('#account-pop');
  const setAccountMenu = (open) => {
    if (open) accountPop.innerHTML = V.accountMenu();
    accountPop.hidden = !open;
    accountToggle.setAttribute('aria-expanded', String(open));
  };
  accountToggle.addEventListener('click', () => setAccountMenu(accountPop.hidden));
  $('.account-menu').addEventListener('focusout', (event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setAccountMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || accountPop.hidden) return;
    setAccountMenu(false);
    accountToggle.focus();
  });

  /* A book opened while a format is chosen (E-book, say) starts on that edition, not paperback. */
  function formatBeingBrowsed(link) {
    if (link.closest('.finder')) return finder.pickedFormat();
    if (document.body.dataset.page !== 'books') return '';
    const { formats, format } = state.filters;
    if (formats.length === 1) return formats[0];
    return !formats.length && format !== 'all' ? format : '';
  }

  document.addEventListener('click', (event) => {
    const sheet = $('#sheet');
    const bookLink = event.target.closest('a[href^="#/book/"]');
    if (bookLink) {
      const id = bookLink.getAttribute('href').split('/')[2];
      const picked = formatBeingBrowsed(bookLink);
      if (picked && D.bookById(id) && D.bookById(id).prices[picked]) chosenFormat[id] = picked;
    }
    if (!event.target.closest('.account-menu')) setAccountMenu(false);
    else if (event.target.closest('#account-pop a, #account-pop [data-action]')) {
      /* Close first, so a pop-up opened from here hands focus back to the icon. */
      setAccountMenu(false);
      accountToggle.focus();
    }
    const homeTab = event.target.closest('.tabbar [data-tab="home"]');
    if (homeTab && homeTab.getAttribute('href') === location.hash) {
      const hero = main.querySelector('.shelf-hero');
      if (hero?.dataset.view === 'detail') hero.back();
      else render();
      return;
    }
    const toCheckout = event.target.closest('a[href="#/checkout"]');
    if (toCheckout && gateCheckout()) { event.preventDefault(); return undefined; }
    if (!event.target.closest('.dropdown')) closeDropdowns();
    if (event.target === offerBox) return offerBox.close();
    if (event.target === sheet) return U.closeSheet(); // tap on the dimmed backdrop
    if (event.target.closest('#sheet a[href]')) U.closeSheet();
    const el = event.target.closest('[data-action]');
    if (el && el.tagName !== 'INPUT') actions[el.dataset.action]?.(el);
    if (el?.tagName === 'A' && el.getAttribute('href') === location.hash) render();
    return undefined;
  });

  document.addEventListener('change', (event) => {
    const el = event.target;
    if (el.dataset.action !== 'format') return;
    const bookId = el.dataset.book;
    const format = el.value;
    chosenFormat[bookId] = format;
    const b = D.bookById(bookId);
    if (!b) return;
    const soldOut = format !== 'ebook' && D.totalStock(b, format) === 0;
    const note = main.querySelector('.format-note');
    if (note) note.textContent = D.FORMATS[format].note;
    const ebookInfo = main.querySelector('.ebook-info');
    if (ebookInfo) ebookInfo.hidden = format !== 'ebook';
    const buyMain = main.querySelector('.buy-main');
    if (buyMain) {
      buyMain.dataset.format = format;
      buyMain.disabled = soldOut;
      buyMain.textContent = soldOut ? 'Out of stock' : `Add to cart ${U.money(b.prices[format])}`;
    }
    buybar.querySelectorAll('[data-format]').forEach((btn) => { btn.dataset.format = format; });
    syncBuybar();
    const track = main.querySelector('.stage-track');
    if (track) {
      const slides = [...track.querySelectorAll('.stage-slide')];
      const targetIdx = format === 'ebook' ? slides.findIndex((s) => s.dataset.slideKind === 'ebook') : 0;
      if (targetIdx >= 0) track.scrollTo({ left: targetIdx * track.clientWidth, behavior: 'smooth' });
    }
  });

  /* The orders list redraws in place, so the search box keeps focus while typing. */
  function refreshOrderList() {
    const list = $('.od-list');
    if (list) list.innerHTML = V.orderCards();
    const filter = $('.od-filter');
    if (filter) {
      filter.querySelector('b')?.remove();
      if (V.filterCount()) filter.insertAdjacentHTML('beforeend', `<b>${V.filterCount()}</b>`);
    }
  }

  document.addEventListener('input', (event) => {
    const el = event.target;
    if (el.id === 'si-phone') {
      const digits = el.value.replace(/\D/g, '').replace(/^91(?=\d{10})/, '').slice(0, 10);
      el.value = digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits;
      return;
    }
    if (el.id === 'si-code') {
      el.value = el.value.replace(/\D/g, '').slice(0, 6);
      paintOtp(el.form);
      if (el.value.length === 6) el.form.requestSubmit();
      return;
    }
    if (el.matches('.od-search input')) {
      (state.ordersFilter = state.ordersFilter || { q: '', status: 'all', time: 'all' }).q = el.value;
      refreshOrderList();
      return;
    }
    if (el.dataset.action === 'checkout-pin' && D.isPincode(el.value)) {
      state.pincode = el.value;
      $('#summary').innerHTML = V.summaryHtml();
      const extra = $('.ck-extra');
      if (extra) extra.innerHTML = V.checkoutExtras();
    }
  });

  document.addEventListener('change', (event) => {
    const el = event.target;
    if (el.dataset.action === 'toggle-line' || el.dataset.action === 'toggle-all') {
      actions[el.dataset.action](el);
      return;
    }
    if (el.dataset.action === 'review-sort') {
      state.reviews.sort = el.value;
      render({ keepPlace: true });
      main.querySelector('[data-action="review-sort"]')?.focus({ preventScroll: true });
      return;
    }
    if (el.dataset.action === 'orders-filter-set') {
      state.ordersFilter[el.dataset.group] = el.value;
      refreshOrderList();
      return;
    }
    if (el.name === 'payment') {
      const fields = document.querySelector('.payment-fields');
      if (fields) fields.hidden = el.value !== 'Card';
    }
  });

  function showError(input, message) {
    const error = input.closest('.field').querySelector('.field-error');
    error.textContent = message;
    error.hidden = !message;
    input.setAttribute('aria-invalid', String(Boolean(message)));
  }

  function subscribe(form) {
    const input = form.elements.email;
    const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.value.trim());
    showError(input, ok ? '' : 'Enter an email such as name@example.com.');
    if (!ok) return input.focus();
    form.reset();
    return U.toast('This is a mockup, so nothing was sent.');
  }

  const clearError = (input) => showError(input, '');

  /* ---- checkout and payment ---- */
  let pendingPayment = null;
  /* Signing in is by mobile number only, so a remembered email choice is ignored. */
  const savedMode = () => 'phone';
  let signin = { then: '', mode: savedMode(), phone: '', email: '', demoCode: '' };
  /* Checkout asks for an account first. Someone who chooses "Continue as guest" is let through for the rest of the visit. */
  let guestOk = false;
  const hasAccount = () => Boolean(state.session.phone || state.session.email);
  function gateCheckout() {
    if (hasAccount() || guestOk) return false;
    U.closeSheet();
    signin.then = 'checkout';
    showSignIn();
    return true;
  }

  document.getElementById('sheet').addEventListener('close', () => { signin.then = ''; });

  /* Phones: a bottom sheet follows the finger when its top is dragged down, and closes if pulled far or flicked. */
  (function dragToClose(sheet) {
    let drag = null;
    let dragged = false;
    const phoneSheet = () => root.innerWidth < 720 && !sheet.classList.contains('is-popup') && !sheet.classList.contains('is-full');
    const settle = () => { sheet.style.transition = ''; sheet.style.translate = ''; };
    sheet.addEventListener('pointerdown', (event) => {
      dragged = false;
      if (!event.isPrimary || !phoneSheet() || !event.target.closest('.sheet-head') || event.target.closest('button, a, input')) return;
      drag = { id: event.pointerId, from: event.clientY, at: performance.now(), dy: 0 };
      sheet.setPointerCapture(event.pointerId);
      sheet.style.transition = 'none';
    });
    sheet.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      drag.dy = Math.max(0, event.clientY - drag.from);
      if (drag.dy > 4) dragged = true;
      sheet.style.translate = `0 ${drag.dy}px`;
    });
    const release = (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const { dy, at } = drag;
      drag = null;
      sheet.style.transition = '';
      const flicked = dy > 56 && dy / (performance.now() - at) > 0.6;
      if (event.type === 'pointerup' && (dy > Math.min(120, sheet.offsetHeight / 3) || flicked)) {
        /* Carry on downwards from where the finger let go, then close. */
        sheet.style.translate = `0 ${sheet.offsetHeight}px`;
        setTimeout(() => { U.closeSheet(); setTimeout(settle, 250); }, 200);
      } else settle();
    };
    sheet.addEventListener('pointerup', release);
    sheet.addEventListener('pointercancel', release);
    /* The click that ends a drag lands on the sheet itself, which would read as a tap outside it. */
    sheet.addEventListener('click', (event) => {
      if (!dragged) return;
      dragged = false;
      event.stopPropagation();
    }, true);
  })(document.getElementById('sheet'));

  function showSignIn() {
    U.openSheet('Sign in', V.signInHtml({ mode: signin.mode, guest: signin.then === 'checkout' }), { popup: true });
    focusSignInField();
  }

  /* On touch screens the keyboard waits for a tap on the field, so the panel does not jump. */
  function focusSignInField() {
    if (!root.matchMedia('(pointer: fine)').matches) return;
    $(signin.mode === 'email' ? '#si-email' : '#si-phone')?.focus();
  }

  function switchSignInMode(form, mode) {
    signin.mode = mode;
    try { localStorage.setItem('if-signin-mode', mode); } catch { /* the choice is only a convenience */ }
    form.dataset.mode = mode;
    form.querySelectorAll('.signin-tab').forEach((tab) => tab.setAttribute('aria-selected', String(tab.dataset.mode === mode)));
    form.querySelectorAll('[data-signin-field]').forEach((field) => { field.hidden = field.dataset.signinField !== mode; });
    focusSignInField();
  }

  function openPayment(placed, options = {}) {
    pendingPayment = placed;
    U.openSheet('Pay securely', V.paymentHtml(placed, options));
    $('#sheet input')?.focus();
  }

  /* The order that was just placed, so the confirmation can play once its page is on screen. */
  let freshOrder = null;

  function finishOrder(orderId) {
    freshOrder = { orderId, bookIds: [...new Set(U.chosen().map((l) => l.bookId))] };
    loadConfirm();
    state.cart = state.cart.filter((l) => l.selected === false);
    state.cart.forEach((l) => delete l.selected);
    state.coupon = '';
    updateCount();
    U.closeSheet();
    if (location.hash === `#/order/${orderId}`) navigate();
    else location.hash = `#/order/${orderId}`;
  }

  const phoneWidth = () => root.matchMedia('(max-width: 719px)').matches;

  /* Checks the contact and address fields, shows what is wrong beside each, and returns the values, or null. */
  function validateDetails(form) {
    const checks = {
      name: [(v) => v.length > 1, 'Enter your name.'],
      email: [(v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter an email such as name@example.com.'],
      phone: [(v) => Boolean(api.normalisePhone(v)), 'Enter a 10-digit Indian mobile number.'],
      address: [(v) => v.length > 5, 'Enter your house, street and area.'],
      city: [(v) => v.length > 1, 'Enter your city.'],
      pincode: [D.isPincode, 'Enter a 6-digit pincode.'],
    };
    const values = {};
    let firstBad = null;
    for (const [name, [valid, message]] of Object.entries(checks)) {
      const input = form.elements[name];
      if (!input) continue;
      values[name] = input.value.trim();
      const ok = valid(values[name]);
      showError(input, ok ? '' : message);
      if (!ok) firstBad = firstBad || input;
    }
    if (firstBad) {
      /* On a phone the fields are tucked away until Change is pressed. */
      form.classList.add('is-editing');
      form.dataset.step = 'review';
      firstBad.focus();
      return null;
    }
    if (values.pincode) state.pincode = values.pincode;
    return values;
  }

  /* Phone checkout: the address box and the delivery and price details follow the fields. */
  function refreshCheckoutPhone(form) {
    const physical = Boolean(form.elements.address);
    const read = (name) => (form.elements[name] ? form.elements[name].value.trim() : '');
    const values = { name: read('name'), email: read('email'), phone: read('phone'), address: read('address'), address2: read('address2'), city: read('city'), pincode: read('pincode') };
    form.querySelector('.ck-body').innerHTML = V.addressBox(values, physical);
    const change = form.querySelector('.ck-change');
    const adding = Boolean(form.querySelector('.ck-empty'));
    change.innerHTML = U.editGlyph(adding);
    change.setAttribute('aria-label', `${adding ? 'Add' : 'Change'} ${physical ? 'delivery address' : 'your details'}`);
    const extra = form.querySelector('.ck-extra');
    if (extra) extra.innerHTML = V.checkoutExtras();
    refreshPayStep(form);
  }

  /* The offer and the total on the payment step follow the pincode and the code. */
  function refreshPayStep(form) {
    form.querySelector('.pay-offer').innerHTML = V.payOffer();
    form.querySelector('.pay-bar').innerHTML = V.payBar();
    form.querySelector('.ck-bar-total strong').textContent = form.querySelector('.pay-total b').textContent;
  }

  async function placeOrder(form) {
    if (phoneWidth() && form.dataset.step === 'review') {
      actions['ck-continue']({ closest: () => form });
      return;
    }
    const values = validateDetails(form);
    if (!values) return;
    /* Phones pay from the chosen option's own button; wider screens use the one below the form. */
    const submits = [...form.querySelectorAll('.checkout-submit, .pay-now')];
    const labels = submits.map((button) => button.textContent);
    submits.forEach((button) => { button.disabled = true; button.textContent = 'Placing your order…'; });
    try {
      const placed = await api.checkout({
        lines: U.chosen().map(({ bookId, format, qty }) => ({ bookId, format, qty })),
        coupon: state.coupon,
        contact: { name: values.name, email: values.email, phone: values.phone },
        address: { line1: values.address || '', line2: form.elements.address2 ? form.elements.address2.value : '', city: values.city || '', pincode: values.pincode || '' },
        paymentMethod: form.elements.payment.value,
      });
      if (form.elements.remember?.checked) {
        await api.profile.remember({
          name: values.name, email: values.email, phone: values.phone,
          address: values.address ? { line1: values.address, line2: form.elements.address2.value, city: values.city, pincode: values.pincode } : null,
        }).catch(() => U.toast('Your order is placed, but we could not save these details.'));
      }
      if (placed.payment) openPayment(placed); else finishOrder(placed.orderId);
    } catch (error) {
      const fields = (error && error.fields) || {};
      let first = null;
      Object.entries(fields).forEach(([name, message]) => {
        const input = form.elements[name];
        if (input && input.closest('.field')) {
          showError(input, message);
          first = first || input;
        } else if (name === 'payment') {
          const note = $('#e-payment');
          if (note) { note.textContent = message; note.hidden = false; }
        }
      });
      if (first) first.focus(); else U.toast(apiMessage(error));
    } finally {
      submits.forEach((button, i) => { button.disabled = false; button.textContent = labels[i]; });
    }
  }

  async function payNow(form) {
    const checks = form.elements.upi
      ? { upi: [(v) => /^[\w.-]{2,}@[a-z]{2,}$/i.test(v), 'Enter a UPI ID such as name@bank.'] }
      : {
        card: [(v) => /^\d{13,19}$/.test(v.replace(/\s/g, '')), 'Enter the card number.'],
        expiry: [(v) => /^(0[1-9]|1[0-2])\/\d{2}$/.test(v), 'Use MM/YY.'],
        cvv: [(v) => /^\d{3,4}$/.test(v), 'Enter the 3 or 4 digit code.'],
      };
    let bad = null;
    for (const [name, [valid, message]] of Object.entries(checks)) {
      const input = form.elements[name];
      const ok = valid(input.value.trim());
      showError(input, ok ? '' : message);
      if (!ok) bad = bad || input;
    }
    if (bad) { bad.focus(); return; }
    const orderId = form.dataset.order;
    const button = form.querySelector('.gateway-pay');
    button.disabled = true;
    button.textContent = 'Paying…';
    try {
      const charge = await api.payments.gatewayCharge({ orderId });
      await api.payments.verify(charge);
      finishOrder(orderId);
    } catch (error) {
      openPayment(pendingPayment, { error: apiMessage(error) });
    }
  }

  /* ---- profile ---- */
  /* Sends a profile form, shows what the server refused beside each field, then redraws the page. */
  async function submitProfileForm(form, send, done) {
    const button = form.querySelector('button[type=submit]');
    const inputs = [...form.querySelectorAll('.field input')];
    inputs.forEach(clearError);
    button.disabled = true;
    try {
      await send(Object.fromEntries(inputs.map((input) => [input.name, input.value.trim()])));
      state.editingAddress = null;
      await navigate({ keepPlace: true });
      U.toast(done);
    } catch (error) {
      button.disabled = false;
      const fields = (error && error.fields) || {};
      const bad = inputs.filter((input) => fields[input.name]);
      bad.forEach((input) => showError(input, fields[input.name]));
      if (bad.length) bad[0].focus(); else U.toast(apiMessage(error));
    }
  }

  const saveProfile = (form) => submitProfileForm(form, (values) => api.profile.update(values), 'Profile saved.');
  const saveAddress = (form) => submitProfileForm(form, (values) => api.profile.saveAddress({
    id: form.dataset.id || undefined, line1: values.address, line2: values.address2, city: values.city,
    pincode: values.pincode, isDefault: form.elements.isDefault.checked,
  }), 'Address saved.');

  /* ---- returns ---- */
  async function postReturn(form) {
    const button = form.querySelector('button[type=submit]');
    const reason = (form.querySelector('input[name=reason]:checked') || {}).value || '';
    button.disabled = true;
    ['#e-ret-reason', '#e-ret-note'].forEach((id) => { const note = $(id); if (note) note.hidden = true; });
    try {
      await api.returns.request({ orderId: form.dataset.order, bookId: form.elements.book.value, reason, note: form.elements.note.value });
      U.closeSheet();
      await navigate({ keepPlace: true });
      U.toast('Return requested. We will email you the next steps.');
    } catch (error) {
      button.disabled = false;
      const fields = (error && error.fields) || {};
      Object.entries(fields).forEach(([name, message]) => {
        const note = $(`#e-ret-${name}`);
        if (note) { note.textContent = message; note.hidden = false; }
      });
      if (!Object.keys(fields).length) U.toast(apiMessage(error));
    }
  }

  /* Picking a reason clears the "Choose a reason" message straight away. */
  document.addEventListener('change', (event) => {
    if (event.target.matches('[data-form="cancel"] input[name=reason]')) $('#e-cx-reason').hidden = true;
  });

  async function postCancel(form) {
    const button = form.querySelector('button[type=submit]');
    const show = (name, message) => {
      const note = $(`#e-cx-${name}`);
      if (note) { note.textContent = message; note.hidden = !message; }
      return note;
    };
    const reason = (form.querySelector('input[name=reason]:checked') || {}).value || '';
    show('reason', '');
    show('note', '');
    if (!reason) {
      show('reason', 'Choose a reason.').scrollIntoView({ block: 'center' });
      return;
    }
    button.disabled = true;
    try {
      const cancelled = await api.orders.cancel(form.dataset.order, { reason, note: form.elements.note.value });
      /* Replace, so Back does not return to a cancel form for an order that is already cancelled. */
      if (cameFrom === '#/orders') history.back();
      else location.replace('#/orders');
      U.toast(cancelled.refundOwed ? `Your order is cancelled. ${U.money(cancelled.refundOwed)} will go back to your original payment method.` : 'Your order is cancelled.');
    } catch (error) {
      button.disabled = false;
      const fields = (error && error.fields) || {};
      Object.entries(fields).forEach(([name, message]) => show(name, message));
      if (!Object.keys(fields).length) U.toast(apiMessage(error));
    }
  }

  /* ---- phone sign-in ---- */
  /* The six boxes only show what is in the one real field underneath, so autofill and paste work as usual. */
  function paintOtp(form) {
    const otp = form && form.querySelector('[data-otp]');
    if (!otp) return;
    const value = form.elements.code.value;
    const focused = document.activeElement === form.elements.code;
    otp.querySelectorAll('.otp-cell').forEach((cell, i) => {
      const digit = value[i] || '';
      const had = cell.textContent;
      cell.textContent = digit;
      cell.classList.toggle('is-filled', Boolean(digit));
      cell.classList.toggle('is-active', focused && i === Math.min(value.length, 5));
      if (digit && digit !== had && !calm) cell.animate([{ transform: 'translateY(6px) scale(.8)', opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)' });
    });
  }

  document.addEventListener('focusin', (event) => { if (event.target.id === 'si-code') paintOtp(event.target.form); });
  document.addEventListener('focusout', (event) => { if (event.target.id === 'si-code') paintOtp(event.target.form); });

  /* The code step: a countdown before a new code can be asked for, and the phone's own code reading when it can. */
  let resendTimer = 0;
  let codeReader = null;

  function stopCodeHelpers() {
    clearInterval(resendTimer);
    resendTimer = 0;
    if (codeReader) codeReader.abort();
    codeReader = null;
  }

  function startResendTimer(seconds) {
    stopCodeHelpers();
    let left = seconds;
    const paint = () => {
      const box = $('[data-resend]');
      if (!box) { stopCodeHelpers(); return; }
      const again = box.querySelector('[data-action="resend-code"]');
      const text = box.querySelector('[data-resend-text]');
      const status = box.querySelector('[data-resend-status]');
      again.hidden = left > 0;
      text.hidden = left <= 0;
      const b = text.querySelector('b');
      if (b) b.textContent = `0:${String(Math.max(left, 0)).padStart(2, '0')}`;
      /* The ring empties as the wait runs down. */
      const bar = text.querySelector('.bar');
      if (bar) bar.style.strokeDashoffset = String(50.27 * (1 - left / seconds));
      /* A screen reader hears about the wait once, and again when it ends, not every second. */
      if (status && (left === seconds || left <= 0)) status.textContent = left > 0 ? `You can ask for a new code in ${seconds} seconds.` : 'You can ask for a new code now.';
    };
    paint();
    if (left <= 0) return;
    resendTimer = setInterval(() => {
      left -= 1;
      paint();
      if (left <= 0) clearInterval(resendTimer);
    }, 1000);
  }

  /* Android Chrome can hand over a code from an SMS that names this site. Elsewhere this quietly does nothing. */
  function readCodeFromSms(form) {
    if (!('OTPCredential' in root) || !navigator.credentials) return;
    codeReader = new AbortController();
    navigator.credentials.get({ otp: { transport: ['sms'] }, signal: codeReader.signal })
      .then((otp) => {
        if (!otp || !form.isConnected) return;
        form.elements.code.value = String(otp.code).replace(/\D/g, '').slice(0, 6);
        paintOtp(form);
        form.requestSubmit();
      })
      .catch(() => {});
  }

  function showCodeStep(mode, resendIn) {
    U.openSheet('Enter your code', V.signInHtml({ step: 'code', mode, phone: signin.phone, email: signin.email, demoCode: signin.demoCode, resendIn }), { popup: true });
    const form = $('[data-form="signin-code"]');
    startResendTimer(resendIn);
    $('#si-code')?.focus();
    paintOtp(form);
    if (form) readCodeFromSms(form);
  }

  async function sendCode(form) {
    const mode = form.dataset.mode === 'email' ? 'email' : 'phone';
    const input = form.elements[mode];
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    button.textContent = 'Sending code…';
    try {
      const sent = await api.auth.sendOtp(input.value);
      signin.mode = mode;
      signin.phone = mode === 'phone' ? api.normalisePhone(input.value) : '';
      signin.email = mode === 'email' ? api.normaliseEmail(input.value) : '';
      signin.demoCode = sent.demoCode;
      showCodeStep(mode, sent.resendIn);
    } catch (error) {
      button.disabled = false;
      button.textContent = 'Send code';
      if (error && error.code === 'too_soon') {
        /* The last code for this number is still good, so go straight to entering it. */
        signin.mode = mode;
        signin.phone = mode === 'phone' ? api.normalisePhone(input.value) : '';
        signin.email = mode === 'email' ? api.normaliseEmail(input.value) : '';
        signin.demoCode = api.DEMO_OTP;
        showCodeStep(mode, error.retryIn);
        U.toast('We already sent a code. Use that one, or wait to ask for another.');
        return;
      }
      showError(input, apiMessage(error));
      input.focus();
    }
  }

  async function resendCode(el) {
    const form = el.closest('form');
    el.disabled = true;
    try {
      const sent = await api.auth.sendOtp(signin.mode === 'email' ? signin.email : signin.phone);
      signin.demoCode = sent.demoCode;
      form.elements.code.value = '';
      paintOtp(form);
      showError(form.elements.code, '');
      startResendTimer(sent.resendIn);
      U.toast('A new code is on its way.');
      form.elements.code.focus();
    } catch (error) {
      if (error && error.retryIn) startResendTimer(error.retryIn);
      showError(form.elements.code, apiMessage(error));
    } finally {
      el.disabled = false;
    }
  }

  async function verifyCode(form) {
    const input = form.elements.code;
    const button = form.querySelector('button[type=submit]');
    if (form.dataset.busy) return;
    form.dataset.busy = '1';
    const then = signin.then;
    button.disabled = true;
    button.textContent = 'Verifying…';
    try {
      await api.auth.verify({ ...(signin.mode === 'email' ? { email: signin.email } : { phone: signin.phone }), code: input.value });
      stopCodeHelpers();
      form.querySelector('[data-otp]')?.classList.add('is-ok');
      if (!calm) await new Promise((resolve) => { setTimeout(resolve, 950); });
      U.closeSheet();
      U.toast('You are signed in.');
      await navigate({ keepPlace: true });
      if (then === 'checkout') { signin.then = ''; location.hash = '#/checkout'; return; }
      if (then.startsWith('review:')) {
        const id = then.slice(7);
        if (state.eligibility[id] && state.eligibility[id].state === 'eligible') openReviewForm(id);
      }
    } catch (error) {
      delete form.dataset.busy;
      button.disabled = false;
      button.textContent = 'Verify and sign in';
      /* A wrong code is cleared, so the next try starts fresh. */
      input.value = '';
      showError(input, apiMessage(error));
      const otp = form.querySelector('[data-otp]');
      otp?.classList.add('is-error');
      otp?.animate?.([{ transform: 'translateX(0)' }, { transform: 'translateX(-9px)' }, { transform: 'translateX(9px)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(0)' }], { duration: 340 });
      setTimeout(() => otp?.classList.remove('is-error'), 900);
      input.focus();
      paintOtp(form);
    }
  }

  /* ---- reviews: only for people who bought the book ---- */
  function openReviewForm(bookId) {
    const book = D.bookById(bookId);
    if (book) U.openSheet('Write a review', V.reviewForm(book));
  }

  async function postReview(form) {
    const bookId = form.dataset.book;
    const rating = Number((form.querySelector('input[name=rating]:checked') || {}).value || 0);
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      await api.reviews.create({ bookId, rating, title: form.elements.title.value, text: form.elements.text.value });
      U.closeSheet();
      await navigate({ keepPlace: true });
      U.toast('Thank you. Your review is live.');
    } catch (error) {
      button.disabled = false;
      const fields = (error && error.fields) || {};
      Object.entries(fields).forEach(([name, message]) => {
        const note = $(`#e-r-${name}`);
        if (note) { note.textContent = message; note.hidden = false; }
      });
      if (!Object.keys(fields).length) U.toast(apiMessage(error));
    }
  }

  async function postFeedback(form) {
    const rating = Number((form.querySelector('input[name=rating]:checked') || {}).value || 0);
    const names = ['rating', 'topic', 'text', 'email'];
    names.forEach((n) => { const slot = form.querySelector(`#e-f-${n}`); if (slot) slot.hidden = true; });
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      await api.feedback.send({ rating, topic: form.elements.topic.value, text: form.elements.text.value, email: form.elements.email.value, page: location.hash || '#/' });
      U.closeSheet();
      U.toast('Thank you. Your feedback has been sent.');
    } catch (error) {
      button.disabled = false;
      const fields = (error && error.fields) || {};
      Object.entries(fields).forEach(([n, message]) => { const slot = form.querySelector(`#e-f-${n}`); if (slot) { slot.textContent = message; slot.hidden = false; } });
      if (!Object.keys(fields).length) U.toast(apiMessage(error));
    }
  }

  async function postMessage(form) {
    const names = ['name', 'email', 'topic', 'text'];
    names.forEach((n) => { const slot = form.querySelector(`#e-c-${n}`); if (slot) slot.hidden = true; });
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      await api.contact.send(Object.fromEntries(names.map((n) => [n, form.elements[n].value])));
      form.innerHTML = '<h2 class="pg-h2">Thank you</h2><p>We have your message and will reply by email.</p>';
    } catch (error) {
      button.disabled = false;
      const fields = (error && error.fields) || {};
      Object.entries(fields).forEach(([n, message]) => { const slot = form.querySelector(`#e-c-${n}`); if (slot) { slot.textContent = message; slot.hidden = false; } });
      if (!Object.keys(fields).length) U.toast(apiMessage(error));
    }
  }

  document.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    const handlers = {
      checkout: placeOrder, news: subscribe, gateway: payNow, 'signin-phone': sendCode, 'signin-code': verifyCode, review: postReview, contact: postMessage, feedback: postFeedback, profile: saveProfile, address: saveAddress, return: postReturn, cancel: postCancel,
    };
    handlers[form.dataset.form]?.(form);
  });

  /* The top bar steps aside while reading down and returns on the first scroll up. */
  let lastY = 0;
  root.addEventListener('scroll', () => {
    if (purchaseActions && !buybarFrame) {
      buybarFrame = root.requestAnimationFrame(() => {
        buybarFrame = 0;
        syncBuybar();
      });
    }
    const y = root.scrollY;
    if (Math.abs(y - lastY) < 6) return;
    setAccountMenu(false);
    $('#topbar').classList.toggle('hidden', document.body.dataset.page !== 'book' && y > lastY && y > 120);
    /* The tab bar gets out of the way while reading down and returns on the first scroll up. */
    tabbar.classList.toggle('is-away', y > lastY && y > 120);
    lastY = y;
  }, { passive: true });
  root.addEventListener('resize', syncBuybar, { passive: true });

  /* Every page change cross-fades, and on opening a book the tapped cover glides into its place on the book's page.
     Browsers without view transitions, and readers who ask for less motion, simply change page. */
  let openedCover = null;
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#/book/"]');
    if (!link) return;
    const card = link.closest('.card, .shelf-item, li, article') || link;
    openedCover = card.querySelector('.card-front, .shelf-cover, .suggest-cover, .lib-cover, .volume');
  }, true);

  /* Where each page was left, and how deep in history it is, so that Back returns to the same spot. */
  const leftAt = new Map();
  let depth = history.state?.depth || 0;
  history.scrollRestoration = 'manual';
  history.replaceState({ ...history.state, depth }, '');

  function stepInHistory() {
    const known = history.state?.depth;
    const back = known !== undefined && known < depth;
    depth = known === undefined ? depth + 1 : known;
    if (known === undefined) history.replaceState({ ...history.state, depth }, '');
    return back;
  }

  const bookIn = (url) => (url.match(/#\/book\/([^/]+)$/) || [])[1];
  const onScreen = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.bottom > 0 && box.top < root.innerHeight && box.right > 0 && box.left < root.innerWidth;
  };
  /* The cover a book's page is showing: the last slide for an e-book, otherwise whichever is in view. */
  const stageCover = () => {
    const chosen = main.querySelector('.stage-dots [aria-selected="true"]');
    const at = chosen ? [...chosen.parentElement.children].indexOf(chosen) : 0;
    return main.querySelectorAll('.stage-slide')[at]?.querySelector('.stage-book');
  };

  /* The page before this one, so a finished form can go back to it instead of adding a second copy. */
  let cameFrom = '';
  function changePage(oldURL) {
    const oldHash = new URL(oldURL).hash;
    cameFrom = oldHash;
    /* The animation belongs to the new order's own page; going anywhere else drops it. */
    if (freshOrder && location.hash !== `#/order/${freshOrder.orderId}`) freshOrder = null;
    leftAt.set(oldHash, root.scrollY);
    const back = stepInHistory();
    const done = () => navigate({ keepPlace: back }).then(() => {
      if (back) root.scrollTo(0, leftAt.get(location.hash) || 0);
      main.focus({ preventScroll: true });
      scheduleOffer();
    });
    const tapped = openedCover;
    openedCover = null;
    /* The order confirmation has its own animation, so it is not faded as well. */
    if (!document.startViewTransition || freshOrder
      || root.matchMedia('(prefers-reduced-motion: reduce)').matches) return done();
    const opening = bookIn(location.hash);
    const closing = back ? bookIn(oldHash) : undefined;
    const from = closing ? stageCover() : opening ? tapped : null;
    if (from && from.isConnected) from.style.viewTransitionName = 'book-cover';
    let to = null;
    const transition = document.startViewTransition(async () => {
      if (from) from.style.viewTransitionName = '';
      await done();
      if (!from) return;
      to = closing
        ? [...main.querySelectorAll(`a[href="#/book/${closing}"]`)]
          .map((link) => link.querySelector('.card-front, .shelf-cover, .volume') || (link.matches('.shelf-cover, .lib-cover, .suggest-cover') ? link : null))
          .find((el) => el && onScreen(el))
        : stageCover();
      if (to) to.style.viewTransitionName = 'book-cover';
    });
    /* A second tap skips the running transition; that is not an error. */
    transition.ready.catch(() => {});
    return transition.finished.finally(() => { if (to) to.style.viewTransitionName = ''; });
  }

  root.addEventListener('hashchange', (event) => {
    tabbar.classList.remove('is-away');
    confirmRun?.destroy(true);
    confirmRun = null;
    state.editingAddress = null;
    setAccountMenu(false);
    U.closeSheet();
    root.IFReader.close();
    $('#topbar').classList.remove('hidden');
    changePage(event.oldURL);
  });

  document.querySelectorAll('[data-icon]').forEach((el) => el.insertAdjacentHTML('afterbegin', U.icon(el.dataset.icon)));
  $('[data-header-search]').innerHTML = root.IFSearch.triggerHtml();
  const finder = root.IFSearch.init(runSearch);
  root.IFReader.bind();
  navigate();
  /* The footer stays put as you scroll to it: no slide-in. */
  updateCount();
  updateFavCount();
  scheduleOffer();
})(window);
