/* The arithmetic behind the dashboard's figures and charts. Nothing here touches the page. */
(function (root) {
  'use strict';

  /* The change on the period before as a whole percentage, or null when there was nothing to compare with. */
  const percentChange = (now, before) => (before ? Math.round(((now - before) / before) * 100) : null);

  /* The top of a chart: a round figure that splits into four even, whole steps. */
  function niceCeiling(max) {
    const step = 10 ** Math.floor(Math.log10(Math.max(max, 4) / 4));
    const nice = [1, 2, 2.5, 5, 10].find((n) => n * step * 4 >= max && Number.isInteger(n * step));
    return (nice || 10) * step * 4;
  }

  /* A monotone curve through [x, y] points: smooth, and never dipping or rising past the figures. */
  function smoothPath(points) {
    if (points.length < 2) return '';
    const slope = points.slice(1).map((p, i) => (p[1] - points[i][1]) / (p[0] - points[i][0]));
    const tangent = points.map((p, i) => {
      if (i === 0) return slope[0];
      if (i === points.length - 1) return slope[i - 1];
      return slope[i - 1] * slope[i] <= 0 ? 0 : 2 / (1 / slope[i - 1] + 1 / slope[i]);
    });
    return points.slice(1).reduce((path, p, i) => {
      const from = points[i];
      const third = (p[0] - from[0]) / 3;
      return `${path}C${from[0] + third} ${from[1] + tangent[i] * third} ${p[0] - third} ${p[1] - tangent[i + 1] * third} ${p[0]} ${p[1]}`;
    }, `M${points[0][0]} ${points[0][1]}`);
  }

  const PLACES = { '/': 'Home page', '/books': 'All books', '/authors': 'Authors', '/cart': 'Cart', '/checkout': 'Checkout' };
  const titled = (slug) => slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, ' ');

  /* A store address named as people know it. A book's page also gives the book's id, for its cover. */
  function describePage(path, findBook) {
    if (PLACES[path]) return { name: PLACES[path] };
    if (path.startsWith('/book/')) {
      const book = findBook(path.slice(6));
      return book ? { name: book.title, bookId: book.id } : { name: path };
    }
    return { name: path.startsWith('/info/') ? titled(path.slice(6)) : path };
  }

  const api = { percentChange, niceCeiling, smoothPath, describePage };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.IFFigures = api;
})(typeof window === 'undefined' ? globalThis : window);
