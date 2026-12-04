/* The shelf's helpers. The page works fully without this file; it only adds:
   1. Escape puts the open book back on the shelf and returns focus to its spine.
   2. An address that ends in #id, where id is a book's id, opens that book and shows the top of its card.
   3. One book open at a time, for browsers that do not know the name attribute on <details>.
   4. Where the cards lie in the page flow (the pile), a tap that opens a book brings its card to the top of the screen.
   5. The librarian (docs/CONTRACT.md sections 11 to 14): a click or a tap on him plays his backflip and then his dance,
      and a page that is put away puts him at rest. The movements themselves are in site.css.
   No storage, no timers, nothing on scroll, no request of its own. */
(function () {
  'use strict';
  var shelf = document.getElementById('shelf');
  if (!shelf) return;

  function openBooks() { return shelf.querySelectorAll('details[open]'); }

  /* 3. browsers that group <details name="shelf"> do this themselves */
  var knowsName = typeof HTMLDetailsElement !== 'undefined' && 'name' in HTMLDetailsElement.prototype;
  if (!knowsName) {
    shelf.addEventListener('toggle', function (e) {
      var book = e.target;
      if (!book || book.tagName !== 'DETAILS' || !book.open) return;
      var open = openBooks();
      for (var i = 0; i < open.length; i++) if (open[i] !== book) open[i].open = false;
    }, true);   /* toggle does not bubble, so listen while it travels down */
  }

  /* 4. The book that was open closes and everything under it moves up, so without this the card a person just asked for can end
        up above the screen. A card that lies on the desk (position absolute) is not affected, only one in the page flow. */
  var tapped = false;
  shelf.addEventListener('click', function (e) {
    var spine = e.target.closest && e.target.closest('summary');
    tapped = !!spine && !spine.parentNode.open;   /* this click is about to open that book */
  }, true);
  shelf.addEventListener('toggle', function (e) {
    var book = e.target;
    if (!tapped || !book || book.tagName !== 'DETAILS' || !book.open) return;
    tapped = false;
    var card = book.querySelector('.card');
    if (card && getComputedStyle(card).position !== 'absolute') book.scrollIntoView({ block: 'start' });
  }, true);

  /* 1. Escape, from the open book itself or from nowhere in particular (a click on the page leaves focus on the body) */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' && e.key !== 'Esc') return;
    var book = shelf.querySelector('details[open]');
    if (!book) return;
    var here = document.activeElement;
    var inBook = here && book.contains(here);
    var nowhere = !here || here === document.body || here === document.documentElement;
    if (!inBook && !nowhere) return;
    book.open = false;
    var spine = book.querySelector('summary');
    if (spine) spine.focus();
  });

  /* 2. #id opens that book (on arrival and whenever the address changes). The browser scrolls to the spine; on a wide screen
        the card lies on the desk at the top of the page, so bring the top of the card into view (a card taller than the screen
        is lined up by its top, because "nearest" would leave its middle showing). On arrival the browser does its own scrolling
        after this script has run and just before the load event, so the card is shown once more then. */
  function showCard(book) {
    var card = book.querySelector('.card');
    var box = card && card.getBoundingClientRect();
    if (box && (box.top < 0 || box.top > window.innerHeight)) card.scrollIntoView({ block: box.height > window.innerHeight ? 'start' : 'nearest' });
  }
  function openFromAddress() {
    var id = location.hash.slice(1);
    if (!id) return null;
    try { id = decodeURIComponent(id); } catch (err) { return null; }
    var book = document.getElementById(id);
    if (!book || book.tagName !== 'DETAILS' || !shelf.contains(book)) return null;
    book.open = true;
    showCard(book);
    return book;
  }
  var arrivedAt = openFromAddress();
  if (arrivedAt && document.readyState !== 'complete') window.addEventListener('load', function () { showCard(arrivedAt); }, { once: true });
  window.addEventListener('hashchange', openFromAddress);

  /* 5. the librarian. He stands until somebody clicks or taps him: then one backflip and, when it is over, the dance once
        through (60 cells in 4.5 s). The style sheet has both movements, and keeps him dancing by itself while a pointer stays on him.
        Under reduced motion he only stands and a click changes nothing (the style sheet has no movement for him then either);
        a visitor can switch that on or off while the page is open, so it is asked again whenever it changes. A page that is
        put away (another tab in front, or kept in the back/forward cache) puts him at rest: the time of a flip runs on while
        nobody sees it and its end is only told when the page comes back, so without this the dance would start then. */
  var librarian = document.querySelector('.librarian');
  if (librarian && librarian.querySelector('.librarian-figure')) {
    var still = window.matchMedia('(prefers-reduced-motion: reduce)');
    var offer = function () { librarian.classList.toggle('can-flip', !still.matches); };   /* the style sheet shows a hand over him only where a click does something */
    offer();
    if (still.addEventListener) still.addEventListener('change', offer);
    var after = function (e) {
      if (e.animationName === 'librarian-flip') {
        var flipping = librarian.classList.contains('flip');   /* not when the page was put away in the meantime (rest, below) */
        librarian.classList.remove('flip');
        if (e.type === 'animationend' && flipping) librarian.classList.add('tap');   /* the flip is over: now the dance */
      } else if (e.animationName === 'librarian-dance') librarian.classList.remove('tap');
    };
    librarian.addEventListener('animationend', after);
    librarian.addEventListener('animationcancel', after);
    var rest = function () { librarian.classList.remove('flip'); librarian.classList.remove('tap'); };
    window.addEventListener('pagehide', rest);
    document.addEventListener('visibilitychange', function () { if (document.hidden) rest(); });
    librarian.addEventListener('click', function () {
      if (!librarian.classList.contains('can-flip') || librarian.classList.contains('flip')) return;   /* not under reduced motion, and one flip at a time */
      librarian.classList.remove('tap');
      librarian.classList.add('flip');
    });
  }
}());
