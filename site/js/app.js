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

  function syncTabbar() {
    const show = document.body.dataset.page !== 'home'
      || root.scrollY > 24
      || document.body.hasAttribute('data-hero-detail');
    tabbar.classList.toggle('is-visible', show);
  }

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
      if (['profile', 'account', 'checkout'].includes(page)) {
        state.profile = (state.session.phone || state.session.email) ? await api.profile.get() : null;
        const saved = page === 'checkout' && state.profile && state.profile.addresses.find((a) => a.isDefault);
        if (saved) state.pincode = saved.pincode;
      }
      if (page === 'order') {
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
      checkout: V.checkout, orders: V.orders, account: V.account, profile: V.profile, order: () => V.track(id), info: () => V.info(id), author: () => V.author(id), authors: V.authors,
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
    syncTabbar();
    syncBuybar();
    if (!keepPlace) reveal(main, REVEAL);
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

  const showCart = () => U.openSheet('Your cart', V.cartLines());
  const showFavourites = () => U.openSheet('Favourites', V.favouritesLines(currentBookId()));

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
    if ($('#sheet').open) showCart();
    if (location.hash === '#/checkout') render({ keepPlace: true });
  }

  function add(bookId, format, openCart = true) {
    const line = state.cart.find((l) => l.bookId === bookId && l.format === format);
    if (!line) state.cart.push({ bookId, format, qty: 1 });
    else if (format === 'ebook') U.toast('That e-book is already in your cart.');
    else line.qty = Math.min(10, line.qty + 1);
    updateCount();
    if (openCart) showCart();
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
    'apply-coupon': async () => {
      const code = ($('#coupon-code')?.value || '').trim();
      if (!state.cart.length) return;
      if (!code) {
        state.coupon = '';
      } else {
        const quote = await api.price({ lines: state.cart, coupon: code });
        state.coupon = quote.coupon.code;
        U.toast(quote.coupon.status === 'applied' ? `${quote.coupon.code} applied.` : 'That discount code is not valid.');
      }
      U.persist();
      $('#summary').innerHTML = V.summaryHtml();
    },
    add: (el) => add(el.dataset.book, el.dataset.format),
    'buy-now': (el) => {
      add(el.dataset.book, el.dataset.format, false);
      location.hash = '#/checkout';
    },
    'go-back': () => {
      if (history.length > 1) history.back();
      else location.hash = '#/books';
    },
    'open-cart': showCart,
    'open-favourites': showFavourites,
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
    'sign-out': async () => {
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
    'default-address': async (el) => {
      const address = state.profile?.addresses.find((a) => a.id === el.dataset.id);
      if (!address) return;
      try {
        await api.profile.saveAddress({ ...address, isDefault: true });
      } catch (error) { U.toast(apiMessage(error)); }
      await navigate({ keepPlace: true });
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
    },
    'order-pay': (el) => {
      const order = state.orderView;
      if (order && order.id === el.dataset.order) openPayment({ orderId: order.id, payment: { amount: order.total, method: order.payment.method } });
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
    'order-cancel': async (el) => {
      if (!el.dataset.armed) {
        el.dataset.armed = '1';
        el.textContent = 'Tap again to cancel';
        setTimeout(() => { delete el.dataset.armed; el.textContent = 'Cancel order'; }, 4000);
        return;
      }
      try {
        await api.orders.cancel(el.dataset.order);
        U.toast('Your order is cancelled.');
      } catch (error) { U.toast(apiMessage(error)); }
      await navigate({ keepPlace: true });
    },
    'write-review': (el) => openReviewForm(el.dataset.book),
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

  document.addEventListener('click', (event) => {
    const sheet = $('#sheet');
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

  document.addEventListener('input', (event) => {
    const el = event.target;
    if (el.dataset.action === 'checkout-pin' && D.isPincode(el.value)) {
      state.pincode = el.value;
      $('#summary').innerHTML = V.summaryHtml();
    }
  });

  document.addEventListener('change', (event) => {
    const el = event.target;
    if (el.dataset.action === 'review-sort') {
      state.reviews.sort = el.value;
      render({ keepPlace: true });
      main.querySelector('[data-action="review-sort"]')?.focus({ preventScroll: true });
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
  let signin = { then: '', mode: 'phone', phone: '', email: '', demoCode: '' };
  function showSignIn() {
    U.openSheet('Sign in', V.signInHtml({ mode: signin.mode }), { popup: true });
    focusSignInField();
  }

  /* On touch screens the keyboard waits for a tap on the field, so the panel does not jump. */
  function focusSignInField() {
    if (!root.matchMedia('(pointer: fine)').matches) return;
    $(signin.mode === 'email' ? '#si-email' : '#si-phone')?.focus();
  }

  function switchSignInMode(form, mode) {
    signin.mode = mode;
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

  function finishOrder(orderId) {
    state.cart = [];
    state.coupon = '';
    updateCount();
    U.closeSheet();
    if (location.hash === `#/order/${orderId}`) navigate();
    else location.hash = `#/order/${orderId}`;
  }

  async function placeOrder(form) {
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
    if (firstBad) { firstBad.focus(); return; }
    if (values.pincode) state.pincode = values.pincode;
    const submit = form.querySelector('.checkout-submit');
    submit.disabled = true;
    submit.textContent = 'Placing your order…';
    try {
      const placed = await api.checkout({
        lines: state.cart.map(({ bookId, format, qty }) => ({ bookId, format, qty })),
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
      submit.disabled = false;
      submit.textContent = 'Place order';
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

  /* ---- phone sign-in ---- */
  async function sendCode(form) {
    const mode = form.dataset.mode === 'email' ? 'email' : 'phone';
    const input = form.elements[mode];
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      const sent = await api.auth.sendOtp(input.value);
      signin.mode = mode;
      signin.phone = mode === 'phone' ? api.normalisePhone(input.value) : '';
      signin.email = mode === 'email' ? api.normaliseEmail(input.value) : '';
      signin.demoCode = sent.demoCode;
      U.openSheet('Enter your code', V.signInHtml({ step: 'code', mode, phone: signin.phone, email: signin.email, demoCode: signin.demoCode }), { popup: true });
      $('#si-code')?.focus();
    } catch (error) {
      button.disabled = false;
      showError(input, apiMessage(error));
      input.focus();
    }
  }

  async function verifyCode(form) {
    const input = form.elements.code;
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      await api.auth.verify({ ...(signin.mode === 'email' ? { email: signin.email } : { phone: signin.phone }), code: input.value });
      U.closeSheet();
      U.toast('You are signed in.');
      await navigate({ keepPlace: true });
      if (signin.then.startsWith('review:')) {
        const id = signin.then.slice(7);
        if (state.eligibility[id] && state.eligibility[id].state === 'eligible') openReviewForm(id);
      }
    } catch (error) {
      button.disabled = false;
      showError(input, apiMessage(error));
      input.focus();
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

  document.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    const handlers = {
      checkout: placeOrder, news: subscribe, gateway: payNow, 'signin-phone': sendCode, 'signin-code': verifyCode, review: postReview, profile: saveProfile, address: saveAddress,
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
    syncTabbar();
    if (Math.abs(y - lastY) < 6) return;
    setAccountMenu(false);
    $('#topbar').classList.toggle('hidden', document.body.dataset.page !== 'book' && y > lastY && y > 120);
    lastY = y;
  }, { passive: true });
  root.addEventListener('resize', syncBuybar, { passive: true });

  root.addEventListener('hashchange', () => {
    state.editingAddress = null;
    setAccountMenu(false);
    U.closeSheet();
    root.IFReader.close();
    $('#topbar').classList.remove('hidden');
    navigate().then(() => {
      main.focus({ preventScroll: true });
      scheduleOffer();
    });
  });

  document.querySelectorAll('[data-icon]').forEach((el) => el.insertAdjacentHTML('afterbegin', U.icon(el.dataset.icon)));
  $('[data-header-search]').innerHTML = root.IFSearch.triggerHtml();
  const finder = root.IFSearch.init(runSearch);
  root.IFReader.bind();
  navigate();
  reveal(document.querySelector('.footer'), '.footer-cta, .footer-card');
  updateCount();
  updateFavCount();
  scheduleOffer();
})(window);
