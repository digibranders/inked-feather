/* The dashboard's line chart: a smooth line over a soft fill, the highest point marked, and a card
   that follows the pointer or the arrow keys. A screen asks for one with IFChart.place(), which
   returns its place in the page; the chart is drawn there as soon as the page holds it. */
(function (root) {
  'use strict';
  const F = root.IFFigures;
  const PAD = { top: 16, right: 16, bottom: 30, left: 52 };
  const HEAD = 58;
  const wanted = new Map();
  const escaped = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (value) => String(value).replace(/[&<>"']/g, (c) => escaped[c]);

  /* series: [{ value, label, short }]. open: the last point is not over yet. max: a fixed top.
     format writes a figure, axis writes one on the side, name says what is counted. */
  function place(id, config) {
    wanted.set(id, config);
    /* The space is held from the start, so the page does not jump while the chart is drawn. */
    return `<div class="ch" data-ch="${esc(id)}" style="min-height:${config.height + HEAD}px"></div>`;
  }

  function draw(box, { series, open, max, height, name, format, axis = format }) {
    const style = root.getComputedStyle(box);
    const width = Math.max(box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), 240);
    const values = series.map((d) => d.value);
    const top = max || F.niceCeiling(Math.max(...values, 0));
    const inner = width - PAD.left - PAD.right;
    const x = (i) => PAD.left + (series.length === 1 ? inner / 2 : (i * inner) / (series.length - 1));
    const y = (v) => height - PAD.bottom - (v / top) * (height - PAD.top - PAD.bottom);
    const spots = values.map((v, i) => [x(i), y(v)]);
    const highest = values.indexOf(Math.max(...values));
    /* An unfinished day is left out of the average and reached by a dashed step. */
    const unfinished = open && values.length > 1;
    const whole = unfinished ? values.slice(0, -1) : values;
    const average = Math.round(whole.reduce((a, b) => a + b, 0) / whole.length);
    const floor = y(0);
    const done = F.smoothPath(unfinished ? spots.slice(0, -1) : spots);
    const tail = unfinished ? `M${spots.at(-2)} L${spots.at(-1)}` : '';
    const area = spots.length > 1
      ? `<path d="${done}${unfinished ? `L${spots.at(-1)}` : ''}L${x(series.length - 1)} ${floor}L${x(0)} ${floor}Z" fill="url(#ch-fill-${box.dataset.ch})"/>` : '';
    const grid = [0, 1, 2, 3, 4].map((n) => {
      const at = y((top / 4) * n);
      return `<line class="ch-grid" x1="${PAD.left}" x2="${width - PAD.right}" y1="${at}" y2="${at}"/>
        <text class="ch-axis" x="${PAD.left - 10}" y="${at + 4}" text-anchor="end">${esc(axis(Math.round((top / 4) * n)))}</text>`;
    }).join('');
    const every = Math.ceil(series.length / Math.max(Math.floor(inner / 90), 2));
    const dates = series.map((d, i) => (i % every === 0
      ? `<text class="ch-axis" x="${x(i)}" y="${height - 6}" text-anchor="${i ? 'middle' : 'start'}">${esc(d.short)}</text>` : '')).join('');

    box.innerHTML = `<div class="ch-head">
        <p><span>Average</span><b>${esc(format(average))}</b></p>
        <p><span>Highest</span><b>${esc(format(values[highest]))}</b><em>${esc(series[highest].label)}</em></p>
      </div>
      <div class="ch-plot">
        <svg width="${width}" height="${height}" tabindex="0" role="img" aria-label="${esc(`${name}. Highest ${format(values[highest])}, ${series[highest].label}. Use the arrow keys to read each point.`)}">
          <defs><linearGradient id="ch-fill-${box.dataset.ch}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#2b5095" stop-opacity=".22"/><stop offset="1" stop-color="#2b5095" stop-opacity="0"/></linearGradient></defs>
          ${grid}${dates}
          <g class="ch-drawn">${area}<path class="ch-line" d="${done}"/>${tail ? `<path class="ch-line is-open" d="${tail}"/>` : ''}
            <circle class="ch-peak" cx="${spots[highest][0]}" cy="${spots[highest][1]}" r="3.5"/></g>
          <line class="ch-guide" y1="${PAD.top}" y2="${floor}" hidden></line><circle class="ch-dot" r="5.5" hidden></circle>
        </svg>
        <div class="ch-tip" aria-live="polite" hidden></div>
      </div>`;

    const svg = box.querySelector('svg');
    const tip = box.querySelector('.ch-tip');
    const marks = [tip, box.querySelector('.ch-guide'), box.querySelector('.ch-dot')];
    const [, guide, dot] = marks;
    let at = -1;
    const show = (i) => {
      at = i;
      tip.innerHTML = `<span>${esc(series[i].label)}${unfinished && i === series.length - 1 ? ' · so far' : ''}</span>
        <p><i></i>${esc(name)}<b>${esc(format(values[i]))}</b></p>`;
      marks.forEach((el) => el.removeAttribute('hidden'));
      guide.setAttribute('x1', x(i));
      guide.setAttribute('x2', x(i));
      dot.setAttribute('cx', x(i));
      dot.setAttribute('cy', y(values[i]));
      const wide = tip.offsetWidth;
      tip.style.left = `${x(i) + 14 + wide > width ? x(i) - 14 - wide : x(i) + 14}px`;
      tip.style.top = `${Math.min(Math.max(y(values[i]) - 30, 0), height - PAD.bottom - tip.offsetHeight)}px`;
    };
    const hide = () => { at = -1; marks.forEach((el) => el.setAttribute('hidden', '')); };
    const nearest = (event) => {
      const from = event.clientX - svg.getBoundingClientRect().left - PAD.left;
      return Math.min(Math.max(Math.round((from / inner) * (series.length - 1)), 0), series.length - 1);
    };
    ['pointermove', 'pointerdown'].forEach((type) => svg.addEventListener(type, (event) => show(nearest(event))));
    svg.addEventListener('pointerleave', hide);
    svg.addEventListener('blur', hide);
    svg.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { hide(); return; }
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      show(at < 0 ? series.length - 1 : Math.min(Math.max(at + step, 0), series.length - 1));
    });
  }

  /* Draws each chart waiting in the page, and again when its width changes. */
  function fill() {
    root.document.querySelectorAll('.ch[data-ch]:empty').forEach((box) => {
      const config = wanted.get(box.dataset.ch);
      if (!config || !config.series.length) return;
      draw(box, config);
      /* The line draws itself in from the left the first time. */
      if (!root.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const drawing = box.querySelector('.ch-drawn').animate([{ clipPath: 'inset(-10px 100% -10px 0)' }, { clipPath: 'inset(-10px 0 -10px 0)' }], { duration: 900, easing: 'cubic-bezier(.42, .03, .3, 1)' });
        /* A tab that is not being painted can hold this at its first frame. */
        root.setTimeout(() => drawing.finish(), 1200);
      }
      let width = box.clientWidth;
      new root.ResizeObserver(() => {
        if (!box.isConnected || box.clientWidth === width) return;
        width = box.clientWidth;
        draw(box, config);
      }).observe(box);
    });
  }
  new root.MutationObserver(fill).observe(root.document.getElementById('main'), { childList: true, subtree: true });

  root.IFChart = { place };
})(window);
