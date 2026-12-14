/* Routing and events. */
(function (root) {
  'use strict';
  const D = root.IFData;
  const U = root.IFUI;
  const V = root.IFViews;
  const { state } = U;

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

  function resolve() {
    const [page = '', id = '', section = ''] = location.hash.replace(/^#\/?/, '').split('/');
    const isReviewPage = page === 'book' && section === 'reviews';
    document.body.dataset.page = isReviewPage ? 'reviews' : page || 'home';
    const routes = {
      '': V.home, books: V.books, book: () => (isReviewPage
        ? V.reviews(id, state.reviews.rating, state.reviews.sort)
        : section ? V.notFound() : V.book(id, chosenFormat[id])),
      checkout: V.checkout, orders: V.orders, order: () => V.track(id), info: () => V.info(id), author: () => V.author(id), authors: V.authors,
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
    const count = state.cart.reduce((sum, l) => sum + l.qty, 0);
    document.querySelectorAll('[data-count]').forEach((el) => {
      el.textContent = count;
      el.hidden = count === 0;
    });
  }

  function updateFavCount() {
    const count = state.favourites.length;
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

  function toggleFav(bookId) {
    const idx = state.favourites.indexOf(bookId);
    if (idx >= 0) state.favourites.splice(idx, 1);
    else state.favourites.unshift(bookId);
    try { localStorage.setItem('if-favourites', JSON.stringify(state.favourites)); } catch { /* ignore */ }
    updateFavCount();
    const saved = state.favourites.includes(bookId);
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
    'apply-coupon': () => {
      const input = $('#coupon-code');
      const code = input?.value.trim().toUpper();
      if (code === D.OFFER.code) {
        state.coupon = D.OFFER.code;
        $('#summary').innerHTML = V.summaryHtml();
        U.toast(`${D.OFFER.code} applied.`);
      } else if (code) {
        state.coupon = '';
        $('#summary').innerHTML = V.summaryHtml();
        U.toast('That discount code is not valid.');
      } else {
        state.coupon = '';
        $('#summary').innerHTML = V.summaryHtml();
      }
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
    'toggle-fav': (el) => toggleFav(el.dataset.book),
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
    'open-search': () => finder.open(),
    'pick-genre': (el) => {
      Object.assign(state.filters, { genre: el.dataset.genre, format: 'all', genres: [], formats: [], authors: [], query: '' });
    },
    'pick-format': (el) => {
      Object.assign(state.filters, { format: el.dataset.format, genre: 'All', genres: [], formats: [], authors: [], query: '' });
    },
  };

  document.addEventListener('click', (event) => {
    const sheet = $('#sheet');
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

  function placeOrder(form) {
    const checks = {
      name: [(v) => v.length > 1, 'Enter your name.'],
      email: [(v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter an email such as name@example.com.'],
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
    if (firstBad) return firstBad.focus();
    if (values.pincode) state.pincode = values.pincode;
    const lines = state.cart.map((l) => {
      if (l.format === 'ebook') return { ...l, warehouseId: null, days: 0 };
      const r = D.route(D.bookById(l.bookId), l.format, state.pincode, l.qty);
      return { ...l, warehouseId: r.warehouse?.id ?? null, days: r.days };
    });
    if (lines.some((l) => l.format !== 'ebook' && !l.warehouseId)) {
      return U.toast('One title does not have enough stock. Lower its quantity.');
    }
    const order = {
      id: `IF-${10481 + state.orders.length}`, lines, email: values.email, city: values.city ?? '',
      payment: form.elements.payment.value,
      total: D.subtotal(lines) + D.shippingFor(lines) - D.discountFor(lines, state.coupon),
    };
    state.orders.unshift(order);
    state.cart = [];
    state.coupon = '';
    updateCount();
    location.hash = `#/order/${order.id}`;
    return undefined;
  }

  document.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    if (form.dataset.form === 'checkout') placeOrder(form);
    if (form.dataset.form === 'news') subscribe(form);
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
    $('#topbar').classList.toggle('hidden', document.body.dataset.page !== 'book' && y > lastY && y > 120);
    lastY = y;
  }, { passive: true });
  root.addEventListener('resize', syncBuybar, { passive: true });

  root.addEventListener('hashchange', () => {
    U.closeSheet();
    root.IFReader.close();
    $('#topbar').classList.remove('hidden');
    render();
    main.focus({ preventScroll: true });
    scheduleOffer();
  });

  document.querySelectorAll('[data-icon]').forEach((el) => el.insertAdjacentHTML('afterbegin', U.icon(el.dataset.icon)));
  $('[data-header-search]').innerHTML = root.IFSearch.triggerHtml();
  const finder = root.IFSearch.init(runSearch);
  root.IFReader.bind();
  render();
  reveal(document.querySelector('.footer'), '.footer-cta, .footer-card');
  updateCount();
  updateFavCount();
  scheduleOffer();
})(window);
