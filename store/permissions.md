# Permissions and data use, for the stores

What to paste in the Chrome Web Store’s **Privacy practices** tab and in Firefox Add-ons’ review notes. Every line matches the code; the README’s “Privacy and permissions” section says the same at more length, and [privacy-policy.md](privacy-policy.md) is the policy itself.

## Single purpose

> Windowful tabs helps you find, switch between and work with your tabs and the pages in them: a visual tab switcher with search and a command palette, and the tools you use on the open page (page tools, media downloader, download manager, photo editor, notes and drawing, developer tools), all kept on your computer.

## Permission justifications (Chrome Web Store)

One per permission in `manifest.json`. The store shows a box for each one it finds in the uploaded package.

### Required

| Permission | Justification |
|---|---|
| `tabs` | The extension is a tab switcher: it lists the tabs with their titles and addresses, and switches, closes, moves, sorts, pins, mutes, reloads, duplicates and unloads them when the user asks. |
| `storage` | Keeps the user’s settings, page previews, notes, stars, highlights, sticky notes, drawings, workspaces, snippets and rules on this device. Nothing is synced or sent. |
| `unlimitedStorage` | Page previews (screenshots of tabs) and drawings with pictures need more than the 10 MB default. Previews are still capped (300) and expire after 7 days unused. |
| `scripting` | Shows the switcher as an overlay on the page, and runs the page tools (colour picker, inspector, measuring, accessibility check, form filler, Draw, sticky notes, highlights, media downloader) in the page the user opens them on, and registers the small watcher of the user’s automatic download rules on the sites those rules list, and only there. |
| `favicon` | Shows each site’s icon on its tab card and in search results. |
| `sessions` | Lists recently closed tabs and windows in the switcher and restores them with their history. |
| `alarms` | Wakes the background at the right time: reopening snoozed tabs, starting planned downloads, checking the pages the user chose to watch, counting time on sites, and tidying tabs when the user asked for it. |
| `idle` | Stops counting time on sites while the user is away from the computer. Only the idle state is read. |
| `bookmarks` | Keeps the “Tabs Archive” bookmarks folder, searches bookmarks from the switcher, and shows and edits them in its Bookmarks view. |
| `history` | Searches the browsing history from the switcher, shows it in its History view, and removes a page from it when the user asks. |
| `tabGroups` | Shows tab groups (name, colour) in the switcher, and groups tabs when the user asks. |
| `contextMenus` | Adds the extension’s items (page tools, edit image, download media, watch page) to the right-click menus. |
| `downloads` | Saves the media the user picks in the media downloader, and lets the download manager list, pause, resume, retry, cancel and sort the user’s downloads. |
| `downloads.open` | Opens a finished download from the download manager. |
| `downloads.ui` | Hides the browser’s own download bubble when the user turns on that setting, as the download manager replaces it. |
| `offscreen` | A hidden document for what the service worker can’t do: read the text of a watched page, play the download-finished sound, run multi-connection (turbo) downloads and live stream recordings, and read the pages of a gallery the user asked to download (Download gallery…). |
| `webRequest` | Observes (never changes) which media files a tab loads, so the media downloader can list them, and lists a tab’s requests in the network inspector while it is open. |
| `declarativeNetRequestWithHostAccess` | Applies the user’s own Request rules (block, redirect, mock, change headers); sends the page as referrer when the media downloader fetches a file that needs it; and lets a page load inside the extension’s own link preview and responsive views frames (frame-blocking headers removed only for those frames, only while they are open). |
| `cookies` | Shows, edits and deletes the current site’s cookies in the page tools’ Site data panel, only when the user opens it. |
| `search` | Searches the selected text with the user’s default search engine (the selection’s “Search the web”). |
| Host permission `<all_urls>` | The switcher and page tools work on whatever page the user is on: the overlay, tab preview screenshots, the page tools, media detection for the downloader, search inside pages’ text (kept in memory only), Site CSS & JS rules, link previews, the pages of a gallery the user asked to download (fetched with the site’s cookies, one at a time) and the automatic download rules on the sites the user listed in them. No page content is sent anywhere. |

### Optional (asked for at the moment the user turns the feature on)

| Permission | Justification |
|---|---|
| `notifications` | System notifications when a watched page changes or a download finishes, only if the user turns them on. |
| `clipboardRead` | Fills a snippet’s `{clipboard}` placeholder, only after the user clicks “Allow reading the clipboard” in the Snippets settings. |
| `userScripts` | Runs the JavaScript of the user’s own Site CSS & JS rules on the pages they chose, only after the user clicks “Allow scripts”. |
| `nativeMessaging` | Talks to the optional update helper (`native-host/` in the repository), which the user installs themselves so that a copy loaded unpacked from a git clone can update itself with `git pull --ff-only`. Asked for only when the user clicks ?Allow talking to the helper? in Settings ? Version; never used by a store install (the updater for GitHub copies doesn?t show there). The helper takes only `status`, `pull` and `version`, for the folder it was installed for. |
| `debugger` | Throttles a tab’s network (and optionally CPU and cache) from Request rules or the network inspector, only while the user throttles it. Chrome shows its “started debugging” bar meanwhile. |

