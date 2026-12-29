/* Customers, messages, reviews and searches on the real server. Each button asks the server, which checks the role, keeps
   the rules and answers with what is really saved. Without a server the sample screens in admin.js and screens.js are used. */
(function (root) {
  'use strict';

  root.IFLiveReaders = function install(app) {
    const { B, D, P, store, ui, esc, money, day, time, thumb, head, tabs, searchField, showDrawer, allowed, toast, render } = app;
    const table = (headings, rows, empty) => `<div class="table-wrap">${rows.length
      ? `<table><thead><tr>${headings.map(([text, cls = '']) => `<th class="${cls}">${text}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`
      : `<p class="empty">${empty}</p>`}</div>`;
    const opener = (target, text, sub = '') => `<button type="button" class="row-btn" data-action="open" data-target="${esc(target)}">${text}</button>${sub ? `<span class="cell-sub">${sub}</span>` : ''}`;
    const error = '<p class="error" role="alert"></p>';
    const value = (form, name) => form.elements[name].value.trim();
    const when = (iso) => `${day(iso)}, ${time(iso)}`;
    const ago = (iso) => {
      const hours = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 3600000));
      return hours < 1 ? 'Just now' : hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
    };
    const stars = (n) => `<span class="stars" role="img" aria-label="${n} out of 5">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>`;
    /* Whatever the server answers, the screen then shows what is saved, so a refused change never looks done. */
    async function change(path, body, message, after = () => {}) {
      try { await P.send('POST', path, { body }); } finally {
        render();
        after();
      }
      toast(message);
    }

    /* ---- customers: from their orders, with what staff keep about them ---- */
    const people = () => B.customers(store.orders);
    const recordOf = (c) => store.customers.find((r) => r.phone === c.phone) || store.customers.find((r) => c.email && r.email === c.email);
    const blockedBy = (c) => store.customers.find((r) => r.blocked && (r.phone === c.phone || (c.email && r.email === c.email)));
    /* A blocked customer stays in the list after their orders are too old to show, so they can be allowed again. */
    const older = () => {
      const seen = people();
      return store.customers.filter((r) => (r.blocked || r.note) && !seen.some((c) => c.phone === r.phone || (c.email && c.email === r.email)));
    };
    function customerList() {
      const q = ui.customers.q.trim().toLowerCase();
      const match = (...texts) => !q || texts.join(' ').toLowerCase().includes(q);
      const now = people().filter((c) => match(c.name, c.city, c.pincode, c.phone, c.email)).map((c) => `<tr data-open="customer:${esc(c.key)}"><td>${opener(`customer:${c.key}`, esc(c.name), blockedBy(c) ? 'Blocked from ordering' : '')}</td><td class="hide-sm">${esc(c.city)}</td><td class="r num">${c.orders}</td><td class="r num">${money(c.spent)}</td><td class="r num hide-sm">${c.returns || '–'}</td><td class="r num hide-md">${day(c.last)}</td></tr>`);
      const before = older().filter((r) => match(r.name, r.phone, r.email)).map((r) => `<tr data-open="customer:r:${esc(r.id)}"><td>${opener(`customer:r:${r.id}`, esc(r.name), r.blocked ? 'Blocked from ordering' : 'No recent orders')}</td><td class="hide-sm">–</td><td class="r num">–</td><td class="r num">–</td><td class="r num hide-sm">–</td><td class="r num hide-md">–</td></tr>`);
      return table([['Customer'], ['City', 'hide-sm'], ['Orders', 'r'], ['Spent', 'r'], ['Returns', 'r hide-sm'], ['Last order', 'r hide-md']], [...now, ...before], q ? 'No customer matches that.' : 'No one has ordered yet.');
    }
    const customers = () => {
      const n = people().length;
      return `${head('Customers', `${n} ${n === 1 ? 'person has' : 'people have'} ordered in the last 90 days`)}
        <div class="tools">${searchField('customers', ui.customers.q, 'Search name, city, phone or email')}</div><div id="list">${customerList()}</div>`;
    };
    const heldSection = (r) => `<div class="section form"><h3>Blocked from ordering</h3><p class="prose">${esc(r.blocked)}</p><div><button type="button" class="btn" data-action="customer-unblock" data-id="${esc(r.id)}">Allow orders again</button></div></div>`;
    const contact = (c) => `<dt>Phone</dt><dd class="num">${esc(c.phone || '–')}</dd><dt>Email</dt><dd class="break">${esc(c.email || '–')}</dd>`;
    function customerDrawer(key) {
      const kept = key.startsWith('r:') && store.customers.find((r) => `r:${r.id}` === key);
      if (kept) {
        showDrawer(esc(kept.name), `<div class="section"><dl class="kv">${contact(kept)}</dl></div>${kept.blocked ? heldSection(kept) : ''}${kept.note ? `<div class="section"><h3>Note for staff</h3><p class="prose">${esc(kept.note)}</p></div>` : ''}<div class="section"><p class="hint">They have not ordered in the last 90 days.</p></div>`);
        return;
      }
      const c = people().find((x) => x.key === key);
      if (!c) return;
      const own = store.orders.filter((o) => B.customerKey(o) === key);
      const [first] = own;
      const held = blockedBy(c);
      const record = recordOf(c);
      showDrawer(esc(c.name), `<div class="section"><dl class="kv">${contact(c)}<dt>Address</dt><dd>${esc([first.street, c.city, c.pincode].filter(Boolean).join(', ') || '–')}</dd><dt>Spent</dt><dd class="num">${money(c.spent)} over ${c.orders} ${c.orders === 1 ? 'order' : 'orders'}</dd></dl></div>
        <form class="section form" data-form="note" data-id="${esc(first.id)}" novalidate><label>Note for staff<textarea name="note" rows="3" maxlength="500">${esc(record ? record.note : '')}</textarea></label>${error}<div><button type="submit" class="btn btn-primary">Save note</button></div></form>
        <div class="section"><h3>Orders</h3>${own.slice(0, 12).map((o) => `<div class="line-item"><span>${allowed('orders.view') ? opener(`order:${o.id}`, o.id) : `<span class="cell-main num">${esc(o.id)}</span>`}<span class="cell-sub">${day(o.placed)} · ${esc(o.status.replace(/_/g, ' '))}</span></span><span class="num">${money(o.total)}</span></div>`).join('')}</div>
        ${held ? heldSection(held) : `<form class="section form" data-form="block" data-id="${esc(first.id)}" novalidate><h3>Block this customer</h3><label>Why<textarea name="reason" rows="2" maxlength="200" placeholder="For example: refused three parcels"></textarea></label>${error}<div><button type="submit" class="btn">Block from ordering</button></div>
          <p class="hint">They cannot place new orders with this phone number or email. Orders already placed carry on.</p></form>`}`);
    }

    /* ---- messages, feedback and the newsletter ---- */
    const open = (m) => m.status === 'new';
    const from = (m) => m.name || m.email || 'A visitor';
    const BOXES = {
      new: ['Waiting', (m) => open(m) && m.kind === 'contact', 'No one is waiting for a reply.'],
      feedback: ['Feedback', (m) => open(m) && m.kind === 'feedback', 'No new feedback.'],
      done: ['Done', (m) => !open(m), 'Nothing answered or closed yet.'],
    };
    const messageRow = (m) => `<tr data-open="message:${esc(m.id)}"><td>${opener(`message:${m.id}`, esc(from(m)), m.rating ? `${stars(m.rating)} ${esc(m.topic)}` : esc(m.topic))}</td><td class="hide-md cell-clip">${esc(m.text)}</td><td class="r num">${ago(m.createdAt)}</td></tr>`;
    const subscriberRow = (n) => `<tr><td class="wrap"><span class="cell-main">${esc(n.email)}</span><span class="cell-sub">${n.confirmed ? `Joined ${day(n.at)}` : 'Has not opened the link yet'}</span></td><td class="r"><button type="button" class="btn" data-action="newsletter-leave" data-email="${esc(n.email)}">Remove</button></td></tr>`;
    const inbox = () => {
      const tab = ui.inbox.tab;
      const joined = store.newsletter.filter((n) => n.confirmed);
      const list = tab === 'newsletter' ? [] : store.messages.filter(BOXES[tab][1]);
      return `${head('Messages', 'From the store’s contact page, feedback form and newsletter', tab === 'newsletter' && joined.length ? '<button type="button" class="btn" data-action="newsletter-export">Export CSV</button>' : '')}
        ${tabs('inbox', tab, [...Object.entries(BOXES).map(([key, [label, test]]) => [key, label, store.messages.filter(test).length]), ['newsletter', 'Newsletter', joined.length]])}
        ${tab === 'newsletter' ? `${table([['Email'], ['<span class="sr-only">Actions</span>', 'r']], store.newsletter.map(subscriberRow), 'No one has joined the newsletter yet.')}
          <p class="hint">Someone is on the list once they open the link in our email. Export leaves out everyone who has not.</p>`
    : table([['From'], ['Message', 'hide-md'], ['Received', 'r']], list.map(messageRow), BOXES[tab][2])}`;
    };
    function messageDrawer(id) {
      const m = store.messages.find((x) => x.id === id);
      if (!m) return;
      const close = `<button type="button" class="btn" data-action="message-close" data-id="${esc(m.id)}">Close without a reply</button>`;
      const reply = m.email
        ? `<form class="section form" data-form="reply" data-id="${esc(m.id)}" novalidate><label>Your reply<textarea name="reply" rows="6" maxlength="2000"></textarea></label>${error}
            <div class="actions"><button type="submit" class="btn btn-primary">Send reply</button>${close}</div><p class="hint">It is sent by email to ${esc(m.email)}.</p></form>`
        : `<div class="section"><p class="hint">They left no email, so there is nowhere to send a reply.</p><div class="actions">${close}</div></div>`;
      showDrawer(esc(from(m)), `<div class="section"><dl class="kv"><dt>Email</dt><dd class="break">${esc(m.email || '–')}</dd><dt>About</dt><dd>${esc(m.topic)}</dd>${m.rating ? `<dt>Rating</dt><dd>${stars(m.rating)}</dd>` : ''}<dt>Received</dt><dd>${when(m.createdAt)}</dd></dl></div>
        <div class="section"><h3>Message</h3><p class="prose">${esc(m.text) || 'They wrote nothing more.'}</p></div>
        ${open(m) ? reply : m.reply ? `<div class="section"><h3>Your reply</h3><p class="prose">${esc(m.reply)}</p></div>` : '<div class="section"><p class="hint">Closed without a reply.</p></div>'}`);
    }

    /* ---- reviews ---- */
    const decide = (r, state, label, tone = '') => `<button type="button" class="btn ${tone}" data-action="review" data-id="${esc(r.id)}" data-state="${state}">${label}</button>`;
    const reviewItem = (r) => {
      const book = D.bookById(r.bookId);
      return `<li class="review-item">${thumb(r.bookId)}<div class="review-body"><div class="review-top"><span class="cell-main">${esc(book ? book.title : r.bookId)}</span>${stars(r.rating)}</div>
        <p class="cell-main">${esc(r.title)}</p><p class="prose">${esc(r.text)}</p><span class="cell-sub">${esc(r.reviewer)} · bought this book · ${ago(r.at)}</span></div>
        <div class="actions">${r.state === 'approved' ? '' : decide(r, 'approved', r.state === 'hidden' ? 'Show' : 'Approve', r.state === 'pending' ? 'btn-primary' : '')}${r.state === 'hidden' ? '' : decide(r, 'hidden', 'Hide')}</div></li>`;
    };
    const REVIEW_TABS = [['pending', 'Waiting', 'No review is waiting.'], ['approved', 'Approved', 'No review has been approved yet.'], ['hidden', 'Hidden', 'No review is hidden.']];
    const reviews = () => {
      const tab = ui.reviews.tab;
      const list = store.reviews.filter((r) => r.state === tab);
      return `${head('Reviews', 'Only people who bought the book can write one. It shows in the store after you approve it.')}
        ${tabs('reviews', tab, REVIEW_TABS.map(([key, label]) => [key, label, store.reviews.filter((r) => r.state === key).length]))}
        <div class="table-wrap">${list.length ? `<ul class="review-list">${list.map(reviewItem).join('')}</ul>` : `<p class="empty">${REVIEW_TABS.find(([key]) => key === tab)[2]}</p>`}</div>`;
    };

    /* ---- what readers look for ---- */
    const searches = () => {
      const tab = ui.searches.tab;
      const none = store.searches.filter((t) => !t.found);
      const waiting = store.wanted.reduce((n, w) => n + w.people, 0);
      const list = tab === 'none' ? none : store.searches;
      const wantedRow = (w) => { const b = D.bookById(w.bookId); return `<tr><td><span class="thumb-cell">${thumb(w.bookId)}<span><span class="cell-main">${esc(b ? b.title : w.bookId)}</span><span class="cell-sub">${D.FORMATS[w.format].label}</span></span></span></td><td class="r num">${w.people}</td></tr>`; };
      return `${head('Search terms', 'What readers look for in the store')}
        ${tabs('searches', tab, [['all', 'All searches', store.searches.length], ['none', 'Found nothing', none.length], ['wanted', 'Waiting for stock', waiting]])}
        ${tab === 'wanted' ? `${table([['Book'], ['People waiting', 'r']], store.wanted.map(wantedRow), 'No one is waiting for a sold-out book.')}<p class="hint">They asked for an email when the book is back. It is sent once, soon after you add stock.</p>`
    : `${table([['Search'], ['Times', 'r'], ['Books found', 'r hide-sm'], ['Last searched', 'r']], list.map((t) => `<tr><td class="wrap cell-main">${esc(t.term)}</td><td class="r num">${t.count}</td><td class="r num hide-sm">${t.found}</td><td class="r num">${ago(t.last)}</td></tr>`), tab === 'none' ? 'Every search so far has found something.' : 'No one has searched yet.')}
          ${tab === 'none' && list.length ? '<p class="hint">These are books or subjects readers looked for and could not find.</p>' : ''}`}`;
    };

    /* ---- wiring ---- */
    Object.assign(app.PAGE_VIEWS, { customers, inbox, reviews, searches });
    app.LISTS.customers = customerList;
    Object.assign(app.drawers, { customer: customerDrawer, message: messageDrawer });
    Object.assign(app.forms, {
      note: async (form) => { await P.send('POST', `customer-notes/${form.dataset.id}`, { body: { note: value(form, 'note') } }); return 'Note saved'; },
      block: async (form) => { await P.send('POST', `customer-blocks/${form.dataset.id}`, { body: { reason: value(form, 'reason') } }); return 'Blocked from ordering'; },
      reply: async (form) => { await P.send('POST', `message-replies/${form.dataset.id}`, { body: { reply: value(form, 'reply') } }); return 'Reply sent'; },
    });
    const drawerShut = () => document.getElementById('drawer').close();
    /* A cell that starts with =, +, - or @ would run as a formula in a spreadsheet. */
    const cell = (text) => `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
    Object.assign(app.actions, {
      review: (el) => change(`reviews/${el.dataset.id}`, { state: el.dataset.state }, el.dataset.state === 'approved' ? 'The review now shows in the store' : 'The review is hidden'),
      'customer-unblock': (el) => change(`customer-allow/${el.dataset.id}`, {}, 'Orders are allowed again', drawerShut),
      'message-close': (el) => change(`message-close/${el.dataset.id}`, {}, 'Message closed', drawerShut),
      'newsletter-leave': (el) => change('newsletter-leave', { email: el.dataset.email }, 'Removed from the newsletter'),
      'newsletter-export': () => {
        const rows = [['Email', 'Joined'], ...store.newsletter.filter((n) => n.confirmed).map((n) => [n.email, n.at.slice(0, 10)])];
        const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
        Object.assign(document.createElement('a'), { href: url, download: 'inked-feather-newsletter.csv' }).click();
        URL.revokeObjectURL(url);
      },
    });
    Object.assign(app.ACTION_PERMS, { 'message-close': 'messages', 'newsletter-leave': 'messages', 'newsletter-export': 'messages' });
  };
}(window));
