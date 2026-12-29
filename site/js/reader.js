/* The free-pages reader: a book you can hold.
   Pull a page by its corner and it peels along a fold that follows your finger; let go early and it falls back.
   A tap turns it quickly. The chapter is set in columns, so changing the text size repaginates the book.
   Two pages on wide screens, one on phones. */
(function (root) {
  'use strict';
  const D = root.IFData;
  const U = root.IFUI;
  const { esc, money, icon } = U;
  const FREE_PAGES = 10;
  const GAP = 40;
  const FRONT_MATTER = 4;
  const TONES = [['paper', 'Day'], ['sepia', 'Sepia'], ['night', 'Lamp']];

  const host = () => document.getElementById('reader');
  const phone = root.matchMedia('(max-width: 640px)');
  const reduced = () => root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lerp = (a, b, t) => a + (b - a) * t;
  const el = (cls, html) => {
    const node = document.createElement('div');
    node.className = cls;
    if (html) node.innerHTML = html;
    return node;
  };

  /* What the reader picks stays for the next book. */
  const prefs = { tone: 'paper', size: 0 };
  let session = null;

  /* ---- the peel: pure geometry, no state ---- */

  /* Keep the part of a polygon on one side of the fold line. */
  function cut(points, q, n, side) {
    const out = [];
    const dist = (p) => side * ((p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1]);
    points.forEach((p, i) => {
      const next = points[(i + 1) % points.length];
      const dp = dist(p);
      const dq = dist(next);
      if (dp >= 0) out.push(p);
      if ((dp >= 0) !== (dq >= 0)) {
        const t = dp / (dp - dq);
        out.push([lerp(p[0], next[0], t), lerp(p[1], next[1], t)]);
      }
    });
    return out;
  }
  const polygon = (points) => (points.length > 2
    ? `polygon(${points.map((p) => `${p[0].toFixed(1)}px ${p[1].toFixed(1)}px`).join(',')})`
    : 'polygon(0 0,0 0,0 0)');
  /* The sheet stays attached at the spine, so the corner cannot travel further than the paper is long. */
  function pin(target, anchor, radius) {
    const dx = target[0] - anchor[0];
    const dy = target[1] - anchor[1];
    const d = Math.hypot(dx, dy);
    return d > radius ? [anchor[0] + (dx / d) * radius, anchor[1] + (dy / d) * radius] : target;
  }

  /* ---- one open book ---- */

  function create(book, sample) {
    const root_ = host();
    const refs = {
      book: root_.querySelector('.rd-book'),
      clip: root_.querySelector('.rd-clip'),
      pips: root_.querySelector('.rd-pips'),
      label: root_.querySelector('.reader-label'),
      mark: root_.querySelector('[data-rd="mark"]'),
    };
    const chapter = `<div class="rd-ch"><small>Chapter one</small><b>${esc(sample.chapters[0])}</b></div>${sample.paragraphs
      .map((p, i) => `<p${i === 0 ? ' class="rd-first"' : ''}>${esc(p)}</p>`).join('')}`;

    let leaves = [];
    let count = 0;
    let pages = 1;
    let at = 0;
    let marked = -1;
    let busy = false;
    let drag = null;
    let narrow = phone.matches;
    let ribbon;
    let edgeL;
    let edgeR;
    let alive = true;
    let size = prefs.size || (narrow ? 18 : 17);

    /* Every non-flowing page, written once. */
    const plates = {
      title: () => el('rd-pg rd-plate', `<small>${esc(book.genre)}</small><b>${esc(book.title)}</b><small>${esc(book.author)}</small><small class="rd-press">Inked Feather Publication</small>`),
      imprint: () => el('rd-pg rd-foot', sample.imprint ? sample.imprint.map((line) => `<p>${esc(line)}</p>`).join('') : `<p>First published ${book.year} by Inked Feather Publication.</p><p>© ${esc(book.author)}. All rights reserved.</p><p>This is a sample edition for a design mockup.</p>`),
      dedication: () => el('rd-pg rd-plate', `<i>${esc(sample.dedication)}</i>`),
      contents: () => el('rd-pg', `<h4 class="rd-head">Contents</h4><ol class="rd-contents">${sample.chapters.map((c, i) => `<li><span>${esc(c)}</span><span>${[1, 23, 58, 91][i]}</span></li>`).join('')}</ol>`),
      blank: () => el('rd-pg'),
    };
    const NUMBERED = ['title', 'imprint', 'dedication', 'contents'];

    function flowPage(n, side, w, h) {
      const pg = el('rd-pg');
      const win = el('rd-win');
      const flow = el('rd-flow', chapter);
      flow.style.cssText = `width:${w}px;column-width:${w}px;column-gap:${GAP}px;transform:translateX(${-n * (w + GAP)}px)`;
      win.appendChild(flow);
      pg.append(el('rd-run', side === 'lp' ? esc(book.title) : esc(sample.chapters[0])), win, el('rd-folio', String(FRONT_MATTER + n + 1)));
      return pg;
    }
    /* The last two pages: real text, blurred, with the offer floating over them. */
    function tease(item, side, w, h) {
      const pg = flowPage(Math.min(Number(item.slice(5)), pages - 1), side, w, h);
      pg.classList.add('rd-tease');
      pg.querySelector('.rd-folio').textContent = '';
      return pg;
    }
    const make = (item, side, w, h) => {
      if (typeof item === 'number') return flowPage(item, side, w, h);
      return item.startsWith('tease') ? tease(item, side, w, h) : plates[item]();
    };
    const face = (cls, content) => {
      const f = el(`rd-face ${cls}`);
      f.appendChild(content);
      return f;
    };

    /* The page number a sequence item carries, or 0 for blanks and the closing page. */
    const numberOf = (item) => {
      if (typeof item === 'number') return FRONT_MATTER + item + 1;
      const i = NUMBERED.indexOf(item);
      return i < 0 ? 0 : i + 1;
    };
    const total = () => FRONT_MATTER + pages;

    function build() {
      if (!alive) return;
      const wasAtEnd = count > 0 && at === count;
      const markFraction = marked >= 0 ? marked / count : -1;
      narrow = phone.matches;
      root_.style.setProperty('--rd-fs', `${size}px`);
      refs.book.innerHTML = '';
      /* Measure one page, then count how many columns the chapter fills at this size. */
      const probe = el('rd-base rd-r');
      const probeFace = face('rd-rp', flowPage(0, 'rp', 10, 10));
      probe.appendChild(probeFace);
      refs.book.appendChild(probe);
      const win = probeFace.querySelector('.rd-win');
      const w = Math.floor(win.clientWidth);
      const h = win.clientHeight;
      const flow = probeFace.querySelector('.rd-flow');
      flow.style.width = `${w}px`;
      flow.style.columnWidth = `${w}px`;
      pages = Math.max(1, Math.round((flow.scrollWidth + GAP) / (w + GAP)));
      refs.book.innerHTML = '';

      const text = [...Array(pages).keys()];
      let seq;
      let under;
      let over;
      if (narrow) {
        seq = ['title', 'imprint', 'dedication', 'contents', ...text];
        under = 'blank';
        over = 'tease0';
      } else {
        seq = ['imprint', 'dedication', 'contents', 'blank', ...text];
        /* The last spread: two blurred pages, so the offer lands in the middle of a real spread. */
        if (seq.length % 2 === 0) seq.push('blank');
        seq.push('tease0', 'tease1');
        if (seq.length % 2) seq.push('blank');
        under = 'title';
        over = 'blank';
      }
      const wasOfferOn = Boolean(refs.offer?.classList.contains('on'));
      refs.clip.querySelector('.rd-offer')?.remove();
      refs.offer = el('rd-offer', `<small>The free pages end here</small><b>Keep reading</b><span class="rd-offer-by">${U.face(book.author)}<span>${esc(book.title)}, by ${esc(book.author)}</span></span><div class="rd-buy">${Object.entries(book.prices)
        .map(([f, price]) => {
          const classes = `btn ${f === 'paperback' ? 'btn-solid' : 'btn-line'}`;
          const out = D.outsideSale(book, f);
          if (out) return `<a class="${classes}${out.shop ? ` shop-${out.shop}` : ''}" href="${esc(out.url)}" target="_blank" rel="noopener noreferrer">${U.shopMark(out.shop)}${esc(D.FORMATS[f].label)} on ${esc(out.label)}</a>`;
          return `<button type="button" class="${classes}" data-action="buy-from-reader" data-book="${book.id}" data-format="${f}">${esc(D.FORMATS[f].label)}, ${money(price)}</button>`;
        }).join('')}</div>`);
      refs.clip.appendChild(refs.offer);
      refs.book.append(el('rd-base rd-l'), el('rd-base rd-r'));
      refs.book.children[0].appendChild(face('rd-lp', make(under, 'lp', w, h)));
      refs.book.children[1].appendChild(face('rd-rp', make(over, 'rp', w, h)));
      leaves = [];
      for (let i = 0; i < seq.length; i += narrow ? 1 : 2) {
        const leaf = el('rd-leaf');
        leaf.append(face('rd-front rd-rp', make(seq[i], 'rp', w, h)), face('rd-back rd-lp', narrow ? plates.blank() : make(seq[i + 1], 'lp', w, h)));
        leaf._front = seq[i];
        leaf._back = narrow ? null : seq[i + 1];
        refs.book.appendChild(leaf);
        leaves.push(leaf);
      }
      /* Wide: the last leaf (offer on its front) stays unturned, so the book ends on the offer spread. */
      count = narrow ? leaves.length : leaves.length - 1;
      edgeL = el('rd-pedge rd-l');
      edgeR = el('rd-pedge rd-r');
      ribbon = el('rd-ribbon');
      refs.book.append(edgeL, edgeR, ribbon);
      at = wasAtEnd ? count : Math.min(count, at);
      if (wasOfferOn && at === count) {
        refs.offer.style.transition = 'none';
        refs.offer.classList.add('on');
        refs.offer.offsetHeight;
        refs.offer.style.transition = '';
      }
      marked = markFraction < 0 ? -1 : Math.min(count, Math.round(markFraction * count));
      refs.pips.innerHTML = Array.from({ length: count + 1 }, (_, i) => `<button type="button" data-spread="${i}" aria-label="Go to spread ${i + 1} of ${count + 1}"></button>`).join('');
      settle();
    }

    function setLeaf(leaf, p) {
      leaf.style.setProperty('--p', p);
    }

    /* Corner peel: the sheet folds along the line halfway between its corner and the finger; the part past that
       line is drawn again as the back of the page, mirrored across the fold. */
    function startPeel(leaf) {
      if (leaf._peel) return;
      const [front, back] = leaf.querySelectorAll(':scope>.rd-face');
      const pShade = el('rd-pshade', '<i></i>');
      const fShadow = el('rd-fsh', '<i></i>');
      const fShade = el('rd-fshade', '<i></i>');
      leaf.insertBefore(pShade, back);
      leaf.insertBefore(fShadow, back);
      leaf.appendChild(fShade);
      leaf._peel = { front, back, pShade, fShadow, fShade, w: leaf.clientWidth, h: leaf.clientHeight };
      leaf.classList.add('rd-peel');
      leaf.style.zIndex = 2 * count + 9;
    }
    function endPeel(leaf) {
      const k = leaf._peel;
      if (!k) return;
      [k.pShade, k.fShadow, k.fShade].forEach((x) => x.remove());
      k.front.style.clipPath = '';
      k.back.style.clipPath = '';
      k.back.style.transform = '';
      leaf.classList.remove('rd-peel');
      leaf._peel = null;
    }
    function peel(leaf, target, top) {
      const k = leaf._peel;
      const { w, h } = k;
      const corner = [w, top ? 0 : h];
      const near = [0, top ? 0 : h];
      const far = [0, top ? h : 0];
      let T = pin(pin(pin(target, near, w), far, Math.hypot(w, h)), near, w);
      let dx = T[0] - corner[0];
      let dy = T[1] - corner[1];
      let d = Math.hypot(dx, dy);
      if (d < 1) {
        dx = -1;
        dy = 0;
        d = 1;
      }
      const n = [dx / d, dy / d];
      const q = [(corner[0] + T[0]) / 2, (corner[1] + T[1]) / 2];
      const rect = [[0, 0], [w, 0], [w, h], [0, h]];
      const keep = cut(rect, q, n, 1);
      const fold = cut(rect, q, n, -1);
      const a = 1 - 2 * n[0] * n[0];
      const b = -2 * n[0] * n[1];
      const c = 1 - 2 * n[1] * n[1];
      const qn = 2 * (q[0] * n[0] + q[1] * n[1]);
      const m = `matrix(${-a},${-b},${b},${c},${a * w + qn * n[0]},${b * w + qn * n[1]})`;
      const backClip = polygon(fold.map((p) => [w - p[0], p[1]]));
      const reflect = (p) => {
        const t = 2 * ((p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1]);
        return [p[0] - t * n[0], p[1] - t * n[1]];
      };
      k.front.style.clipPath = polygon(keep);
      k.pShade.style.clipPath = polygon(fold);
      k.back.style.transform = m;
      k.back.style.clipPath = backClip;
      k.fShadow.firstChild.style.transform = m;
      k.fShadow.firstChild.style.clipPath = backClip;
      k.fShade.style.clipPath = polygon(fold.map(reflect));
      const angle = (Math.atan2(n[1], n[0]) * 180) / Math.PI - 90;
      const at_ = `translate(${q[0]}px,${q[1]}px) rotate(`;
      k.fShade.firstChild.style.transform = `${at_}${angle}deg)`;
      k.fShade.firstChild.style.height = `${Math.min(110, d * 0.45)}px`;
      k.pShade.firstChild.style.transform = `${at_}${angle + 180}deg)`;
      T = [T[0], T[1]];
      return T;
    }

    function settle() {
      leaves.forEach((leaf, i) => {
        endPeel(leaf);
        setLeaf(leaf, i < at ? 1 : 0);
        leaf.style.zIndex = i < at ? i + 1 : count - i + 1;
      });
      refs.pips.querySelectorAll('button').forEach((b, i) => b.toggleAttribute('aria-current', i === at));
      root_.querySelector('.rd-prev').disabled = at === 0;
      root_.querySelector('.rd-next').disabled = at === count;
      root_.querySelector('[data-rd="smaller"]').disabled = at === count || size <= 14;
      root_.querySelector('[data-rd="larger"]').disabled = at === count || size >= 24;
      root_.querySelectorAll('.rd-bar [data-tone]').forEach((t) => { t.disabled = at === count; });
      refs.mark.disabled = at === count;
      if (refs.offer) {
        const last = at === count;
        refs.offer.classList.toggle('on', last);
        refs.offer.inert = !last;
      }
      const shown = [];
      if (narrow) {
        shown.push(at < count ? leaves[at]._front : 'end');
      } else {
        shown.push(at > 0 ? leaves[at - 1]._back : 'title', at < count ? leaves[at]._front : 'blank');
      }
      const numbers = shown.map(numberOf).filter(Boolean);
      if (!numbers.length) refs.label.textContent = 'End of the free pages';
      else if (numbers.length > 1) refs.label.textContent = `Pages ${numbers[0]}–${numbers[numbers.length - 1]} of ${total()} free`;
      else refs.label.textContent = `Page ${numbers[0]} of ${total()} free`;
      edgeL.style.setProperty('--w', `${((at / count) * 13).toFixed(1)}px`);
      edgeR.style.setProperty('--w', `${(((count - at) / count) * 13).toFixed(1)}px`);
      ribbon.hidden = marked !== at;
      refs.mark.setAttribute('aria-pressed', String(marked >= 0));
      refs.mark.textContent = marked < 0 ? 'Bookmark' : marked === at ? 'Bookmarked' : 'Go to bookmark';
    }

    function fly(leaf, from, to, top, arc, done) {
      busy = true;
      startPeel(leaf);
      const { w, h } = leaf._peel;
      const dur = 170 + 560 * Math.min(1, Math.hypot(to[0] - from[0], to[1] - from[1]) / (2 * w));
      const t0 = performance.now();
      requestAnimationFrame(function step(t) {
        if (!alive) return;
        const k = Math.min(1, (t - t0) / dur);
        const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(2 - 2 * k, 2) / 2;
        peel(leaf, [lerp(from[0], to[0], e), lerp(from[1], to[1], e) + (top ? 1 : -1) * arc * Math.sin(Math.PI * e) * h * 0.2], top);
        if (k < 1) requestAnimationFrame(step);
        else {
          busy = false;
          done();
          settle();
        }
      });
    }

    function turn(dir) {
      if (busy) return;
      const i = dir > 0 ? at : at - 1;
      if (i < 0 || i >= count) return;
      const leaf = leaves[i];
      if (reduced()) {
        at += dir;
        settle();
        return;
      }
      const w = leaf.clientWidth;
      const h = leaf.clientHeight;
      const a = [w, h];
      const b = [-w, h];
      fly(leaf, dir > 0 ? a : b, dir > 0 ? b : a, false, 1, () => { at += dir; });
    }
    function jump(n) {
      if (busy) return;
      at = Math.max(0, Math.min(count, n));
      settle();
    }

    /* ---- pointer: grab a corner and pull ---- */
    const onDown = (e) => {
      if (busy || e.button > 0 || e.target.closest('button')) return;
      const r = refs.clip.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const forward = x > (narrow ? 0.3 : 0.5);
      const i = forward ? at : at - 1;
      drag = { forward, leaf: leaves[i] || null, x0: e.clientX, y0: e.clientY, top: (e.clientY - r.top) / r.height < 0.5, moved: false, T: null, dx: 0 };
      refs.book.setPointerCapture(e.pointerId);
    };
    const onMove = (e) => {
      if (!drag) return;
      drag.dx = e.clientX - drag.x0;
      const dy = e.clientY - drag.y0;
      if (Math.hypot(drag.dx, dy) > 6) drag.moved = true;
      if (!drag.moved || !drag.leaf || reduced()) return;
      startPeel(drag.leaf);
      const w = drag.leaf._peel.w;
      const cy = drag.top ? 0 : drag.leaf._peel.h;
      drag.T = peel(drag.leaf, [(drag.forward ? w : -w) + drag.dx * 2.1, cy + dy * 1.4], drag.top);
    };
    const onUp = () => {
      const d = drag;
      drag = null;
      if (!d) return;
      if (!d.moved) { turn(d.forward ? 1 : -1); return; }
      if (!d.leaf) return;
      if (reduced()) {
        if (Math.abs(d.dx) > 40) turn(d.dx < 0 ? 1 : -1);
        return;
      }
      if (!d.T) { settle(); return; }
      const w = d.leaf._peel.w;
      const cy = d.top ? 0 : d.leaf._peel.h;
      const progress = (w - d.T[0]) / (2 * w);
      const go = d.forward ? progress > 0.3 : progress < 0.7;
      const flipped = d.forward ? go : !go;
      fly(d.leaf, d.T, [flipped ? -w : w, cy], d.top, 0, () => { if (go) at += d.forward ? 1 : -1; });
    };
    refs.book.addEventListener('pointerdown', onDown);
    refs.book.addEventListener('pointermove', onMove);
    refs.book.addEventListener('pointerup', onUp);
    refs.book.addEventListener('pointercancel', () => {
      drag = null;
      if (!busy) settle();
    });
    root_.querySelector('.rd-prev').addEventListener('click', () => turn(-1));
    root_.querySelector('.rd-next').addEventListener('click', () => turn(1));
    refs.pips.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) jump(Number(b.dataset.spread));
    });

    /* ---- the bar above the book ---- */
    const bar = root_.querySelector('.rd-bar');
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const act = b.dataset.rd;
      if (act === 'smaller' && at < count && size > 14) { size -= 1; prefs.size = size; build(); }
      if (act === 'larger' && at < count && size < 24) { size += 1; prefs.size = size; build(); }
      if (act === 'mark' && at < count) {
        if (marked >= 0 && marked !== at) jump(marked);
        else { marked = marked === at ? -1 : at; settle(); }
      }
      if (b.dataset.tone && at < count) {
        prefs.tone = b.dataset.tone;
        root_.dataset.tone = prefs.tone;
        bar.querySelectorAll('[data-tone]').forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.tone === prefs.tone)));
      }
    });

    /* Rebuild when the book changes width, once things settle. */
    let timer = 0;
    let lastWidth = 0;
    const observer = new ResizeObserver(() => {
      const w = refs.clip.clientWidth;
      if (w === lastWidth) return;
      lastWidth = w;
      clearTimeout(timer);
      timer = setTimeout(build, 150);
    });
    observer.observe(refs.clip);
    build();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(build);
    refs.book.focus({ preventScroll: true });

    return {
      turn,
      destroy() {
        alive = false;
        clearTimeout(timer);
        observer.disconnect();
      },
    };
  }

  function open(bookId) {
    const book = D.bookById(bookId);
    const sample = root.IFSamples[bookId];
    if (!book || !sample) return;
    if (session) session.destroy();
    const el_ = host();
    el_.dataset.tone = prefs.tone;
    el_.innerHTML = `<div class="reader-top"><p><strong>${esc(book.title)}</strong><span class="reader-by">${U.face(book.author)}<span>${esc(book.author)}</span></span></p>
        <button type="button" class="icon-btn" data-action="close-reader" aria-label="Close reader">${icon('close')}</button></div>
      <div class="rd-bar">
        <div class="rd-grp"><span>Text</span><button type="button" data-rd="smaller" aria-label="Smaller text">A−</button><button type="button" data-rd="larger" aria-label="Larger text">A+</button></div>
        <div class="rd-grp"><span>Paper</span>${TONES.map(([key, label]) => `<button type="button" data-tone="${key}" aria-pressed="${key === prefs.tone}">${label}</button>`).join('')}</div>
        <div class="rd-grp"><button type="button" data-rd="mark" aria-pressed="false">Bookmark</button></div>
      </div>
      <div class="rd-stage"><div class="rd-clip"><div class="rd-book" tabindex="0" role="group" aria-label="${esc(book.title)}, sample pages. Left and right arrow keys turn the page."></div></div></div>
      <div class="reader-foot"><div class="rd-nav"><button type="button" class="rd-arrow rd-prev" data-rd="prev" aria-label="Previous page">${icon('arrow')}</button><div class="rd-pips" role="group" aria-label="Position in the free pages"></div><button type="button" class="rd-arrow rd-next" data-rd="next" aria-label="Next page">${icon('arrow')}</button></div><p class="reader-label" aria-live="polite"></p></div>`;
    el_.showModal();
    session = create(book, sample);
  }

  function close() {
    if (host().open) host().close();
  }

  function turn(direction) {
    if (session) session.turn(direction);
  }

  function bind() {
    const el_ = host();
    el_.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight') turn(1);
      if (event.key === 'ArrowLeft') turn(-1);
    });
    el_.addEventListener('close', () => {
      if (session) session.destroy();
      session = null;
    });
  }

  root.IFReader = { open, close, turn, bind, has: (id) => Boolean(root.IFSamples[id]), FREE_PAGES };
})(window);
