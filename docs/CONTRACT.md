# How the front page is built

What the pages, the data, the build and the tests of mxaworks.com rely on from each other. The code and the tests name sections of this file by their numbers, so the numbers stay.

The site is a small library of its maker's works: one page with a shelf of books, a privacy page and a "not found" page, all built from one data file.

## 1. The parts

| Part | Files |
|---|---|
| The pages as a visitor sees them | `src/index.html`, `src/_*.html` (partials), `src/privacy.html`, `src/404.html`, `src/site.css`, `src/shelf.js` |
| The works and the words | `content/works.json`, `content/site.json`, `content/marks/*.svg`, `content/plates/*`, `public/favicon.svg` |
| The shell around the pages | `public/_headers`, `public/ads.txt`, `public/fonts/*`, `public/mascot.webp`, `public/og.png`, `public/apple-touch-icon.png`, `wrangler.jsonc` |
| The build and the tools | `tools/build.js`, `tools/template.js`, `tools/make-dist.js` (the release gate), `tools/serve.js`, `tools/make-og.js`, `tools/get-fonts.js` |
| The tests | `tests/*.test.js` (no browser), `tests/e2e/*.e2e.js` (a real Chromium), `tests/lib.js`, `tests/run.js`, `tests/shot.js` |

## 2. The build (`tools/build.js`)

`node tools/build.js` reads `content/` and `src/` and writes `dist/` (`--out dist-something` for another folder, `--check` to validate only). It refuses to write anything while a problem exists and lists every problem.

In: `content/site.json`, `content/works.json`, `content/marks/<mark>.svg`, `content/plates/<file>`, `src/index.html`, `src/privacy.html`, `src/404.html`, `src/_NAME.html`, `src/site.css`, `src/shelf.js` (optional), `public/**` (copied as it is).
Out: `index.html`, `privacy.html`, `404.html`, `site.css`, `shelf.js`, `works.css` (made from the works), `plates/*`, `robots.txt`, `sitemap.xml`, and the public files.

`works.css` holds one rule per work, for example `.w-npclone{--cover:#1f2a5c;--ink:#f6e7b0;--band:#c03a32;--spine-w:1;--spine-h:1}`. The pages may carry no `style` attribute, so this is the only way a work's colours reach the page. A page that shows works links `works.css` after `site.css`.

## 3. The template language (`tools/template.js`)

- `{{path}}`: a value, HTML-escaped. A dotted path is looked up in the nearest scope that has its first name: the current item, then the enclosing ones, then the page.
- `{{{markSvg}}}`, `{{{ornamentSvg}}}` and `{{{jsonLd}}}`: the only three values written unescaped (all three made or checked by the build).
- `{{#each list}} ... {{/each}}`, `{{#if value}} ... {{/if}}`, `{{#unless value}} ... {{/unless}}` (true means: true, a non-empty text, a non-empty list).
- `{{> name}}`: the partial `src/_name.html`, in the current scope.
- No expressions. A name that does not exist stops the build. A stray `{{` or `}}` stops the build, so keep both out of the templates' own text.

## 4. Names a template can use

Page level:
- `site.name` ("MXA Works"), `site.by` ("Musa Başlı"), `site.city` ("İzmir"), `site.url` ("https://mxaworks.com", no slash at the end), `site.host`, `site.contact` (a mail address), `site.lang`, `site.description`, `site.updated` (ISO date), `site.updatedLong` ("30 November 2026")
- `copy.KEY`: every sentence of the pages (section 5)
- `works`: the list, newest first (highest number first). This is the order on the page and of the Tab key.
- `count`, `countWord` ("four"), `liveCount`, `liveCountWord`, `hasWorks`, `hasSoon`, `firstFeatured` (the first book on the page is the featured one, section 12)
- `jsonLd` (raw, for `<script type="application/ld+json">`)

