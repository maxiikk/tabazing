# Publishing Windowful tabs

What the Chrome Web Store and Firefox Add-ons (AMO) need, and where each part comes from. None of `store/` is packed into the extension: `npm run chrome` and `npm run firefox` pack only what the extension loads (tests/scripts/store.test.js checks it).

## What is here

| File | What it is |
| --- | --- |
| `privacy-policy.md` | The privacy policy. Edit this one. |
| `privacy-policy.html` | The same policy as a page of its own, for hosting. It is made from the Markdown with `npm run store:privacy`, never edited by hand. |
| `permissions.md` | The single purpose, one reason per permission, the data-usage answers, AMO’s data-collection notes, notes for the reviewers, and the risks to look at before submitting. |
| `listing/<lang>.md` | The listing in each of the 10 languages: the name, the short description (132 characters at most, the same text as the manifest’s description), AMO’s summary (250 at most) and the full description. |
| `screenshots/<lang>/01…07-*.png` | 1280 × 800 screenshots in each language: the switcher, the command palette, the accessibility check, the media downloader, the photo editor, the download manager and Settings’ storage view. |
| `screenshots/<lang>/promo-small-440x280.png` | The small promo tile. |
| `screenshots/<lang>/promo-marquee-1400x560.png` | The marquee promo tile. |
| `screenshots/icon-128.png` | The store icon: the toolbar icon at 96 × 96 in a 128 × 128 square, with clear edges as the Chrome Web Store asks. |

## Commands

- `npm run chrome`: `dist/windowful-tabs-chrome-<version>.zip`, for the Chrome Web Store.
- `npm run firefox`: `dist/firefox/` and its zip, with Firefox’s manifest, for AMO.
- `npm run store:privacy`: makes `privacy-policy.html` again after `privacy-policy.md` changes.
- `npm run store:screenshots`: draws every screenshot and promo tile again, in all 10 languages (about 5 minutes). To redo only some: `npm run store:screenshots -- en ar`. It uses the real-browser tests’ Chrome for Testing (`npx puppeteer browsers install chrome` once on a new machine). The demo pages are made up in `scripts/store-screenshots.js`, their titles in `scripts/store-demo-pages.json`, their pictures drawn there: nothing real or copyrighted.

Run `npx vitest run tests/scripts/store.test.js` after changing anything here: it checks the listings’ lengths, that the short description is still the manifest’s, that the policy and the reasons name every permission, that the policy’s page matches its Markdown, and the pictures’ sizes.

## The privacy policy’s address

Both stores ask for a link. Either:

- the Markdown on GitHub: https://github.com/maxiikk/tabazing/blob/master/store/privacy-policy.md (the listings link this one);
- or the page, on GitHub Pages: turn on Pages for the repository (Settings → Pages → Deploy from a branch → `master`, `/ (root)`), then use https://maxiikk.github.io/tabazing/store/privacy-policy.html.

## Chrome Web Store

In the [developer dashboard](https://chrome.google.com/webstore/devconsole), upload the zip from `npm run chrome`, then:

- **Store listing**
  - Description: `listing/en.md`’s “Description”. For each other language (“Add language”), that language’s file. The title and the summary come from the manifest (`_locales/`): the summary is each listing’s “Short description”.
  - Category: **Productivity** → Tools (or Workflow & Planning).
  - Language: English, then Greek, German, Italian, French, Spanish, Russian, Arabic, Hebrew and Romanian.
  - Store icon: `screenshots/icon-128.png`.
  - Screenshots: the store takes up to 5 per language. Use `01-switcher`, `02-palette`, `04-media-downloader`, `05-photo-editor` and `03-accessibility` (or `06-download-manager` / `07-settings-storage` instead of one of them).
  - Small promo tile: `promo-small-440x280.png`. Marquee: `promo-marquee-1400x560.png`.
  - Homepage and support: https://github.com/maxiikk/tabazing and https://github.com/maxiikk/tabazing/issues.
- **Privacy practices**
  - Single purpose: `permissions.md` → “Single purpose”.
  - Permission justification: one box per permission, from `permissions.md` → “Permission justifications”. The host permission `<all_urls>` has its own box.
  - Remote code: “No” (see `permissions.md` → “Remote code”).
  - Data usage: tick as `permissions.md` → “Data usage” says, and certify the three statements.
  - Privacy policy URL: see above.

## Firefox Add-ons (AMO)

On [the developer hub](https://addons.mozilla.org/developers/), submit the zip from `npm run firefox`, then:

- Name: Windowful tabs. Summary: the listing’s “Summary”. Description: its “Description”. Add each other language from its file.
- Categories: Tabs, and Productivity (or Other).
- Screenshots: any of `screenshots/<lang>/0*.png` (AMO has no limit of 5).
- Privacy policy: paste `privacy-policy.md`’s text (AMO keeps its own copy), or give its link.
- Notes for the reviewer: `permissions.md` → “Notes for the reviewer”. The source isn’t minified apart from the vendored libraries in `utils/vendor/`, named there.
- Data collection: the Firefox manifest already declares `"data_collection_permissions": { "required": ["none"] }` (`scripts/firefox.js`); `permissions.md` → “Data collection permissions” explains why, and what to change if a reviewer reads it otherwise.

## Checklist

- [ ] The version in `manifest.json` is the one to publish, its CHANGELOG entry written, `npm test` passes.
- [ ] `npm run chrome` and `npm run firefox` made the zips from a clean checkout.
- [ ] The privacy policy is reachable at the address given to the stores.
- [ ] Single purpose, each permission’s reason and the data-usage answers pasted from `permissions.md`.
- [ ] The listings pasted in all 10 languages.
- [ ] Screenshots, promo tiles and the icon uploaded (redo them with `npm run store:screenshots` after a visible change).
- [ ] Category: Productivity (Chrome), Tabs (Firefox).
- [ ] `permissions.md` → “Risks to check before submitting” read again.
