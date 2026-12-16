/* The date picker: a month of days with start and end boxes under it. Days are yyyy-mm-dd text,
   which sorts in date order. */
(function (root) {
  'use strict';

  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const pad = (n) => String(n).padStart(2, '0');
  const dayText = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const toDate = (text) => { const [y, m, d] = text.split('-').map(Number); return new Date(y, m - 1, d); };
  const realDay = (year, month, day) => {
    const date = new Date(year, month, day);
    return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day ? dayText(date) : null;
  };

  /* Whole weeks from Sunday, so the days either side of the month fill the first and last rows. */
  function gridDays(year, month) {
    const lead = new Date(year, month, 1).getDay();
    const length = new Date(year, month + 1, 0).getDate();
    const cells = Math.ceil((lead + length) / 7) * 7;
    return Array.from({ length: cells }, (_, i) => dayText(new Date(year, month, i + 1 - lead)));
  }

  function pickDay({ from, to }, day) {
    if (!from || to) return { from: day, to: '' };
    return day < from ? { from: day, to: from } : { from, to: day };
  }

  function dayState(day, { from, to, today }) {
    if (day > today) return 'off';
    if (day === from) return !to || to === from ? 'single' : 'start';
    if (day === to) return 'end';
    return from && to && day > from && day < to ? 'inside' : '';
  }

  /* "Dec 9, 2026", "9 December 2026" or "2026-12-09". */
  function readDate(text) {
    const said = String(text || '').trim().toLowerCase();
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(said);
    if (iso) return realDay(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    const monthFirst = /^([a-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(said);
    const dayFirst = /^(\d{1,2})\s+([a-z]{3,})\.?,?\s+(\d{4})$/.exec(said);
    if (!monthFirst && !dayFirst) return null;
    const [name, day, year] = monthFirst ? [monthFirst[1], monthFirst[2], monthFirst[3]] : [dayFirst[2], dayFirst[1], dayFirst[3]];
    const month = MONTHS.indexOf(name.slice(0, 3));
    return month < 0 ? null : realDay(Number(year), month, Number(day));
  }

  const showDate = (day) => (day ? toDate(day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

  /* The month and its days; redrawn on its own so the boxes below keep what is being typed. */
  function monthHtml({ view, from, to }, today, icon) {
    const latest = dayText(view).slice(0, 7) >= today.slice(0, 7);
    const month = dayText(view).slice(0, 7);
    const days = gridDays(view.getFullYear(), view.getMonth()).map((day) => {
      const mode = dayState(day, { from, to, today });
      const full = toDate(day).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
      const classes = ['cal-day', mode && `is-${mode}`, day === today && 'is-today', !day.startsWith(month) && 'is-outside'].filter(Boolean).join(' ');
      return `<button type="button" class="${classes}" data-action="traffic-day" data-value="${day}" aria-label="${full}"
        aria-pressed="${['single', 'start', 'end', 'inside'].includes(mode)}" ${mode === 'off' ? 'disabled' : ''}>${Number(day.slice(8))}</button>`;
    }).join('');
    return `<div class="cal-head"><p>${view.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</p>
        <button type="button" class="icon-btn cal-back" data-action="traffic-month" data-value="-1" aria-label="Earlier month">${icon('chevron')}</button>
        <button type="button" class="icon-btn" data-action="traffic-month" data-value="1" aria-label="Later month" ${latest ? 'disabled' : ''}>${icon('chevron')}</button></div>
      <div class="cal-week" aria-hidden="true">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<span>${d}</span>`).join('')}</div>
      <div class="cal-days">${days}</div>`;
  }

  function panelHtml(state, today, icon) {
    const box = (id, label, day) => `<label class="cal-row">${label}<input class="cal-input" id="cal-${id}-date" value="${showDate(day)}" aria-label="${label} date" autocomplete="off" spellcheck="false"></label>`;
    return `<div id="cal-month">${monthHtml(state, today, icon)}</div>
      <div class="cal-fields">${box('from', 'Start', state.from)}${box('to', 'End', state.to || state.from)}
        <button type="button" class="btn cal-apply" data-action="traffic-dates">Apply <kbd aria-hidden="true">↵</kbd></button></div>`;
  }

  const api = { dayText, toDate, gridDays, pickDay, dayState, readDate, showDate, monthHtml, panelHtml };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.IFCalendar = api;
})(typeof window !== 'undefined' ? window : globalThis);