Inside `{{#each works}}`:
- `id` ("npclone"), `no` (4), `no3` ("004"), `title`, `kind`, `line`
- `about` (list; use `{{text}}`), `notes` (list; `{{text}}`), `hasNotes`, `subjects` (list; `{{n}}` and `{{text}}`)
- `url`, `host` (the address as a person says it: "npclone.mxaworks.com", "muntvanes.itch.io/eggcrush")
- `isLive`, `isSoon`, `status` ("shelf" or "soon")
- `hasSince`, `sinceIso` ("2026-11-29"), `sinceLong` ("29 November 2026"), `sinceStamp` ("29 NOV 2026"), `year`
- `wClass` ("w-npclone"), `fClass` ("f-pixel")
- `markSvg` (raw: the work's emblem, an inline `<svg>` painted with `currentColor` or `#rrggbb` colours, section 12), `ornamentSvg` (raw: the ornament of the spine's lettering, section 12)
- `hasPlate`, `plate.src` ("plates/npclone.jpg", relative), `plate.w`, `plate.h`, `plate.alt`
- `featured` (true for at most one work: its card is open when the page arrives)

## 5. The data files

`content/site.json`: `name`, `by`, `city`, `url`, `contact`, `lang`, `updated`, `description` (at most 160 characters), and `copy`, an object of sentences. The keys of `copy` are fixed: `tests/content.test.js` holds the list. A text is rewritten freely; a key is renamed, removed or added only together with the templates and that test. A sentence that a page needs has a key here and is not written into a template.

