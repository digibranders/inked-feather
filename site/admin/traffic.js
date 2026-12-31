/* The web analytics page: three totals over a chart, then panels of the top entries.
   screens.js calls this once with the same helpers it was given. */
(function (root) {
  'use strict';

  const METRICS = [['visitors', 'Visitors'], ['views', 'Page views'], ['bounceRate', 'Bounce rate']];
  const PERIODS = [
    ['today', 'Today'], ['yesterday', 'Yesterday'], ['7', 'Last 7 days'], ['30', 'Last 30 days'],
    ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom dates'],
  ];
  const GROUPS = { day: 'Day', week: 'Week', month: 'Month' };
  const FLAGS = {
    India: '🇮🇳', 'United States': '🇺🇸', 'United Kingdom': '🇬🇧', 'United Arab Emirates': '🇦🇪', Singapore: '🇸🇬', Canada: '🇨🇦',
    Australia: '🇦🇺', Nepal: '🇳🇵', Bangladesh: '🇧🇩', 'Sri Lanka': '🇱🇰', Pakistan: '🇵🇰', Germany: '🇩🇪', France: '🇫🇷', Netherlands: '🇳🇱',
  };
  /* Referrer logos are drawn here, so no visitor's referrer is ever sent out to fetch an icon. */
  const LOGOS = {
    google: '<path fill="#4285f4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34a853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#fbbc05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#ea4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>',
    instagram: '<defs><linearGradient id="ig-ID" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#feda75"/><stop offset=".3" stop-color="#fa7e1e"/><stop offset=".55" stop-color="#d62976"/><stop offset=".8" stop-color="#962fbf"/><stop offset="1" stop-color="#4f5bd5"/></linearGradient></defs><path fill="url(#ig-ID)" d="M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077"/>',
    facebook: '<path fill="#1877f2" d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"/>',
    x: '<path fill="#000" d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z"/>',
    whatsapp: '<path fill="#25d366" d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/>',
    linkedin: '<path fill="#0a66c2" d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>',
    other: '<g fill="none" stroke="#6b7280" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20"/></g>',
  };
  /* A gradient is found by id, so every copy of the logo needs its own. */
  let drawn = 0;
  const logo = (brand) => {
    drawn += 1;
    return `<svg class="wa-logo" viewBox="0 0 24 24" aria-hidden="true">${LOGOS[brand || 'other'].replace(/ig-ID/g, `ig-${drawn}`)}</svg>`;
  };
  /* Browser logos are files in logos/. One without a file gets the globe. */
  const BROWSERS = { Chrome: 'chrome', Safari: 'safari', Firefox: 'firefox' };
  const browserLogo = (name) => (BROWSERS[name] ? `<img class="wa-logo" src="logos/${BROWSERS[name]}.svg" alt="">` : logo(null));
  /* Each panel: what it reads from the summary, and whether it shows counts or shares. */
  const PANELS = {
    pages: { title: 'Pages', column: 'Page', rows: (s) => s.pages },
    sources: { title: 'Referrers', column: 'Referrer', rows: (s) => s.sources.filter((r) => r.name !== 'Direct'), logo: (name) => logo(root.IFAnalytics.brandOf(name)) },
    countries: { title: 'Countries', column: 'Country', rows: (s) => s.countries, share: true, label: (name) => `${FLAGS[name] || '🏳️'} ${name}` },
    devices: { title: 'Devices', column: 'Device', rows: (s) => s.devices, share: true },
    browsers: { title: 'Browsers', column: 'Browser', rows: (s) => s.browsers, share: true, logo: browserLogo },
  };
  const SHOWN = 7;

  root.IFTraffic = function install(app) {
    const { D, ui, esc, day, icon, thumb, select, showDrawer, allowed, render, toast } = app;
    const T = root.IFAnalytics;
    const C = root.IFCalendar;
    Object.assign(ui, { analytics: { metric: 'visitors', period: '30', group: 'day', from: '', to: '', client: 'devices' } });

    /* The figures last fetched from the server, and what stopped the next fetch, if anything did. */
    let report = null;
    let problem = '';
    let fetching = '';
    const FRESH = 30000;
    const range = () => T.rangeFor(ui.analytics.period, new Date(), ui.analytics) || T.rangeFor('30');
    const dateText = (d) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    const periodText = () => {
      const { from, to } = range();
      return from.getTime() === to.getTime() ? dateText(from) : `${dateText(from)} to ${dateText(to)}`;
    };
    const pointText = (date, group) => {
      if (group === 'hour') return `${String(date.getHours()).padStart(2, '0')}:00`;
      if (group === 'month') return date.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
      return day(date);
    };
    const groups = () => { const { from, to } = range(); return T.groupsFor(from, to); };
    const groupShown = () => (groups().includes(ui.analytics.group) ? ui.analytics.group : groups()[0]);
    const query = () => {
      const { from, to } = range();
      return new URLSearchParams({ from: C.dayText(from), to: C.dayText(to), group: groupShown() }).toString();
    };
    /* The figures for what is on screen, or null while they are being fetched. */
    const summary = () => (report && report.query === query() ? report.summary : null);
    const counted = () => (ui.analytics.metric === 'views' ? 'views' : 'visitors');
    const figure = (n) => (n >= 10000 ? `${(n / 1000).toFixed(1)}K` : n.toLocaleString('en-IN'));

    function entries(panel, s) {
      const field = counted();
      const rows = [...panel.rows(s)].sort((a, b) => b[field] - a[field] || a.name.localeCompare(b.name));
      const whole = rows.reduce((n, r) => n + r[field], 0) || 1;
      const top = rows.length ? rows[0][field] : 1;
      return rows.map((r) => {
        const share = (r[field] / whole) * 100;
        return {
          name: r.name, label: panel.label ? panel.label(r.name) : r.name, count: r[field], bar: Math.max((r[field] / top) * 100, 2),
          logo: panel.logo ? panel.logo(r.name) : '',
          value: panel.share ? `${share > 0 && share < 1 ? '<1' : Math.round(share)}%` : figure(r[field]),
        };
      });
    }
    const list = (rows) => `<ul class="wa-rows">${rows.map((r) => `<li class="wa-row"><span class="wa-name" style="--share:${r.bar.toFixed(1)}%" title="${esc(r.name)}">${r.logo}${esc(r.label)}</span><b>${r.value}</b></li>`).join('')}</ul>`;

    /* The full list behind "View all": pages by their names, with a book's cover, and a box to find one. */
    function places(id, rows) {
      const { column } = PANELS[id];
      const items = rows.map((r) => {
        const page = id === 'pages' ? root.IFFigures.describePage(r.name, (bookId) => D.bookById(bookId)) : null;
        const name = page ? page.name : r.label;
        const art = page && page.bookId ? `<span class="wa-art">${thumb(page.bookId)}</span>` : r.logo ? `<span class="wa-art is-logo">${r.logo}</span>` : '';
        return `<li class="wa-place${art ? ' has-art' : ''}" data-find="${esc(`${name} ${r.name}`.toLowerCase())}">${art}
          <span class="wa-what"><span>${esc(name)}</span>${page && name !== r.name ? `<small>${esc(r.name)}</small>` : ''}</span>
          <b>${r.value}</b><i style="--share:${r.bar.toFixed(1)}%"></i></li>`;
      }).join('');
      return `<label class="field wa-find">${icon('search')}<span class="sr-only">Find a ${column.toLowerCase()}</span><input type="search" placeholder="Find a ${column.toLowerCase()}" autocomplete="off"></label>
        <p class="wa-columns"><span>${column}</span><span>${counted() === 'views' ? 'Views' : 'Visitors'}</span></p>
        <ul class="wa-places">${items}</ul><p class="hint wa-none" hidden>Nothing by that name.</p>`;
    }
    document.addEventListener('input', (event) => {
      if (!event.target.matches('.wa-find input')) return;
      const wanted = event.target.value.trim().toLowerCase();
      const panel = event.target.closest('.drawer-body');
      panel.querySelectorAll('.wa-place').forEach((row) => { row.hidden = !row.dataset.find.includes(wanted); });
      panel.querySelector('.wa-none').hidden = Boolean(panel.querySelector('.wa-place:not([hidden])'));
    });

    function panelHtml(id, s, { choices = null } = {}) {
      const panel = PANELS[id];
      const rows = entries(panel, s);
      const title = choices
        ? `<div class="wa-switch" role="tablist">${choices.map((c) => `<button type="button" role="tab" data-action="traffic-client" data-value="${c}" aria-selected="${c === id}">${PANELS[c].title}</button>`).join('')}</div>`
        : `<h2>${panel.title}</h2>`;
      return `<section class="wa-panel"><div class="wa-panel-head">${title}<span>${counted() === 'views' ? 'Views' : 'Visitors'}</span></div>
        ${rows.length ? list(rows.slice(0, SHOWN)) : '<p class="wa-empty">Nothing yet.</p>'}
        ${rows.length ? `<button type="button" class="btn wa-more" data-action="open" data-target="traffic:${id}">View all</button>` : ''}</section>`;
    }

    function metricHtml([id, label], s) {
      const change = s.change[id];
      /* A falling bounce rate is the good direction. */
      const tone = !change ? '' : (change > 0) === (id !== 'bounceRate') ? 'is-good' : 'is-bad';
      const delta = change === null ? '' : `<em class="wa-delta ${tone}">${change > 0 ? '+' : ''}${change}%</em>`;
      return `<button type="button" role="tab" class="wa-metric" data-action="traffic-metric" data-value="${id}" aria-selected="${ui.analytics.metric === id}">
        <span>${label}</span><strong class="num">${id === 'bounceRate' ? `${s[id]}%` : figure(s[id])}</strong>${delta}</button>`;
    }

    function areaChart({ series, group }) {
      const id = ui.analytics.metric;
      const percent = id === 'bounceRate';
      const named = (d) => (group === 'week' ? `Week from ${pointText(d.date, group)}` : pointText(d.date, group));
      const written = (v) => (percent ? `${v}%` : v.toLocaleString('en-IN'));
      return root.IFChart.place('traffic', {
        series: series.map((d) => ({ value: d[id], label: named(d), short: pointText(d.date, group) })),
        /* A period that reaches today is not over yet, so the line into its last point is dashed. */
        open: range().to.toDateString() === new Date().toDateString(),
        max: percent ? 100 : undefined,
        height: 250,
        name: METRICS.find(([m]) => m === id)[1],
        format: written,
        axis: percent ? written : figure,
      });
    }

    /* The calendar is redrawn on its own, so choosing a day does not rebuild the page. */
    let calendar = null;
    let shownPeriod = ui.analytics.period;
    const box = () => document.getElementById('wa-cal');
    const today = () => C.dayText(new Date());
    const dayButton = (day) => box().querySelector(`[data-value="${day}"]:not([disabled])`);
    function focusDay(day) {
      (dayButton(day) || box().querySelector('.cal-day:not([disabled])')).focus();
    }
    function drawCalendar() {
      const el = box();
      if (!el) return;
      el.hidden = !calendar;
      el.innerHTML = calendar ? C.panelHtml(calendar, today(), icon) : '';
      document.querySelector('.wa-range').setAttribute('aria-expanded', String(Boolean(calendar)));
    }
    function drawMonth() { document.getElementById('cal-month').innerHTML = C.monthHtml(calendar, today(), icon); }
    const showMonthOf = (day) => { const date = C.toDate(day); calendar.view = new Date(date.getFullYear(), date.getMonth(), 1); };
    function openCalendar() {
      const { from, to } = range();
      calendar = { from: C.dayText(from), to: C.dayText(to) };
      showMonthOf(calendar.to);
      drawCalendar();
      focusDay(calendar.to);
    }
    /* What is in the two boxes, or null with the wrong box marked. */
    function readBoxes() {
      const read = {};
      let good = true;
      ['from', 'to'].forEach((key) => {
        const input = document.getElementById(`cal-${key}-date`);
        const value = C.readDate(input.value);
        const wrong = !value || value > today();
        input.setAttribute('aria-invalid', String(wrong));
        if (wrong) good = false;
        read[key] = value;
      });
      return good ? read : null;
    }
    document.addEventListener('change', (event) => {
      if (!calendar || !event.target.classList.contains('cal-input')) return;
      const read = readBoxes();
      if (!read) return;
      Object.assign(calendar, read);
      showMonthOf(event.target.id.startsWith('cal-from') ? read.from : read.to);
      drawMonth();
    });
    function closeCalendar(refocus) {
      if (!calendar) return;
      calendar = null;
      drawCalendar();
      if (refocus) document.querySelector('.wa-range').focus();
    }
    /* composedPath still knows where a clicked day sat after the calendar has been redrawn. */
    document.addEventListener('click', (event) => {
      if (calendar && !event.composedPath().some((node) => node.classList && node.classList.contains('wa-pick'))) closeCalendar();
    });
    document.addEventListener('keydown', (event) => {
      if (!calendar) return;
      if (event.key === 'Escape') { event.preventDefault(); closeCalendar(true); return; }
      if (event.key === 'Enter' && event.target.classList.contains('cal-input')) { event.preventDefault(); app.actions['traffic-dates'](); return; }
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
      const at = event.target.closest && event.target.closest('.cal-day');
      if (!step || !at) return;
      event.preventDefault();
      const next = C.toDate(at.dataset.value);
      next.setDate(next.getDate() + step);
      if (next > new Date()) return;
      const day = C.dayText(next);
      if (!dayButton(day)) { showMonthOf(day); drawMonth(); }
      focusDay(day);
    });

    /* The calendar button and the list of periods, joined as one control. */
    const periodPicker = () => `<div class="wa-pick"><div class="wa-seg"><button type="button" class="wa-range" data-action="traffic-calendar" aria-label="Choose dates" aria-haspopup="dialog" aria-expanded="false" aria-controls="wa-cal">${icon('calendar')}</button>
      ${select('analytics.period', ui.analytics.period, 'Period', PERIODS)}</div><div class="cal" id="wa-cal" role="dialog" aria-label="Choose dates" hidden></div></div>`;

    /* The dates being shown, and how to break the chart up. */
    function periodBar() {
      const choices = groups().filter((g) => GROUPS[g]);
      const switcher = choices.length > 1
        ? `<div class="wa-switch" role="tablist" aria-label="Group the chart by">${choices.map((g) => `<button type="button" role="tab" data-action="traffic-group" data-value="${g}" aria-selected="${g === groupShown()}">${GROUPS[g]}</button>`).join('')}</div>` : '';
      return `<div class="wa-bar"><p class="wa-period num">${periodText()}</p>${switcher}</div>`;
    }

    function analytics() {
      calendar = null;
      /* Picking "Custom dates" from the list goes straight to the calendar. */
      if (ui.analytics.period === 'custom' && shownPeriod !== 'custom') {
        root.setTimeout(openCalendar, 0);
      }
      shownPeriod = ui.analytics.period;
      load();
      return `<div class="wa">
        <div class="wa-head"><div><h1>Web Analytics</h1><p class="wa-site" id="wa-site">${siteLine()}</p></div>
          <div class="wa-controls">${periodPicker()}</div></div>
        ${periodBar()}
        <div class="wa-body" id="wa-body">${bodyHtml()}</div>
      </div>`;
    }

    function siteLine() {
      if (!summary()) return '<span>Visits to the store</span>';
      return `<span>${report.sample ? 'Sample traffic, plus real visits to the store' : 'Visits to the store'}</span>
        <span class="wa-online"><span class="dot is-green"></span>${report.online} online</span>`;
    }

    const notice = (title, inside) => `<section class="panel wa-notice"><h2>${title}</h2>${inside}</section>`;
    function bodyHtml() {
      if (problem === 'signin' && root.IFServer) return notice('Please sign in again', '<p><a class="btn btn-primary" href="/staff/sign-in">Sign in</a></p>');
      if (problem === 'signin') {
        return notice('Enter the analytics password', `<p>The figures are kept on the server. The password is in the file server/.env.</p>
          <form class="wa-signin" data-form="signin-analytics"><label class="field"><input type="password" name="password" autocomplete="current-password" aria-label="Analytics password" required></label>
            <button type="submit" class="btn btn-primary">Show figures</button></form><p class="error" role="alert"></p>`);
      }
      if (problem) {
        return notice('The figures could not be loaded', `<p>Check that the server and its database are running.</p>
          <button type="button" class="btn" data-action="traffic-retry">Try again</button>`);
      }
      const s = summary();
      if (!s) return '<p class="wa-empty">Loading the figures…</p>';
      return `<section class="panel"><div class="wa-metrics" role="tablist">${METRICS.map((m) => metricHtml(m, s)).join('')}</div>${areaChart(s)}</section>
        <div class="wa-grid">${panelHtml('pages', s)}${panelHtml('sources', s)}${panelHtml('countries', s)}${panelHtml(ui.analytics.client, s, { choices: ['devices', 'browsers'] })}</div>`;
    }

    /* Only the figures are redrawn when they arrive, so an open calendar is left alone. */
    function paint() {
      const body = document.getElementById('wa-body');
      if (!body) return;
      body.innerHTML = bodyHtml();
      document.getElementById('wa-site').innerHTML = siteLine();
    }

    async function load() {
      const wanted = query();
      if (fetching === wanted || (!problem && report && report.query === wanted && Date.now() - report.at < FRESH)) return;
      fetching = wanted;
      let next = '';
      try {
        const response = await root.fetch(`/api/report?${wanted}`);
        if (response.status === 401) next = 'signin';
        else if (!response.ok) next = 'offline';
        else {
          const found = await response.json();
          found.summary.series.forEach((point) => { point.date = new Date(point.date); });
          if (wanted === query()) report = { ...found, query: wanted, at: Date.now() };
        }
      } catch { next = 'offline'; }
      if (fetching === wanted) fetching = '';
      /* A slower answer for a period no longer on screen changes nothing. */
      if (wanted !== query()) return;
      problem = next;
      paint();
    }

    async function signIn(form) {
      const slot = form.parentNode.querySelector('.error');
      let response = null;
      try {
        response = await root.fetch('/api/session', { method: 'POST', body: JSON.stringify({ password: form.elements.password.value }) });
      } catch { /* told below */ }
      if (!response || !response.ok) {
        slot.textContent = !response ? 'The server could not be reached' : response.status === 429 ? 'Too many tries. Wait 15 minutes.' : 'That password is not right';
        return;
      }
      problem = '';
      paint();
      load();
    }
    /* Choosing something here redraws the whole page. For a moment it is shorter than it was, and the
       browser would pull the view up to fit, so its height is held until it is drawn again. */
    document.addEventListener('click', (event) => {
      if (!event.target.closest('#main [data-action^="traffic-"]')) return;
      const main = document.getElementById('main');
      main.style.minHeight = `${main.offsetHeight}px`;
      root.setTimeout(() => { main.style.minHeight = ''; }, 400);
    }, true);

    app.forms['signin-analytics'] = (form) => { signIn(form); };

    app.drawers.traffic = (id) => {
      const panel = PANELS[id];
      const s = summary();
      if (!panel || !s || !allowed('sales.view')) return;
      showDrawer(esc(panel.title), `<p class="hint">${periodText()}</p>${places(id, entries(panel, s))}`,
        `<button type="button" class="btn" data-action="traffic-export" data-value="${id}">${icon('download')}Export CSV</button>`);
    };
    const csvCell = (value) => {
      const text = String(value);
      /* A leading =, +, - or @ would run as a formula in a spreadsheet. */
      return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
    };
    app.actions['traffic-export'] = (el) => {
      const id = el.dataset.value;
      const s = summary();
      if (!s) return;
      const rows = [[PANELS[id].column, counted() === 'views' ? 'Page views' : 'Visitors'], ...entries(PANELS[id], s).map((r) => [r.name, r.count])];
      const url = URL.createObjectURL(new Blob([`﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: `inked-feather-${id}.csv` });
      link.click();
      URL.revokeObjectURL(url);
    };
    app.actions['traffic-metric'] = (el) => { ui.analytics.metric = el.dataset.value; render(); };
    app.actions['traffic-group'] = (el) => { ui.analytics.group = el.dataset.value; render(); };
    app.actions['traffic-calendar'] = () => (calendar ? closeCalendar(true) : openCalendar());
    function showDates(chosen) {
      Object.assign(ui.analytics, { period: 'custom' }, chosen);
      calendar = null;
      shownPeriod = 'custom';
      render();
      document.querySelector('.wa-range').focus();
    }
    /* The first click redraws the month, so a double click is told apart by the day and the time between. */
    let clicked = { day: '', at: 0 };
    app.actions['traffic-day'] = (el) => {
      const day = el.dataset.value;
      const twice = clicked.day === day && Date.now() - clicked.at < 400;
      clicked = { day, at: Date.now() };
      if (twice) { showDates({ from: day, to: day }); return; }
      Object.assign(calendar, C.pickDay(calendar, day));
      document.getElementById('cal-from-date').value = C.showDate(calendar.from);
      document.getElementById('cal-to-date').value = C.showDate(calendar.to || calendar.from);
      drawMonth();
      focusDay(el.dataset.value);
    };
    app.actions['traffic-month'] = (el) => {
      calendar.view = new Date(calendar.view.getFullYear(), calendar.view.getMonth() + Number(el.dataset.value), 1);
      drawMonth();
      (box().querySelector(`[data-action="traffic-month"][data-value="${el.dataset.value}"]:not([disabled])`) || box().querySelector('.cal-back')).focus();
    };
    app.actions['traffic-dates'] = () => {
      if (!calendar) return;
      const read = readBoxes();
      if (!read) { toast('Check the date marked in red'); return; }
      showDates(read);
    };
    app.actions['traffic-retry'] = () => { problem = ''; paint(); load(); };
    app.actions['traffic-client'] = (el) => { ui.analytics.client = el.dataset.value; render(); };

    app.PAGE_VIEWS.analytics = analytics;
    app.PAGE_PERMS.analytics = 'sales.view';
    app.DRAWER_PERMS.traffic = 'sales.view';
    Object.assign(app.ACTION_PERMS, { 'traffic-metric': 'sales.view', 'traffic-client': 'sales.view', 'traffic-group': 'sales.view', 'traffic-dates': 'sales.view', 'traffic-calendar': 'sales.view', 'traffic-day': 'sales.view', 'traffic-month': 'sales.view', 'traffic-export': 'sales.view', 'traffic-retry': 'sales.view' });
  };
})(window);
