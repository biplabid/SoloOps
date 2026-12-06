/*
 * SoloOps Field Manual — page behaviour.
 *
 * Kept in its own file because the app's CSP is script-src 'self': an inline
 * <script> would be blocked when the manual is served from /manual/.
 * Three jobs: search-as-you-type over sections, a scroll-spy on the contents
 * list, and turning route chips into real links when served inside the app.
 */
(function () {
  'use strict';

  // ---- Inside the app? Make route chips open the screen they name. --------
  // In the published artifact the routes are just labels; in the app they
  // navigate the top window (the manual may be framed by /guide).
  var inApp = /^\/manual(\/|$)/.test(location.pathname);
  if (inApp) {
    document.documentElement.classList.add('in-app');
    document.querySelectorAll('[data-route]').forEach(function (el) {
      var a = document.createElement('a');
      a.className = el.className + ' route-link';
      a.href = el.getAttribute('data-route');
      a.target = '_top';
      a.textContent = el.textContent;
      a.title = 'Open this screen in SoloOps';
      el.replaceWith(a);
    });
  }

  // ---- Search ------------------------------------------------------------
  var input = document.getElementById('manual-search');
  var empty = document.getElementById('search-empty');
  var count = document.getElementById('search-count');
  var blocks = Array.prototype.slice.call(document.querySelectorAll('[data-search]'));
  var sections = Array.prototype.slice.call(document.querySelectorAll('main section'));

  function norm(s) {
    return s.toLowerCase().replace(/\s+/g, ' ');
  }
  var haystack = blocks.map(function (b) {
    return norm(b.textContent + ' ' + (b.getAttribute('data-search') || ''));
  });

  function applySearch() {
    var q = norm(input.value.trim());
    var shown = 0;
    blocks.forEach(function (b, i) {
      var hit = !q || q.split(' ').every(function (w) { return haystack[i].indexOf(w) !== -1; });
      b.hidden = !hit;
      if (hit && q) shown++;
    });
    // Hide a section whose every searchable block is hidden.
    sections.forEach(function (s) {
      var own = s.querySelectorAll('[data-search]');
      if (!own.length) { s.hidden = Boolean(q); return; }
      var any = Array.prototype.some.call(own, function (b) { return !b.hidden; });
      s.hidden = !any;
    });
    empty.hidden = !q || shown > 0;
    count.textContent = q ? shown + (shown === 1 ? ' match' : ' matches') : '';
    try { sessionStorage.setItem('soloops.manual.q', input.value); } catch (e) { /* ignore */ }
  }

  if (input) {
    input.addEventListener('input', applySearch);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { input.value = ''; applySearch(); }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === '/' && document.activeElement !== input) {
        e.preventDefault();
        input.focus();
      }
    });
    try {
      var saved = sessionStorage.getItem('soloops.manual.q');
      if (saved) { input.value = saved; applySearch(); }
    } catch (e) { /* ignore */ }
  }

  document.querySelectorAll('[data-clear-search]').forEach(function (b) {
    b.addEventListener('click', function () { input.value = ''; applySearch(); input.focus(); });
  });

  // ---- Scroll-spy ---------------------------------------------------------
  var links = {};
  document.querySelectorAll('.toc a[href^="#"]').forEach(function (a) {
    links[a.getAttribute('href').slice(1)] = a;
  });
  if ('IntersectionObserver' in window) {
    var current = null;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var id = en.target.id;
        if (!links[id] || id === current) return;
        if (current && links[current]) links[current].removeAttribute('aria-current');
        links[id].setAttribute('aria-current', 'true');
        current = id;
      });
    }, { rootMargin: '-20% 0px -70% 0px' });
    document.querySelectorAll('main [id]').forEach(function (el) {
      if (links[el.id]) io.observe(el);
    });
  }

  // Close the mobile contents drawer after picking a destination.
  var drawer = document.getElementById('toc-toggle');
  document.querySelectorAll('.toc a').forEach(function (a) {
    a.addEventListener('click', function () { if (drawer) drawer.checked = false; });
  });
})();