`content/works.json`: a list. One entry per work; adding a work is adding one entry (and its mark file, and optionally a picture). Fields, all checked by the build:
- `id` (lower-case letters, digits, hyphens; some names are taken by the page itself, section 11), `no` (whole number, unique: the order of making), `title` (at most 28 characters, section 11), `kind` (60), `line` (90)
- `about` (1 to 3 texts of at most 320), `notes` (0 to 4 texts of at most 60), `subjects` (1 to 3 texts of at most 40)
- `status`: "shelf" (online, linked) or "soon" (not out yet: the address is printed, never linked). `since` (ISO date, needed on the shelf), `year`
- `url`: https, no query, no #
- `spine`: `cover`, `ink`, `band` (a # and six lower-case hex digits each), `face` (one of `house`, `typed`, `pixel`, `round`, `candy`, `slab`), `w` (0.7 to 1.4), `h` (0.7 to 1.1)
- `mark`: the name of a file in `content/marks` (without `.svg`). The file is one `<svg viewBox=...>` of plain shapes (sections 11 and 12): no script, style, image, use, link, url(), comment or `style` attribute.
- `plate` (optional): `file` (in `content/plates`), `w`, `h`, `alt`
- `featured` (optional, true on at most one work on the shelf)
No text may hold an em dash. Texts are UTF-8 in normal form (NFC).

## 6. What the pages must keep, because tests and other parts rely on it

- Every work is one `<li class="book {{wClass}} {{fClass}}" data-work="{{id}}">` (the featured one also carries the class `book-flagged`, section 12) inside the list with `id="shelf"`, holding `<details id="{{id}}" name="shelf">` (with the attribute `open` when `featured`), whose `<summary class="spine">` is the spine and whose `<section class="card">` is the catalogue card.
- A work on the shelf has exactly one `<a class="take" href="{{url}}">` in its card. A work that is not out yet has no link to its address anywhere.
- A plain list with `id="catalogue"` repeats every work as `<li data-work="{{id}}">`, with a link to `{{url}}` when it is on the shelf.
- A skip link to `#shelf` is the first thing the Tab key reaches. One `<h1>` per page. `<main>` holds the shelf and the catalogue.
- `index.html` and `privacy.html` use relative addresses (`site.css`, `works.css`, `shelf.js`, `privacy.html`, `index.html`, `plates/...`), so the built pages also open straight from disk. `404.html` uses absolute ones (`/site.css`, `/`), because the host serves it at any depth.
- Every mail address in a template sits between `<!--email_off-->` and `<!--/email_off-->`, so the host never rewrites it.

## 7. What no page may contain (the host's policy forbids it and a test checks it)

The policy (`public/_headers`): `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`.
So: no `<style>`, no `style=""`, no inline `<script>` (the JSON-LD data block is the one exception), no `on...=""` handler, no `data:` or `blob:` address, no address of another origin for anything the page loads (links to the works are fine: they are followed only on a click), no preconnect or prefetch to another origin, no cookies, no localStorage or sessionStorage, no fetch or XMLHttpRequest, no counter or tracker. `shelf.js` is one deferred file and the page must work fully without it.

## 8. Fonts (in `public/fonts`; the `@font-face` rules are in `src/site.css` with `url(fonts/NAME)`)

| Lettering | Family | Files | Weights |
|---|---|---|---|
| `house` (the wall sign, labels, running text) | Libre Franklin | `libre-franklin-latin.woff2`, `libre-franklin-latin-ext.woff2` | variable, 100 to 900 |
| `typed` (catalogue cards, call numbers) | Courier Prime | `courier-prime-latin.woff2`, `courier-prime-latin-ext.woff2` | 400 only |
| `pixel` (NPClone) | Pixelify Sans | `pixelify-sans-latin.woff2`, `pixelify-sans-latin-ext.woff2` | variable, 400 to 700 |
| `round` (BestDay Predictor) | Grandstander | `grandstander-latin.woff2`, `grandstander-latin-ext.woff2` | variable, 500 to 800 |
| `candy` (Egg Crush) | Lilita One | `lilita-one-latin.woff2`, `lilita-one-latin-ext.woff2` | 400 only |
| `slab` (The Last Boar) | Alfa Slab One | `alfa-slab-one-latin.woff2`, `alfa-slab-one-latin-ext.woff2` | 400 only |

`src/site.css` has one `.f-NAME` rule for each of the six letterings. The `unicode-range` values for the latin and latin-ext files are the usual ones. `font-display: swap`. No font preload (a browser refuses one on a page opened from disk and logs an error). All six families are under the SIL Open Font License 1.1 (`public/fonts/OFL.txt`); `node tools/get-fonts.js --check` says whether the folder is complete.

## 9. Tests

- A test file is `tests/NAME.test.js` (no browser) or `tests/e2e/NAME.e2e.js` (a real Chromium through Playwright 1.65.1, the one dependency, in `tests/package.json`). `node run.js` in `tests/` runs them all; `node run.js page` runs the files whose name contains "page"; `--unit` and `--e2e` run one kind.
- Use `const { test, run, assert, sleep, until, ROOT, built, read, serve, pw, parseHeaders } = require('./lib');` (from `e2e/`: `require('../lib')`). `built()` gives a fresh build in a folder of its own (`dist-test-<process id>`, removed afterwards); `read('index.html')` its text; `await serve()` a local server that behaves like the host (the `_headers` policy applied, `/privacy`, a 404 page with status 404).
- HTML is checked either as text or in the browser.
- Tests must assert. A test that only prints is not a test. No test may need the network: other hosts are answered with `page.route`, or addresses are checked as text.

## 10. Rules for the whole site

1. No em dash anywhere: pages, data, code comments, tests, docs. Use a comma, a colon, brackets or two sentences.
2. Files are UTF-8 with LF line endings (`.gitattributes` holds that on every system).
3. Touch targets at least 44 px. Visible keyboard focus. Everything works with the keyboard alone and with JavaScript switched off.
4. Motion only as an answer to something the visitor did, and none under `prefers-reduced-motion: reduce`.
5. Works at 320 px wide with no sideways scroll.
6. No request to another origin, no storage, no cookies (section 7).
7. Plain style: paper, ink and type in flat colours. The texts carry no emoji and no exclamation mark.
8. The build and the release gate use Node's own modules and nothing else. Only the browser tests and `tools/make-og.js` need Playwright.

## 11. Titles, ids, emblems, the card and the librarian's place

Data and build:
- A title has at most 28 characters. `works.css` carries `--title-len` (the number of letters of the title) and `--title-word` (the number of letters of its longest word) on every `.w-ID` rule, so the style sheet can make a long title smaller until it fits its spine (section 12). A title must not be cut off or spill out of its spine at any allowed `spine.w` and `spine.h`; section 12 names the one known limit.
- The lettering `candy` has no Ğ ğ İ Ş ş: the build refuses a title that needs one of them in that lettering (`FACE_LACKS` in `tools/build.js`). `spine.face` is looked up as an own entry of `FACE_LACKS` only, so a face called `constructor` or `__proto__` is refused as an unknown lettering instead of stopping the build with an error.
- A work's id may not be `shelf`, `catalogue` or `desk`, nor end in `-title`: the page uses these itself. The release gate refuses a page on which an id appears twice.
- A mark may hold only `svg`, `g`, `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`, with plain geometry attributes, and `fill` or `stroke` only as `currentColor`, `none` or `#rrggbb` (section 12). No id, no class, no text.
- The build renders every page four times more and throws the result away (with a work of every kind, with works that are all on the shelf, with works of which none is out yet, and with no work), so a wrong name in a branch nobody uses today stops the build today.
- `wrangler.jsonc` pins `"html_handling": "auto-trailing-slash"`; the gate requires it, so `/privacy` is answered from `privacy.html` and never as `/privacy/`.

Words:
- `copy.librarianLabel` is a short typed label at the librarian's feet, and `copy.mascotAlt` says what the figure shows, for people who cannot see it.
- Every work's `line` is shown on its card.

Pages:
- A card shows `{{line}}` in `<p class="card-line">` right under its title.
- The way out of a card (`a.take` with the address, or the "not out yet" sentence) and the stamp come before the long text, and the picture is large enough to show the work.
- On the shelf the picture leads to the work by an empty second link that lies over it (`tabindex="-1"`, `aria-hidden="true"`). The picture is never inside that link, so a screen reader still gets its alt text.
- No sideways scroll at 320 px even with a 28-letter title that is one word. An open card is never out of sight after a tap on a phone.

The librarian:
- He is the maker of the works as a paper cut-out figure with a white paper edge. He stands on the shelf's plank, in the free part right of the bookend, feet on the plank, as the maker beside his books. A typed label (`copy.librarianLabel`) sits at his feet. On a phone he stands on top of the pile, small, where he is seen when the page opens.
- His picture is `public/mascot.webp`, the one picture of the pages outside `plates/`: a strip of cells that the style sheet draws as a background (section 14 has its numbers).
- Markup, inside the element that holds the shelf: `<p class="librarian" role="img" aria-label="{{copy.mascotAlt}}"><span class="librarian-figure"></span></p>`. He is not a link and takes no keyboard focus. He is only on the front page.
- He must not cover a spine, a link or the stamp, and must not catch clicks meant for them.
- He is the only thing on the pages with movements of its own, exactly two: a backflip and a dance (section 13 says when). Both step through the cells of the strip, with no easing and no other movement. Nothing else may move by itself, and nothing at all moves when the page opens or scrolls.
- However many books there are, he stands beside the last one. Where the books stand (from 48em up), the list `#shelf` has no box of its own (`display:contents`): the books, the bookend, the librarian and the free plank are one row that wraps. The last book keeps room for the bookend and for him, and both are pulled back into that room, so the three move to a new plank together. He never stands on a plank alone and the bookend never leaves its book. `tests/e2e/page.e2e.js` checks this for 1 to 16 books at five widths.
- The label "Newest first" (`copy.shelfLabel`) sticks to the front of the first plank, at its left end, and is only written when there is a work. The librarian's label is centred under him and never hangs past the end of the plank.

## 12. The books, the librarian's size and the sign

Words and data:
- `site.contact` is `musa@mxaworks.com`. Only an address that receives mail may be printed.
- The work `bestday` is titled "BestDay Predictor".

A book:
- From the top of a standing spine: a strip of the cover's colour (0.4rem), the head band in `spine.band` with the emblem on a round paper disc (`--medal`, #f3ecd9; the disc is 3rem wide, less on a narrow spine), a double rule, the title, a double rule, the ornament with a third double rule, the call number on a label (`--medal`). The rules and the ornament are drawn in `spine.ink`. Light and shade are two strips over the whole spine (`.spine::after`), which takes no click.
- Markup: `.spine-ornament` (aria-hidden) stands between `.spine-title` and `.spine-sticker` and holds `{{{ornamentSvg}}}`. The two rules round the title are `.spine-body::before` and `::after`, put in place by `order`.
- The title is set in capitals by the style sheet (`text-transform`); the text in the page stays as it is written. It breaks between words where it can. `--spine-base-h` is 21rem. The fit constants (.58 standing, .74 lying) were measured with the four 28-letter titles of the tests in all six letterings.
- The title's size is the smallest of three, standing and lying: its plain size, the size its number of letters allows (the square root of `--title-len`), and the size at which its longest word fits on one line of the title's room (that length over `--title-word` times `--title-wide`, how wide one capital of the lettering runs, set on each `.f-NAME` rule). The third is never below .75rem: under that a word may still break. So a title whose words have up to about nine letters breaks only between its words on every allowed spine; a longer word on a short spine is set at .75rem and may break inside. Known limit, measured: a title of three words and fifteen letters on the smallest lying spine (0.7 by 0.7) at 320 px can still be cut in the widest lettering.
- The ornament belongs to the lettering: `ORNAMENTS` in `tools/build.js` has one per `spine.face`, 24 by 24, in currentColor. It is a step at `spine.h` 0.83, in its height and in the fit alike: below 0.83 no ornament and no closing rule, so the title keeps its room; from 0.83 the whole ornament. A lying book (the pile) carries none either.
- An emblem (`content/marks/ID.svg`) is a small square drawing of a few flat colours, painted with `currentColor`, `none` or `#rrggbb` (six lower-case hex digits). Named colours, `rgb()`, short or upper-case hex and `url()` are refused. The build also refuses an emblem whose viewBox is not square or does not start at 0 0, that paints with more than five colours (fill and stroke values other than `none`), or that is longer than 4200 characters. That all emblems share one grid (0 0 100 100) is a check of `tests/content.test.js`.
- The bookends are slate (`--steel-dark`), also on the "not found" page.
- A lying book (phone, or a browser without `:has`): head band and disc at the left, two upright rules round the title, the label at the right.
- Classes from the template, read by the pile instead of `:has` (so a browser without `:has` lays the pile out the same): the featured book's `<li>` also carries `book-flagged`; `<div class="shelf">` carries `shelf-first-flagged` when its first book is the featured one (page-level name `firstFeatured`, also in the build's stand-in models) and `shelf-empty` when there is no work (from `hasWorks`). In the pile, with no work, the librarian and his label are not shown; the standing shelf is unchanged.

