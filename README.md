# mxaworks.com

The source of [mxaworks.com](https://mxaworks.com), the front page for the things I make. It is a small library: every game or web app stands on a shelf as a book, and opening a book shows its catalogue card. Taking the book out sends you to its own address.

![The front page: four books on a shelf, the library card and the librarian](public/og.png)

## How it works

- Every work is one entry in `content/works.json`. The build turns it into a spine (cover colours, lettering, emblem, call number) and a catalogue card. Every sentence of the pages is in `content/site.json`.
- The site is three HTML templates, one style sheet and one small script. There is no framework and no bundler, and nothing to install: the build uses Node's own modules, and the same input always gives the same bytes.
- The fonts are served by the site itself. The pages carry no inline style and no inline script (one JSON-LD data block is the exception), set no cookie, store nothing and ask no other origin for anything. The host sends a policy that starts with `default-src 'none'`.
- The shelf is a list of `<details>` elements, so the books open and close from the keyboard with JavaScript switched off. `src/shelf.js` only adds comforts, such as Escape putting a book back.
- Nothing moves when the page opens. The librarian on the shelf does a backflip and a short dance when you click him, and he stands still for visitors who ask for reduced motion.
- `tools/make-dist.js` is the gate before every release. It builds the site and then checks what was built, because that is what a visitor gets: nothing inline and nothing from another origin, every link and file resolves, every work has its book, the pictures have their sizes, the host's headers and `ads.txt` are valid. It writes nothing while one check fails.

## Run it

Node 22. The site itself needs nothing installed.

```
node tools/build.js        build into dist/
node tools/serve.js        build, then serve it on this computer the way the host does
node tools/make-dist.js    the release gate: build, then check everything that would go online
```

The built pages also open straight from disk: `dist/index.html`.

## Tests

Around 340 tests. Some read the built pages as text, the others open them in a real Chromium through Playwright, which is the only dependency.

```
cd tests
npm install
npx playwright install chromium
node run.js                everything
node run.js --unit         the tests without a browser only
node run.js page           the files whose name contains "page"
```

`npm run shots` in `tests/` writes screenshots of the three pages at four widths to `tests/shots/`.

## Where things are

| Path | What |
|---|---|
| `content/` | The works and the words: `works.json`, `site.json`, one small mark per work, one picture per work |
| `src/` | The templates of the three pages, the style sheet and the script |
| `public/` | Files copied as they are: the fonts, the icons, the share picture, the librarian's picture strip, the host's headers |
| `tools/` | The build, the template language, the release gate, a local server, and the tools that draw the share picture and fetch the fonts |
| `tests/` | The tests and their runner |
| `docs/CONTRACT.md` | What the pages, the data, the build and the tests rely on from each other. The code names its sections by number. |
| `wrangler.jsonc` | How the host serves the built files |

## Adding a work

Add one entry to `content/works.json`, a mark to `content/marks/` and, if there is one, a picture to `content/plates/`. Then run `node tools/make-dist.js`. The build says what is missing or wrong, entry by entry. `docs/CONTRACT.md`, section 5, lists the fields.

## Licence

The fonts in `public/fonts/` are under the SIL Open Font License 1.1 (`public/fonts/OFL.txt`). The rest of this repository carries no open licence.

This repository is a snapshot of the site's source, so its history is short.