### Remote code

> No, I am not using remote code. Every script is in the package (including the bundled libraries axe-core, Faker, Mediabunny, gifenc and acorn in `utils/vendor/`). The only code run that is not ours is what the user writes in their own Site CSS & JS rules, run through the `userScripts` API on the pages they chose.

## Data usage (Chrome Web Store)

The form asks which kinds of user data the extension **collects**, which Google defines as data transmitted off the device. Windowful tabs keeps everything on the device, so the honest answer for most types is “not collected”. Two features do send something, at the user’s request, to a third party that answers them:

- **Location**: the place chosen for the weather (its coordinates, rounded to about 10 m) and the place names typed in its search go to Open-Meteo to get the forecast. Tick **Location** to be safe, with “to provide the weather the user asked for”.
- **Website content**: the selection’s Ask, Search and Google Translate open the chosen site in a new tab with the selected text, only when clicked. This is the user sending it, like following a link; it is not collected by the extension.

Then tick the three certifications (they are all true):

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item’s single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

Privacy policy URL: the published `store/privacy-policy.html` (see [README.md](README.md)).

## Firefox Add-ons (AMO)

### Data collection permissions

Since November 2025, a new extension on AMO must say in its manifest what it collects (`browser_specific_settings.gecko.data_collection_permissions`). `npm run firefox` writes:

```json
"data_collection_permissions": { "required": ["none"] }
```

Mozilla’s policy counts as transmission any data handled outside the add-on or the local browser, but allows **implicit consent** for data sent as the direct result of a clearly labelled user action, limited to what the user acted on (policy 6.2.2.2). Windowful tabs sends nothing to us and has no server, and almost every request it makes is of that kind: the weather or exchange rates asked for in the palette, the media the user downloads, the link they preview, the text they send with Ask or Search. Two are not one click’s direct result:

- the header’s weather, once the user chose a place, reads that place’s forecast again (its coordinates, to Open-Meteo) when it is shown and the last one is over 15 minutes old: **location**;
- watched pages are downloaded from their own site at the interval the user set, as the browser would load them.

If a reviewer counts the weather as location collection, the fix is to declare it optional, `"optional": ["locationInfo"]` next to `"required": ["none"]`, and in Firefox call `browser.permissions.request({ data_collection: ['locationInfo'] })` when the user picks the weather’s place (a click), turning the header’s weather off without it.

### Notes for the reviewer

Paste these in “Notes to reviewer” on upload:

- The package is the same code as the Chrome version; only the manifest differs (`scripts/firefox.js`). No minified code of ours; the vendored libraries in `utils/vendor/` are built by `npm run vendor` from the versions in `package.json` (axe-core, Faker, Mediabunny, gifenc, acorn).
- Network requests: Open-Meteo (weather the user asks for), open.er-api.com (exchange rates), and the sites the user works with (media downloads, watched pages, link checks, link previews). A copy loaded unpacked (not one installed from AMO) also looks for a newer version on GitHub (`raw.githubusercontent.com`, and `codeload.github.com` when the user updates it). No analytics or telemetry.
- `nativeMessaging` (optional) talks only to the update helper the user installs themselves for a copy loaded from a git clone; an AMO install never uses it.
- `menus` is Firefox’s name for Chrome’s `contextMenus` (the build renames it): the extension’s right-click menus on pages, links, pictures and the tab strip.
- `webRequestBlocking` is used only to answer requests matched by a mock rule the user made in Request rules, while such a rule is on.
- The link preview and responsive views remove `X-Frame-Options` and `Content-Security-Policy: frame-ancestors` only for the frames the extension itself loads, in that one tab, while they are open, so the user’s chosen page can show inside them. AMO’s policies say add-ons must not relax pages’ security headers: be ready to explain that this touches no page the user visits, only the extension’s own preview frame.
- `userScripts` (optional) runs only the JavaScript the user writes in Site CSS & JS.

## Risks to check before submitting

- **Chrome Web Store, “YouTube” and downloading**: the store refuses extensions that download from YouTube or that let users download copyrighted streaming media without permission. The media downloader supports many video and music sites (and finds songs on YouTube Music). The listing texts here don’t name any of these sites; a reviewer may still test it. Be ready to restrict those sites in the Chrome build if the review asks.
- **AMO**: the header-relaxing note above, and the weather’s location.