The librarian's size:
- He is the size of a figurine: the standing figure is never taller than the shortest spine.
- `--lib-w` is 15.625rem; 10rem from 72em to 80em, where the desk is 28rem wide (`--desk-w`) so that the four books of today, the bookend and he share one plank; 8.125rem in the pile, with the pile starting 4rem under the sign; 7rem on a phone narrower than 22em, where the sign's last line runs under his place and the screen may be only 640px high.
- In the pile his cell ends at the window's edge (`right:-1rem`). Standing, the outer third of his cell is empty; the flip reaches x 252 and the dance x 261 of the cell's 264 px (section 14), so on a phone his hand comes to the window's edge and never past it (374.0 of 375 px, 319.2 of 320 px).

The sign:
- The name is painted in `--cyan` (#0a8aa8), the brightest cyan that still stands 3:1 against the wall; the line "by Musa Başlı" keeps the house green.
- The site's mark, `src/_logo.html` (section 15), stands inside the name's element, in front of the words, on all three pages: `<h1 class="sign-name">{{> logo}}{{site.name}}</h1>` and `<a class="sign-name" href="…">{{> logo}}{{site.name}}</a>`. It is one `<svg class="sign-logo">` of plain paths in currentColor, aria-hidden, sized in em (0.86em high), so it follows the letters. Mark and name stay on one line and inside the sign at every width (the name's size is 13cqi, at least 2.3rem).
- The sign is painted over the librarian (`.sign`: `position:relative`, `z-index:1`): where his flip or his dance passes the sign's words on a phone, the words stay on top.

## 13. The librarian: when he moves and what he looks like

When he moves:
- Nothing of him moves when the page opens. He stands on cell 29 of the top row from the first moment. So the page has no exception to "nothing moves on load".
- A click or a tap on the standing figure plays the backflip once (30 cells in 1.25 s) and then the dance once through (60 cells in 4.5 s, section 14); then he stands again. `shelf.js` puts the class `flip` on `.librarian` at the click, takes it off and puts `tap` on when the flip's animation has ended, and takes `tap` off when the dance has ended. A click while he flips changes nothing. A click while he dances starts the flip again. The script uses no timer and no storage: it listens for the click, for `animationend` and `animationcancel`, and for `pagehide` and `visibilitychange`, these last two so that no movement is waiting when the page comes back: when the page is put away (another tab in front, or kept in the back/forward cache) it takes `flip` and `tap` off, and a flip whose end is told after that (a browser tells it only on the return) puts no `tap` on.
- While the pointer is on him he dances, at the same speed, for as long as the pointer stays. In the style sheet the flip's rule stands after the two dance rules, so a click's flip also plays while the pointer rests on him.
- `shelf.js` puts the class `can-flip` on `.librarian` where a click does something: the script runs and the visitor has not asked for reduced motion. It asks again whenever that setting changes while the page is open, and a click without the class is not kept for later. The style sheet then shows a hand over the standing figure. Without the script he stands, and still dances under the pointer. Under `prefers-reduced-motion: reduce` he stands and a click changes nothing.
- He is no link and takes no keyboard focus. The flip is a pleasantry for the pointer and the finger: nothing on the page depends on it, and it says nothing a reader would miss.

What he looks like:
- He wears a dark suit, a white shirt, a dark tie and black shoes; `copy.mascotAlt` names the suit and the tie.
- The standing figure is x 89 to 175 and y 92 to 341 of a cell, with its paper edge (87 by 250 px). The box that answers the pointer follows it: 33.7% from the left and 33.3% from the right of his cell, and in the pile .33 of `--lib-w` wide but never narrower than 2.75rem (44 px, for a finger), centred on him (.498 of `--lib-w` from the cell's right edge). His label takes no tap.
- The backflip is 30 cells. Cells 0 and 29 are the same standing figure, and he turns a little to the side while he is in the air, so that the turn of the body can be read.

Known limits of the tests: the test browser cannot really hide a tab, so that half is tried with an event the test sends itself; the test with the real back/forward cache needs the full Chromium build and prints one line where that is missing.

## 14. The tab icon, the dance and the strip

The tab icon:
- `public/favicon.svg` is the site's mark and nothing else: the four paths of `src/_logo.html` (section 15), in the same order, inside one `<g fill="#0a8aa8" transform="translate(16.85 0)">` in a square of 100 by 100. The mark is as tall as the square and stands in the middle of it. The colour is `--cyan`, the cyan of the sign. It has no ground, so the tab strip shows through.
- One colour without a ground cannot stand 3:1 against a pale tab strip and a dark one at once: 3.03:1 is the most any colour reaches on both #dee1e6 and #35363a. The sign's cyan comes to 4.03, 3.07, 3.00 and 4.00 on #ffffff, #dee1e6, #35363a and #202124, Chrome's light and dark tab strips, so `tests/content.test.js` holds it at 2.9:1 or more on those four. On a mid-grey tab such as #3c3c3c the cyan stands 2.74:1; the mark stays one colour all the same. The same test holds the paths equal to the logo's, so the two cannot drift apart, and refuses a ground, a second colour or a fifth shape.
- `public/apple-touch-icon.png` is drawn from it by `node tools/make-og.js`: the mark on the wall colour, 180 by 180. That tool also redraws `og.png`, and without `--fit` it crops the shelf; the `og.png` in Git was drawn with `--fit` and shows the whole shelf. A run that is only meant to redraw the icon also rewrites `og.png`; `git checkout -- public/og.png` brings the old one back.
- Every link to either file carries `?v=3` (`src/index.html`, `src/privacy.html`, `src/404.html`), so that a browser holding an older icon fetches the new one: a browser keeps its tab icons by address, and these files are cached for a day. The host serves the same file whatever the query says. The number goes up by one whenever the icon changes, in the three pages and in `tests/page.test.js`, which holds the tags of the shelf page and, on each of the three pages, that it links the tab icon and links every icon by the shelf page's address.

The dance:
- It is the YMCA, the dance to the Village People's song of 1978: the arms spell Y, M, C and A one after another, with an easy step in between and an open-armed sway at the end. The letters can be read at figurine size.
- The dance is 4.5 s long and ends where it begins. The strip holds 60 cells of it, starting at its calmest picture, his arms low. Even so, the step from the standing figure into cell 0, and from cell 59 back to it, is about as large as the largest step inside the dance, so it reads as a beat. In order: the Y (reached by cell 5), the M (about cell 19), the C (about 28), the A (about 38), arms down, the sway (about cells 47 to 59), and cell 59 leads back into cell 0.

The strip:
- `public/mascot.webp` is 7920 by 1056 px: 30 columns and 3 rows of cells of 264 by 352 px. Row 1: the backflip, cells 0 to 29; cell 29 is him standing, facing the visitor. Rows 2 and 3: the dance, cells 0 to 29 and 30 to 59. No cell is empty: each holds pixels over alpha 128, which `tests/e2e/page.e2e.js` checks.
- It may weigh at most 500 KB, which is counted as 500 times 1024, that is 512,000 bytes; today it is 508,634 bytes. The release gate (`MASCOT` in `tools/make-dist.js`) refuses another size and a heavier file.
- The standing figure is at x 89 to 175, y 92 to 341 (`tests/e2e/page.e2e.js` checks it in the strip). In the dance his soles stand on the same line (y 341), except in dance cells 23 to 26, where they end at y 339 or 340, and the two rows together reach from x 2 to x 261 and up to y 56. These boxes count the pixels over alpha 128. No figure's pixels over alpha 24 touch the border of its cell; a fainter edge may touch it.
- The dancing figure is 1.8% smaller than the standing one (about 4 px in height): at the same size his widest reach, the arms spread in the sway, would not fit a cell. To the right he reaches furthest in the C (dance cells 28 to 30, up to x 261): on a phone, where his cell ends at the window's edge, his hand comes to the edge there and never past it (section 12).

The style sheet:
- `.librarian-figure` shows the strip with `background:url(mascot.webp) 100% 0% / 3000% 300% no-repeat`. The place of a cell: x is its column times 100/29 %, y is 0% for row 1, 50% for row 2 and 100% for row 3.
- There are exactly two `@keyframes`, both inside `prefers-reduced-motion: no-preference`. The dance crosses from row 2 to row 3 inside one of them: `@keyframes librarian-dance{from{background-position:0% 50%}49.999%{background-position:100% 50%;animation-timing-function:step-end}50%{background-position:0% 100%}to{background-position:100% 100%}}`, played as `librarian-dance 4.5s steps(30,jump-none)`. That is thirty steps along the middle row and thirty along the bottom row, 75 ms a cell. Between 49.999% and 50% the timing is `step-end`, which holds the last cell of the middle row for those 0.045 ms and then jumps, so no place between two rows is ever painted. Two keyframes cannot share one place: that is why the crossing takes a thousandth of a percent and not nothing.
- Under the pointer the dance goes round for as long as the pointer stays (`infinite`). After a click it plays once: the whole dance, every letter once, and then he stands.
- `shelf.js` knows the two movements by their names and by the classes `flip`, `tap` and `can-flip`, and holds no numbers of the strip.

Tests: `tests/page.test.js` holds the strip's size, the 3000% by 300%, the keyframes with their stop and the three timings; `tests/shell.test.js` holds the gate's numbers; `tests/e2e/page.e2e.js` watches the dance in a real browser: every picture is a whole cell of row 2 or row 3, the cells come in their order, nearly all 60 are seen, a click's dance does not start over, and under the pointer it starts again from the first cell after the last. `tests/content.test.js` holds the favicon to the logo's paths, one colour, no ground and 2.9:1 or more on the four tab strips; `tests/page.test.js` also holds the icons' address on every page and that each page links the tab icon; `tests/e2e/shell.e2e.js` compares the touch icon in `public/` with the favicon drawn again the way `tools/make-og.js` draws it; `tests/e2e/page.e2e.js` also reads the strip cell by cell (all 90 cells hold a figure, the standing one is at x 89 to 175, y 92 to 341) and switches reduced motion on in the middle of the dance (he stands at once, `tap` is gone, and nothing starts by itself when it is switched off again).

## 15. The mark, the same on both sides

The mark (`src/_logo.html`; a viewBox of 66.3 by 100, plain paths in currentColor, section 12):
- Four paths, in this order: the left piece (a bar with an arm), the V at the top, the right piece, the peak at the bottom. No two touch: the wall shows between them in slits more than 4 units wide (the narrowest is about 4.6).
- The left half is the right half in a mirror, and the mirror stands on the middle line (x = 33.15). The left piece is the right piece mirrored. The V's left arm is the mirror image of its right arm, and its two points on the middle line lie on that line. The long stroke is cut on the middle line: what lies right of the cut is the right leg of the peak, and the left leg is its mirror image.
- Its source is `src/_logo.html` itself.

What follows from it:
- `public/favicon.svg` carries the same four paths, and `tests/content.test.js` refuses a fifth shape (section 14).
- `public/apple-touch-icon.png` and `public/og.png` are drawn with `node tools/make-og.js --fit`: both show the mark.
- A new mark changes the sign on the page too, and `og.png` shows the sign: after a change of the mark, `node tools/make-og.js --fit` redraws both pictures, and the `?v=` number of the icons goes up (section 14).

Tests: `tests/page.test.js` holds the mirror on the numbers of the drawing: each path is one closed outline, and every line and curve of the mark has its mirror image in the mark. `tests/e2e/page.e2e.js` takes the mark from the served page and paints it large: four pieces of ink that do not touch, still four when each is made 2 units fatter all round, and the same picture when it is painted through a mirror.
