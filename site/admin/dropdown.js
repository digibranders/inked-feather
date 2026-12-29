/* A designed list in place of the system select. The select stays in the page and holds the value,
   so forms and change handlers work exactly as before. */
(function () {
  'use strict';
  const CHEVRON = window.IFIcons.icon('down');
  const TICK = window.IFIcons.icon('tick');
  let serial = 0;

  const make = (tag, props) => Object.assign(document.createElement(tag), props);
  const nameOf = (select) => {
    if (select.getAttribute('aria-label')) return select.getAttribute('aria-label');
    const label = select.closest('label');
    const first = label && [...label.childNodes].find((n) => n.textContent.trim() && n !== select);
    return first ? first.textContent.trim() : 'Choose';
  };

  function enhance(select) {
    select.dataset.enhanced = 'yes';
    serial += 1;
    const name = nameOf(select);
    const wrap = make('span', { className: 'dd' });
    const button = make('button', { type: 'button', className: 'dd-button' });
    const list = make('span', { className: 'dd-list', id: `dd-${serial}` });
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', name);
    list.popover = 'auto';

    /* An option can carry a logo, shown in place of its name. */
    const faceOf = (option) => {
      if (!option) return '';
      return option.dataset.logo ? make('img', { className: 'dd-logo', src: option.dataset.logo, alt: option.text, title: option.text }) : option.text;
    };
    const show = () => {
      const chosen = select.options[select.selectedIndex];
      const text = chosen ? chosen.text : '';
      button.innerHTML = `<span class="dd-text"></span>${CHEVRON}`;
      button.firstChild.append(faceOf(chosen));
      button.setAttribute('aria-label', `${name}: ${text}`);
    };
    const options = () => [...list.querySelectorAll('.dd-option')];
    const fill = () => {
      list.textContent = '';
      [...select.options].forEach((option, i) => {
        const item = make('button', { type: 'button', className: 'dd-option', tabIndex: -1 });
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(i === select.selectedIndex));
        item.dataset.index = i;
        const label = make('span', { className: 'dd-label' });
        label.append(faceOf(option));
        item.append(label);
        item.insertAdjacentHTML('beforeend', TICK);
        list.append(item);
      });
    };
    /* Fixed to the button, opening upwards when there is no room below. */
    const place = () => {
      const box = button.getBoundingClientRect();
      list.style.minWidth = `${box.width}px`;
      const height = list.offsetHeight;
      const up = box.bottom + height + 8 > window.innerHeight && box.top > height + 8;
      list.style.top = `${up ? box.top - height - 4 : box.bottom + 4}px`;
      list.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - list.offsetWidth - 8))}px`;
    };
    const open = () => {
      fill();
      list.showPopover();
      place();
      const current = options()[Math.max(0, select.selectedIndex)];
      if (current) current.focus();
    };

    button.addEventListener('click', (event) => {
      event.preventDefault();
      if (list.matches(':popover-open')) list.hidePopover();
      else open();
    });
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      event.stopPropagation();
      open();
    });
    list.addEventListener('toggle', (event) => button.setAttribute('aria-expanded', String(event.newState === 'open')));
    list.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const item = event.target.closest('.dd-option');
      if (!item) return;
      const changed = select.selectedIndex !== Number(item.dataset.index);
      select.selectedIndex = Number(item.dataset.index);
      list.hidePopover();
      show();
      button.focus();
      if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    list.addEventListener('keydown', (event) => {
      const items = options();
      const at = items.indexOf(document.activeElement);
      const moves = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 };
      if (event.key === 'Tab') { list.hidePopover(); return; }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); list.hidePopover(); button.focus(); return; }
      if (!(event.key in moves)) return;
      event.preventDefault();
      event.stopPropagation();
      items[(moves[event.key] + items.length) % items.length].focus();
    });

    select.classList.add('dd-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    select.before(wrap);
    wrap.append(button, select, list);
    show();
  }

  const scan = () => document.querySelectorAll('select.select:not([data-enhanced])').forEach(enhance);
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('scroll', (event) => {
    const openList = document.querySelector('.dd-list:popover-open');
    if (openList && event.target !== openList) openList.hidePopover();
  }, true);
  scan();
})();
