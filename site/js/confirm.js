/* Order-confirmation animation.
 *
 * Five stages, about 3.2 seconds:
 *   1  Front cover hero       0.0 to 0.8   the new book(s) face the viewer, floating over a soft shadow
 *   2  Shelf reveal           0.8 to 1.2   a shelf slides in; earlier purchases already stand on it as spines
 *   3  Shelving               1.2 to 2.2   each new book lifts, arcs to the shelf and turns in 3D to its spine, settling with a spring
 *                                          (set config.useHand = true to have an illustrated hand carry it instead)
 *   4  Camera zoom            2.2 to 2.9   the camera pushes into the shelf while the overlay fades
 *   5  Order confirmed        2.9 to 3.7   the confirmation screen settles in (seal, tick, heading, books, actions), then onComplete() runs
 *
 * Built with GSAP and CSS 3D transforms (preserve-3d), so every book has a real front cover and a real spine face.
 * Use:   IFConfirm.play({ newBooks, previousBooks, onComplete })
 * Books: { id, title, author, coverHtml | coverImage, spineColor, thickness }   (thickness in px, roughly 22 to 54)
 * Ending: pass confirmation: { title, copy, eta, orderId, viewHref, items: [{ title, meta, coverHtml }] } and revealTarget (the page element)
 *   to finish on a Myntra-style order-confirmed screen: a white page, a serrated green seal whose tick draws itself, a bold heading,
 *   grey copy, a pink View Order link, the books you bought and two actions.
 * Tweak: IFConfirm.config (timings, turn angle, zoom, easing) before calling play().
 */
(function (root) {
  'use strict';

  const CONFIG = {
    /* Seconds on the timeline. */
    stages: { hero: 0, shelf: 0.8, shelving: 1.2, zoom: 2.2, reveal: 2.9, end: 3.7 },
    duration: 5,                    // real seconds from start to the finished confirmation; the stages above scale to fit
    confirmStart: 2.55,             // when the confirmation screen starts to build, while the overlay is still fading
    sealColour: '#1f9d68',          // the serrated seal: the site's success green (also used for delivered orders)
    confetti: true,                 // a burst from the seal when the order is confirmed
    confettiColours: ['#162b52', '#9a7b45', '#d8bd84', '#1f9d68', '#e7b9a6', '#f1e3bd', '#6e8fc9'],
    turn: 90,                       // degrees the book turns, front cover to spine (the spine is on the left of the book)
    ending: 'soft',                 // 'zoom' pushes the camera into the shelf; 'soft' lets the room drift back and fade
    zoomScale: 3.5,
    zoomEase: [0.22, 1, 0.36, 1],   // cubic-bezier for the camera
    maxPrevious: 6,                 // books already on the shelf (the most recent ones)
    maxNew: 5,                      // new books shown in one order
    perspective: 1000,              // each book is viewed with its own perspective, so resting books sit flat on the shelf
    useHand: false,                 // motion only by default; true brings back the illustrated hand
    hand: { skin: '#e9c7a3', sleeve: '#162b52', cuff: '#9a7b45' },   // the hand's skin tone, sleeve and cuff piping
  };

  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const hashOf = (text) => [...String(text)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);

  /* A cubic-bezier easing as a function, for GSAP (which has no built-in for arbitrary curves). */
  function bezier(x1, y1, x2, y2) {
    const cx = 3 * x1; const bx = 3 * (x2 - x1) - cx; const ax = 1 - cx - bx;
    const cy = 3 * y1; const by = 3 * (y2 - y1) - cy; const ay = 1 - cy - by;
    const sx = (t) => ((ax * t + bx) * t + cx) * t;
    const sy = (t) => ((ay * t + by) * t + cy) * t;
    const dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
    return (x) => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i += 1) {
        const err = sx(t) - x;
        if (Math.abs(err) < 1e-5) return sy(t);
        const d = dx(t);
        if (Math.abs(d) < 1e-6) break;
        t -= err / d;
      }
      let lo = 0; let hi = 1; t = x;
      for (let i = 0; i < 24; i += 1) {
        const v = sx(t);
        if (Math.abs(v - x) < 1e-5) break;
        if (v < x) lo = t; else hi = t;
        t = (lo + hi) / 2;
      }
      return sy(t);
    };
  }

  const isLight = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return false;
    const n = parseInt(m[1], 16);
    return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150;
  };

  const el = (tag, className, html) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (html !== undefined) node.innerHTML = html;
    return node;
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* One book with a real front, back, spine, page edge and top, built as a 3D box. */
  function bookRig(book, w, h, d) {
    const spine = book.spineColor || '#3a4a6b';
    const ink = isLight(spine) ? '#2b1d10' : '#f3e6c4';
    const pos = el('div', 'cb-pos');
    const fl = el('div', 'cb-fl');
    const cb = el('div', 'cb');
    cb.style.cssText = `width:${w}px;height:${h}px;--cb-spine:${spine};--cb-ink:${ink}`;
    const front = el('div', 'cb-f', book.coverHtml || (book.coverImage ? `<img class="cb-img" src="${esc(book.coverImage)}" alt="" draggable="false">` : ''));
    front.style.transform = `translateZ(${d / 2}px)`;
    const back = el('div', 'cb-b');
    back.style.cssText = `width:${w}px;height:${h}px;transform:rotateY(180deg) translateZ(${d / 2}px)`;
    const spineFace = el('div', 'cb-s', `<span style="font-size:${clamp(d * 0.42, 9, 15)}px">${esc(book.title)}</span>`);
    spineFace.style.cssText = `width:${d}px;height:${h}px;left:${(w - d) / 2}px;transform:rotateY(-90deg) translateZ(${w / 2}px)`;
    const edge = el('div', 'cb-e');
    edge.style.cssText = `width:${d}px;height:${h}px;left:${(w - d) / 2}px;transform:rotateY(90deg) translateZ(${w / 2}px)`;
    const top = el('div', 'cb-t');
    top.style.cssText = `width:${w}px;height:${d}px;top:${(h - d) / 2}px;transform:rotateX(90deg) translateZ(${h / 2}px)`;
    cb.append(front, back, spineFace, edge, top);
    fl.append(cb);
    pos.append(fl);
    return { pos, fl, w, h, d };
  }

  /* Mixes a colour toward black (negative) or white (positive), for the shading on the hand. */
  function tone(hex, amount) {
    const n = parseInt(String(hex).replace('#', ''), 16);
    const mix = (c) => Math.round(clamp(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount, 0, 255));
    return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => mix(c).toString(16).padStart(2, '0')).join('')}`;
  }

  /* The hand, from above: a cuffed sleeve, the back of the hand, four fingers curling over the top edge of the book
     and a thumb pressing on the front. Drawn in layers (outline, skin, shade, nail) so it has some depth.
     Its grip point, where the fingertips rest, is the bottom centre of the picture. */
  function handSvg(h) {
    const skin = h.skin;
    const edge = tone(skin, -0.2);
    const deep = tone(skin, -0.1);
    const light = tone(skin, 0.28);
    const nail = tone(skin, 0.5);
    const sleeve = h.sleeve;
    const finger = (x1, y1, x2, y2, wd) => `
      <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${edge}" stroke-width="${wd + 1.8}" stroke-linecap="round"/>
      <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="url(#hg-f)" stroke-width="${wd}" stroke-linecap="round"/>
      <line x1="${x1 + wd * 0.22}" y1="${y1 + 6}" x2="${x2 + wd * 0.22}" y2="${y2 - 4}" stroke="${deep}" stroke-width="${wd * 0.28}" stroke-linecap="round" opacity=".5"/>
      <ellipse cx="${x2}" cy="${y2 - wd * 0.28}" rx="${wd * 0.3}" ry="${wd * 0.22}" fill="${nail}" opacity=".85"/>`;
    return `<svg viewBox="0 0 132 250" aria-hidden="true">
      <defs>
        <linearGradient id="hg-f" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${light}"/><stop offset=".55" stop-color="${skin}"/><stop offset="1" stop-color="${deep}"/></linearGradient>
        <linearGradient id="hg-b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${light}"/><stop offset=".6" stop-color="${skin}"/><stop offset="1" stop-color="${deep}"/></linearGradient>
        <linearGradient id="hg-s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${tone(sleeve, 0.18)}"/><stop offset=".5" stop-color="${sleeve}"/><stop offset="1" stop-color="${tone(sleeve, -0.25)}"/></linearGradient>
      </defs>
      <ellipse cx="66" cy="226" rx="38" ry="6" fill="#2a1a08" opacity=".22"/>
      <path d="M35 -130 H97 V86 H35 Z" fill="url(#hg-s)"/>
      <rect x="35" y="82" width="62" height="2.6" fill="${h.cuff}"/>
      <rect x="37" y="86" width="58" height="12" rx="2.5" fill="#f6f1e4"/>
      <rect x="37" y="94" width="58" height="4" rx="2" fill="#e4dccb"/>
      <path d="M45 98 H87 L90 130 H42 Z" fill="${edge}"/>
      <path d="M46.4 99 H85.6 L88.4 130 H43.6 Z" fill="url(#hg-b)"/>
      <g class="hand-fingers">
        ${finger(94, 168, 96, 203, 11.5)}
        ${finger(80, 166, 82, 216, 13.5)}
        ${finger(66, 166, 66.5, 223, 14.5)}
        ${finger(52, 166, 51.5, 217, 13.5)}
      </g>
      <path d="M43 124 C38 138 32 152 32.5 170 Q33 177 40 177 H92 Q99 177 99.5 170 C100 152 94 138 89 124 Z" fill="${edge}"/>
      <path d="M44.2 125 C39.6 138.5 34 152 34.4 169.5 Q34.8 175.4 40.6 175.4 H91.4 Q97.2 175.4 97.6 169.5 C98 152 92.4 138.5 87.8 125 Z" fill="url(#hg-b)"/>
      <g fill="none" stroke="${deep}" stroke-width="1.3" stroke-linecap="round" opacity=".2">
        <path d="M54 130 C52 146 51 158 51.5 168"/><path d="M66 130 V168"/><path d="M78 130 C80 146 81 158 80.5 168"/>
      </g>
      <g fill="${light}" opacity=".55"><circle cx="52" cy="171" r="3.4"/><circle cx="66" cy="171" r="3.4"/><circle cx="80" cy="171" r="3.4"/><circle cx="92" cy="171" r="2.8"/></g>
      <g class="hand-thumb">
        <path d="M39 150 C27 157 19 170 21.5 186 C22.6 194 25.5 201 29.5 207" fill="none" stroke="${edge}" stroke-width="17.4" stroke-linecap="round"/>
        <path d="M39 150 C27 157 19 170 21.5 186 C22.6 194 25.5 201 29.5 207" fill="none" stroke="url(#hg-f)" stroke-width="15.6" stroke-linecap="round"/>
        <path d="M17 178 q4.5 2.2 9 0" fill="none" stroke="${deep}" stroke-width="1.2" stroke-linecap="round" opacity=".45"/>
        <ellipse cx="29" cy="202.5" rx="4.6" ry="3.5" fill="${nail}" opacity=".85" transform="rotate(-24 29 202.5)"/>
      </g>
    </svg>`;
  }

  /* A serrated seal, like a verification badge: 18 teeth between two radii, with softly rounded points. */
  function sealPoints(teeth, outer, inner) {
    const pts = [];
    for (let i = 0; i < teeth * 2; i += 1) {
      const r = i % 2 === 0 ? outer : inner;
      const a = (Math.PI * i) / teeth - Math.PI / 2;
      pts.push(`${(50 + r * Math.cos(a)).toFixed(2)},${(50 + r * Math.sin(a)).toFixed(2)}`);
    }
    return pts.join(' ');
  }

  /* The order-confirmed screen the animation ends on, in the style of Myntra's confirmation: white, a green serrated seal,
     a bold heading, grey copy, a pink "View Order" link, the purchased items as 3:4 thumbnails and two actions. */
  function confirmationEl(c) {
    const items = c.items || [];
    const count = items.length;
    const node = el('section', 'cf-done', `
      <div class="cf-d-nav">Order confirmed</div>
      <div class="cf-d-body">
        <div class="cf-seal" aria-hidden="true"><span class="cf-seal-ring"></span>
          <svg viewBox="0 0 100 100"><polygon points="${sealPoints(18, 44, 37)}" fill="${CONFIG.sealColour}" stroke="${CONFIG.sealColour}" stroke-width="3" stroke-linejoin="round"/>
          <path class="cf-seal-tick" pathLength="1" d="M31 51.5l13.5 13L70 37" fill="none" stroke="#fff" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
        <h2 class="cf-d-title">${esc(c.title || 'Order Confirmed')}</h2>
        <p class="cf-d-copy">${esc(c.copy || 'Your order has been placed successfully. We will notify you when your items are shipped.')} ${c.viewHref ? `<a class="cf-d-link" href="${esc(c.viewHref)}">View order</a>` : ''}</p>
        ${c.eta ? `<p class="cf-d-eta">${esc(c.eta)}</p>` : ''}
        ${c.orderId ? `<p class="cf-d-id">Order ${esc(c.orderId)}</p>` : ''}
      </div>
      ${count ? `<div class="cf-d-items"><h3>Your Order · ${count} ${count === 1 ? 'Item' : 'Items'}</h3><ul>${items.map((it) => `
        <li><span class="cf-d-thumb">${it.coverHtml || (it.coverImage ? `<img src="${esc(it.coverImage)}" alt="">` : '')}</span>
        <span class="cf-d-info"><b>${esc(it.title)}</b>${it.meta ? `<small>${esc(it.meta)}</small>` : ''}</span></li>`).join('')}</ul></div>` : ''}
      <div class="cf-d-actions">${c.viewHref ? `<a class="btn btn-solid btn-block cf-d-btn" href="${esc(c.viewHref)}">View order</a>` : ''}<a class="btn btn-line btn-block cf-d-btn" href="${esc(c.shopHref || '#/books')}">Continue shopping</a></div>`);
    node.setAttribute('role', 'status');
    return node;
  }

  /* Confetti: a burst from the seal, then it falls under gravity. It runs on its own after the timeline, so skipping the
     animation does not cut a burst that has already started. */
  let confettiLayer = null;
  function confetti(origin, gsap) {
    if (confettiLayer) confettiLayer.remove();
    const layer = el('div', 'cf-confetti');
    layer.setAttribute('aria-hidden', 'true');
    document.body.append(layer);
    confettiLayer = layer;
    const r = origin.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const vw = root.innerWidth;
    const vh = root.innerHeight;
    const count = vw < 720 ? 70 : 110;
    const colours = CONFIG.confettiColours;
    const master = gsap.timeline({ onComplete: () => { layer.remove(); if (confettiLayer === layer) confettiLayer = null; } });
    for (let i = 0; i < count; i += 1) {
      const piece = el('i', `cf-p cf-p-${i % 3}`);
      piece.style.background = colours[i % colours.length];
      layer.append(piece);
      /* A pop in every direction, then gravity: each piece travels out along its angle, then falls. */
      const angle = Math.random() * Math.PI * 2;
      const power = 140 + Math.random() * Math.min(380, vw * 0.5);
      const dx = Math.cos(angle) * power;
      const dy = Math.sin(angle) * power * 0.9 - 70;
      const fall = vh - (cy + dy) + 60 + Math.random() * 120;
      const dur = 1.9 + Math.random() * 1.1;
      gsap.set(piece, { x: cx, y: cy, rotation: Math.random() * 360, rotationX: Math.random() * 360, scale: 0.6 + Math.random() * 0.8, opacity: 0 });
      const t0 = Math.random() * 0.08;
      master.to(piece, { opacity: 1, duration: 0.05 }, t0);
      master.to(piece, { x: cx + dx * 1.15, duration: dur, ease: 'power1.out' }, t0);
      master.to(piece, { y: cy + dy, duration: dur * 0.34, ease: 'power2.out' }, t0);
      master.to(piece, { y: cy + dy + fall, duration: dur * 0.66, ease: 'power1.in' }, t0 + dur * 0.34);
      master.to(piece, { rotation: `+=${(Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 540)}`, rotationX: `+=${360 + Math.random() * 360}`, duration: dur, ease: 'none' }, t0);
      master.to(piece, { opacity: 0, duration: 0.4, ease: 'power1.in' }, t0 + dur - 0.4);
    }
    return master;
  }

  let active = null;

  function play(props) {
    const opts = props || {};
    const onComplete = typeof opts.onComplete === 'function' ? opts.onComplete : () => {};
    const newBooks = (opts.newlyPurchasedBooks || opts.newBooks || []).slice(0, CONFIG.maxNew);
    const previous = (opts.previousBooks || []).slice(-CONFIG.maxPrevious);
    const noop = { timeline: null, skip() {}, destroy() {}, skipped: false };

    if (active) active.destroy(true);
    const reduced = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!newBooks.length || reduced || !root.gsap) {
      setTimeout(onComplete, 0);
      return noop;
    }

    const gsap = root.gsap;
    const S = CONFIG.stages;
    const TURN = CONFIG.turn;
    const doc = document.documentElement;
    const previousFocus = document.activeElement;
    const previousOverflow = doc.style.overflow;
    doc.style.overflow = 'hidden';

    /* ----- the overlay ----- */
    const overlay = el('div', 'cf');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Order confirmed');
    overlay.innerHTML = `<div class="cf-sr" role="status">Your order is confirmed. Showing your books on the shelf.</div>`;
    const cam = el('div', 'cf-cam');
    const shelf = el('div', 'cf-shelf');
    shelf.append(el('div', 'cf-niche'), el('div', 'cf-plank'), el('div', 'cf-floor'));
    const stage = el('div', 'cf-stage');
    const hand = CONFIG.useHand ? el('div', 'cf-hand', handSvg(CONFIG.hand)) : null;
    const wall = el('div', 'cf-wall', '<i class="cf-light"></i><i class="cf-skirt"></i><i class="cf-floor-boards"></i><i class="cf-rug"></i>');
    cam.append(wall, shelf, stage);
    if (hand) cam.append(hand);
    overlay.append(cam);
    (opts.container || document.body).append(overlay);

    /* The confirmation screen lives in the page, under the overlay, and builds as the camera pulls through the shelf. */
    let done = null;
    if (opts.confirmation && opts.revealTarget) {
      opts.revealTarget.querySelectorAll('.cf-done').forEach((n) => n.remove());
      done = confirmationEl(opts.confirmation);
      opts.revealTarget.prepend(done);
    }

    /* ----- geometry, from the size of the screen ----- */
    const vw = overlay.clientWidth || root.innerWidth;
    const vh = overlay.clientHeight || root.innerHeight;
    const shelfMax = Math.min(vw * 0.92, 760);
    const hShelf = clamp(vh * 0.27, 124, 240);
    const pad = Math.max(26, shelfMax * 0.05);       // room inside the frame at each end
    const gap = 2;
    const items = [...previous.map((b) => ({ b, isNew: false })), ...newBooks.map((b) => ({ b, isNew: true }))];
    const rawD = items.map((it) => clamp(Number(it.b.thickness) || 30, 22, 54));
    const total = rawD.reduce((a, b) => a + b, 0) + gap * (items.length - 1);
    /* The case is only as wide as its books (and a little air), so the books are centred and never lost in an empty shelf. */
    const room = 0;
    const shelfW = Math.min(shelfMax, Math.max(vw < 720 ? 270 : 330, total + 2 * pad + room));
    const k = Math.min(1, (shelfW - 2 * pad - room) / total);
    let cursor = -shelfW / 2 + pad;
    const rigs = items.map((it, i) => {
      const d = Math.max(14, Math.round(rawD[i] * k));
      const h = it.isNew ? hShelf : Math.round(hShelf * (0.9 + (hashOf(it.b.id || it.b.title) % 11) / 100));
      const w = Math.round(h * 0.667);
      const rig = bookRig(it.b, w, h, d);
      rig.isNew = it.isNew;
      rig.slotX = cursor + d / 2;
      cursor += d + gap;
      return rig;
    });
    /* The photo of the room is fitted to cover the screen, bottom-aligned; its table top starts 84.5% of the way down. */
    const roomH = Math.max(vh, vw / 1.811);
    const baseline = clamp(vh - roomH * 0.155 + roomH * 0.03, vh * 0.6, vh * 0.84);   // the shelf stands just inside the table top
    const toCentre = (y) => y - vh / 2;               // books are positioned from the centre of the screen
    rigs.forEach((r) => { r.slotY = toCentre(baseline - r.h / 2); });
    const prevRigs = rigs.filter((r) => !r.isNew);
    const newRigs = rigs.filter((r) => r.isNew);

    const caseH = hShelf * 1.3;
    shelf.style.cssText = `left:${(vw - shelfW) / 2}px;top:${baseline - caseH}px;width:${shelfW}px;height:${caseH + 20}px`;

    const heroH = Math.min(vh * 0.42, 330, (vw * 0.62) / 0.667);
    const heroCentre = vh * 0.4;
    const n = newRigs.length;
    /* The books stand side by side, never on top of each other: if they would not fit the screen, they all shrink together. */
    const baseScale = (heroH / hShelf) * (n > 1 ? 0.88 : 1);
    const gapRatio = 1.06;                               // centre-to-centre, in cover widths
    const fit = Math.min(1, (vw * 0.9) / (heroH * 0.667 * (n > 1 ? 0.88 : 1) * (1 + (n - 1) * gapRatio)));
    const heroScale = baseScale * fit;
    const coverW = heroH * 0.667 * (n > 1 ? 0.88 : 1) * fit;
    const spread = coverW * gapRatio;
    const rowW = coverW + (n - 1) * spread;
    newRigs.forEach((r, i) => {
      const off = i - (n - 1) / 2;
      r.heroX = off * spread;
      r.heroY = toCentre(heroCentre) + Math.abs(off) * 6;
      r.heroRot = off * 3;
      r.heroZ = 10 + i;
    });

    const shadow = el('div', 'cf-shadow');
    shadow.style.cssText = `width:${rowW * 1.08}px;height:${Math.max(14, heroH * 0.07)}px;margin:${heroH / 2 + 18}px 0 0 ${-rowW * 0.54}px;transform:translateY(${toCentre(heroCentre)}px)`;
    stage.append(shadow);
    prevRigs.forEach((r) => stage.append(r.pos));
    newRigs.forEach((r) => stage.append(r.pos));

    /* ----- starting positions ----- */
    prevRigs.forEach((r) => gsap.set(r.pos, { xPercent: -50, yPercent: -50, transformPerspective: CONFIG.perspective, x: r.slotX, y: r.slotY, rotationY: TURN, opacity: 0 }));
    newRigs.forEach((r) => gsap.set(r.pos, { xPercent: -50, yPercent: -50, transformPerspective: CONFIG.perspective, x: r.heroX, y: r.heroY, scale: heroScale, rotationY: 0, rotationZ: r.heroRot, opacity: 0, zIndex: r.heroZ }));
    gsap.set(shelf, { opacity: 0, y: 40 });
    gsap.set(shadow, { opacity: 0 });
    const first = newRigs[0];
    const gripX = first.heroX;
    const gripTop = first.heroY - heroH / 2 + 26;
    let fingers = null;
    if (hand) {
      gsap.set(hand, { x: gripX, y: -vh / 2 - 300 });
      fingers = hand.querySelector('.hand-fingers');
    }
        shelf.style.setProperty('--arch', `${Math.round(Math.min(shelfW * 0.42, 120))}px`);
    const ox = vw / 2 + first.slotX;
    const oy = baseline - first.h / 2;
    gsap.set(cam, { transformOrigin: `${ox}px ${oy}px` });
    const q = (sel) => (done ? [...done.querySelectorAll(sel)] : []);
    const pieces = done ? {
      seal: done.querySelector('.cf-seal'),
      tick: done.querySelector('.cf-seal-tick'),
      title: done.querySelector('.cf-d-title'),
      text: q('.cf-d-copy, .cf-d-eta, .cf-d-id'),
      items: q('.cf-d-items h3, .cf-d-items li'),
      actions: done.querySelector('.cf-d-actions'),
    } : null;
    if (done) {
      gsap.set(pieces.seal, { scale: 0.15, opacity: 0 });
      gsap.set(pieces.tick, { strokeDasharray: 1, strokeDashoffset: 1 });
      gsap.set([pieces.title, ...pieces.text, ...pieces.items, pieces.actions], { opacity: 0, y: 10 });
    }

    /* ----- the timeline ----- */
    let finished = false;
    const finish = (wasSkipped) => {
      if (finished) return;
      finished = true;
      run.skipped = Boolean(wasSkipped);
      tl.kill();
      overlay.remove();
      doc.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey);
      if (active === run) active = null;
      if (previousFocus && previousFocus.isConnected && previousFocus.focus) previousFocus.focus({ preventScroll: true });
      if (opts.revealTarget) gsap.set(opts.revealTarget, { clearProps: 'transform' });
      if (done) {
        gsap.killTweensOf([pieces.seal, pieces.tick, pieces.title, pieces.actions, ...pieces.text, ...pieces.items]);
        gsap.set([pieces.seal, pieces.title, ...pieces.text, ...pieces.items, pieces.actions], { opacity: 1, clearProps: 'transform' });
        gsap.set(pieces.tick, { strokeDashoffset: 0 });
        done.classList.add('is-live');
      }
      onComplete({ skipped: Boolean(wasSkipped) });
    };
    const tl = gsap.timeline({ defaults: { ease: 'power2.out' }, onComplete: () => finish(false), onUpdate: opts.onUpdate ? () => opts.onUpdate(tl.time(), CONFIG) : undefined });

    /* Stage 1: front cover hero */
    newRigs.forEach((r, i) => {
      tl.fromTo(r.pos, { opacity: 0, y: r.heroY + 34, scale: heroScale * 0.9 }, { opacity: 1, y: r.heroY, scale: heroScale, duration: 0.55, ease: 'power3.out' }, S.hero + i * 0.06);
      tl.fromTo(r.fl, { y: 0 }, { y: -7, duration: 0.8, ease: 'sine.inOut' }, S.hero);
    });
    tl.fromTo(shadow, { opacity: 0 }, { opacity: 0.9, duration: 0.5 }, S.hero + 0.1);

    /* Stage 2: the shelf, with earlier books already standing */
    tl.to(shelf, { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out' }, S.shelf);
    prevRigs.forEach((r, i) => {
      tl.fromTo(r.pos, { opacity: 0, y: r.slotY + 18 }, { opacity: 1, y: r.slotY, duration: 0.3, ease: 'power2.out' }, S.shelf + 0.1 + i * 0.03);
    });

    /* Stage 3: each new book is shelved, turning from front cover to spine */
    const grab = S.shelving;
    const stagger = n > 1 ? Math.min(0.12, 0.34 / (n - 1)) : 0;
    if (hand) {
      /* With the hand: it comes down, grips the top edge, carries the book over and lifts away. */
      tl.to(hand, { y: gripTop, duration: 0.28, ease: 'power2.out' }, grab);
      tl.to(fingers, { y: 3, duration: 0.1, ease: 'power1.out' }, grab + 0.26);
      const carry = grab + 0.26;
      const carryTime = 0.38;
      const settleTime = 0.3;
      newRigs.forEach((r, i) => {
        const t0 = carry + i * stagger;
        tl.to(r.fl, { y: 0, duration: 0.2 }, t0);
        tl.to(r.pos, { x: r.slotX, y: r.slotY - 10, scale: 1, rotationY: TURN + 10, rotationZ: 0, duration: carryTime, ease: 'power3.inOut' }, t0);
        tl.to(r.pos, { y: r.slotY, rotationY: TURN, duration: settleTime, ease: 'elastic.out(1, 0.45)' }, t0 + carryTime);
      });
      tl.to(shadow, { opacity: 0, duration: 0.25 }, carry);
      tl.to(hand, { x: first.slotX, y: first.slotY - first.h / 2 + 24, duration: carryTime, ease: 'power3.inOut' }, carry);
      tl.to(fingers, { y: 0, duration: 0.1 }, carry + carryTime);
      tl.to(hand, { y: -vh / 2 - 300, duration: 0.3, ease: 'power2.in' }, carry + carryTime);
    } else {
      /* Motion only: a small lift to wind up, an arc across to the slot while turning, then a springy landing that
         nudges the neighbour and presses the plank. */
      const lift = 0.14;
      const travel = 0.46;
      const settle = 0.32;
      newRigs.forEach((r, i) => {
        const t0 = grab + i * stagger;
        tl.to(r.fl, { y: -18, rotationX: -5, duration: lift, ease: 'power2.out' }, t0);
        tl.to(r.pos, { x: r.slotX, y: r.slotY - 12, scale: 1, rotationY: TURN + 12, rotationZ: 0, duration: travel, ease: 'power3.inOut' }, t0 + lift * 0.7);
        tl.to(r.fl, { y: -38, duration: travel * 0.5, ease: 'sine.out' }, t0 + lift);
        tl.to(r.fl, { y: 0, rotationX: 0, duration: travel * 0.5, ease: 'sine.in' }, t0 + lift + travel * 0.5);
        const land = t0 + lift * 0.7 + travel;
        tl.to(r.pos, { y: r.slotY, rotationY: TURN, duration: settle, ease: 'elastic.out(1, 0.42)' }, land);
        const rigIndex = rigs.indexOf(r);
        const next = rigs[rigIndex - 1];
        if (next) tl.fromTo(next.fl, { rotationZ: 0 }, { rotationZ: 1.6, duration: 0.07, yoyo: true, repeat: 3, ease: 'sine.inOut' }, land + 0.02);
        tl.fromTo(shelf, { y: 0 }, { y: 3, duration: 0.07, yoyo: true, repeat: 1, ease: 'sine.inOut' }, land);
      });
      tl.to(shadow, { opacity: 0, duration: 0.25 }, grab + lift);
    }

    /* Stage 4: the camera pushes into the shelf while the overlay fades */
    tl.timeScale(S.end / CONFIG.duration);
    if (CONFIG.ending === 'soft') tl.to(cam, { scale: 0.94, y: -22, duration: S.reveal - S.zoom, ease: 'power2.inOut' }, S.zoom);
    else tl.to(cam, { scale: CONFIG.zoomScale, duration: S.reveal - S.zoom, ease: bezier(...CONFIG.zoomEase) }, S.zoom);
    tl.to(overlay, { opacity: 0, duration: S.reveal - S.zoom, ease: 'power1.inOut' }, S.zoom);

    /* Stage 5: the confirmation screen. Offsets follow the reference: seal 80ms, tick 240ms, heading 420ms, copy 520ms,
       items 650ms (70ms apart), actions 800ms; it is still by about 1.1s. */
    if (done) {
      const c0 = CONFIG.confirmStart;
      const ease = bezier(0.34, 1.56, 0.64, 1);
      const tickEase = bezier(0.4, 0, 0.2, 1);
      tl.to(pieces.seal, { opacity: 1, scale: 1.08, duration: 0.28, ease }, c0 + 0.08);
      tl.to(pieces.seal, { scale: 1, duration: 0.14, ease: 'power2.out' }, c0 + 0.36);
      tl.to(pieces.tick, { strokeDashoffset: 0, duration: 0.32, ease: tickEase }, c0 + 0.24);
      tl.call(() => done.classList.add('is-live'), null, c0 + 0.5);               // one soft pulse ring, once
      tl.to(pieces.title, { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out' }, c0 + 0.42);
      tl.to(pieces.text, { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out', stagger: 0.04 }, c0 + 0.52);
      tl.to(pieces.items, { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out', stagger: 0.07 }, c0 + 0.65);
      tl.to(pieces.actions, { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out' }, c0 + 0.8);
      if (CONFIG.confetti) tl.call(() => confetti(pieces.seal, gsap), null, c0 + 0.42);
    }
    tl.to({}, { duration: S.end - S.reveal }, S.reveal);
    tl.call(() => { if (typeof opts.onStage === 'function') opts.onStage('reveal'); }, null, S.reveal);

    /* Skip: Escape or Enter */
    const onKey = (event) => { if (event.key === 'Escape' || event.key === 'Enter') { event.preventDefault(); finish(true); } };
    document.addEventListener('keydown', onKey);
    overlay.tabIndex = -1;
    overlay.focus({ preventScroll: true });

    const run = {
      timeline: tl,
      config: CONFIG,
      geometry: { vw, vh, shelfW, hShelf, baseline, rigs: rigs.map((r) => ({ slotX: r.slotX, d: r.d, isNew: r.isNew })) },
      skipped: false,
      skip: () => finish(true),
      destroy: (silent) => {
        if (finished) return;
        finished = true;
        tl.kill();
        overlay.remove();
        doc.style.overflow = previousOverflow;
        document.removeEventListener('keydown', onKey);
        if (active === run) active = null;
        if (!silent) onComplete({ skipped: true });
      },
    };
    active = run;
    return run;
  }

  root.IFConfirm = { play, config: CONFIG, bezier };
})(typeof window !== 'undefined' ? window : globalThis);
