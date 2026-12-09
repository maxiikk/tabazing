# Windowful tabs: privacy policy

_Last updated: 9 December 2026 (version 6.61.0)_

Windowful tabs is a browser extension for Chrome and Firefox: a tab switcher with a command palette, page tools, a media downloader, a download manager, a photo editor and developer tools. This policy says what it reads, what it keeps, and what it sends anywhere. In short:

- **Everything it keeps stays on your computer**, in the browser’s own storage for the extension. There is no account, no server of ours and no cloud copy.
- **No analytics, no telemetry, no ads, no tracking.** The extension never reports how you use it, what you visit, or that it is installed.
- **We never sell, rent or share your data**, with anyone, for any purpose. We never receive it in the first place.
- It contacts other sites **only to do what you ask** (all listed below), and sends them only what that needs.

The source code is public: <https://github.com/maxiikk/tabazing>.

## What the extension reads, and why

The extension works on your tabs and the pages in them, so it can read a lot. It reads it on your computer, to show it to you; nothing below is sent anywhere unless the section “What is sent over the network” says so.

- **Your tabs, windows and tab groups**: titles, addresses, icons, and a screenshot of each tab (its preview in the switcher).
- **Your browsing history, bookmarks and recently closed tabs**: searched and shown in the switcher’s search and views when you use them.
- **The text a page shows**: its first 15,000 characters, kept in memory only, so the search can find a tab by what it says (Settings can turn this off).
- **Page content, when you use a page tool on it**: the colour picker, the inspector, measuring, the QR scanner, highlights, sticky notes, Draw, the **accessibility check** (run on your computer with the bundled axe-core library), the **form filler** (it reads a form’s fields to fill them, or to save them when you ask), the **JSON viewer**, **broken links**, **page errors** and **Site data** (the site’s cookies and storage, shown only while you have it open).
- **The media on a page**, for the media player (what is playing) and the **media downloader** (which files and streams the page and its players load).
- **Pages on the sites your automatic download rules name**, and only there: the addresses and sizes of their pictures, videos, sounds and links, read on your computer as the page loads (and as new ones appear), so the files a rule wants can be downloaded. Nothing else of the page is read.
- **The network requests of a tab**, only while the **network inspector** is open on it. They stay in that page’s memory and are gone when it closes.
- **Your downloads**, for the **download manager**: the browser’s own download list.
- **The clipboard**, only if you allow it (see `clipboardRead` below), at the moment a snippet with the `{clipboard}` placeholder goes in.
- **What you type in text fields** is never read as a whole: only the last few characters before the caret are compared, on the page itself, with your snippets’ abbreviations. Nothing you type is kept or sent.

## What is stored on your computer

All of it is kept in the browser’s local storage for the extension (and, for big files, the extension’s private file storage) on this device. It is not synced; the one exception is archived tabs (below). Nothing from private windows is kept, apart from files you choose to download.

- **Page previews** (screenshots of tabs), by page address: deleted 7 days after they were last used, 300 at most (plus 80 sharp copies).
- **Closed tabs log**: the address, title and icon of tabs you closed, kept 7 days (200 at most).
- **What you create**: stars, notes, tab and window names, snoozed tabs, highlights, sticky notes, drawings (with their pictures), workspaces, snippets, the form filler’s saved forms (with passwords only if you tick **Include passwords**), Site CSS & JS rules, Request rules, watched pages (with the text they last showed and their recent changes), download rules and planned downloads, automatic download rules (with the addresses each one downloaded, the last 2,000 per rule), environments and responsive-view sizes. They stay until you delete them.
- **Time on sites**: time and visits per site name (never a page’s address), per day, kept 90 days by default (30 to 365 in Settings).
- **Settings**, and small helpers: recent command-palette actions and searches, recent colours, what the search learned from your choices, and the media downloader’s list of files you downloaded (the last 3,000).
- **Caches**: the last exchange rates (6 hours) and the header weather’s last forecast.
- **The photo editor’s current picture** and its layers, until you **Discard** it, and **turbo downloads** and **live stream recordings** in progress, until they are saved or cancelled.
- **Archived tabs** are ordinary browser bookmarks (a “Tabs Archive” folder), so they sync with your browser account if you turned bookmark sync on.

Some things are kept only in memory and are gone when the browser closes: the order you used tabs in, what each tab is playing, the pages’ text, the media a tab loaded, the galleries being collected (Download gallery…), link previews, throttled tabs, and the errors of your scripts and rules.

## What is sent over the network

The extension sends nothing on its own. These are the only requests it makes, each when you use the feature:

| Feature | Who is contacted | What is sent |
|---|---|---|
| Command palette: money conversion, and the money line for selected text | `open.er-api.com` | Only the request for today’s exchange rates. Nothing about you. |
| Command palette: weather, and the header’s weather once you choose a place | Open-Meteo (`geocoding-api.open-meteo.com`, `api.open-meteo.com`) | The place name you type in the search, then the chosen place’s coordinates (rounded to about 10 m) and your units. The header’s weather reads the forecast again when it is shown and the last one is more than 15 minutes old. |
| Media downloader, when you open it on a page | That page’s site and the video or audio players it embeds | The requests the page itself would make for its media, with your cookies for those sites, and the downloads you choose. For a song from a music service, when you download it, a search of YouTube Music for its title and artist. Converting, joining and zipping happen on your computer. |
| Media downloader: **Download gallery…**, when you start it | The gallery’s own site (another one only if you untick **Stay on this site**), and the sites of its files | A request for each of its pages, with your cookies for that site, one at a time with the pause you set (1 second unless you change it), at most the number of pages you set; for **From a pattern** with **Check first which exist**, a HEAD request for each address. Then the files you choose to download. |
| Automatic download rules, only on the sites you list in them | The sites of the files a rule wants | The downloads of those files, as the browser would make them, and a request for a file’s size when a rule has a size condition. |
| Watched pages, only the ones you chose to watch | Each watched page’s own site | A normal request for the page, with your cookies for that site, at the interval you set. |
| Broken links (page tool) | The sites the page links to | A request for each link’s address, without cookies, to see whether it answers. |
| Link preview | The site of the link you preview | The page, loaded as opening the link would. |
| Photo editor, **Edit image** and scanning a picture for QR codes | The site of the picture | A request for that picture. |
| Network inspector (**Replay**, **Fetch the response again**) and live reload | The page’s own site | The request again, as the page made it. |
| Downloads and the download manager | The sites you download from | The download, as the browser would make it. |
| Updates, only in a copy loaded unpacked (from GitHub, not from a store): the look for a newer version at the first switcher open after the browser starts (and once a day if you turn that on), **Check for updates** in Settings ? Version, and **What?s new** before updating | GitHub (`raw.githubusercontent.com`) | A request for the newest `manifest.json` (its version) and, for What?s new, `CHANGELOG.md`, without cookies. Turn the automatic look off in Settings ? Version. A copy installed from a store updates through the store and makes none of these requests. |
| **Update now** in a copy loaded unpacked, writing the folder it was loaded from | GitHub (`codeload.github.com`) | A request for the extension?s newest source code as a zip, without cookies. |
| Selection: **Ask**, **Search the web**, **Open in Google Translate** | The assistant you pick (ChatGPT, Claude or Perplexity), your search engine, or Google Translate | The selected text (for Ask, with the page’s title and address), only when you click it, by opening that site in a new tab. |

The requests to Open-Meteo, er-api and GitHub carry no cookies and no identifier. The extension’s fonts, icons, translations and libraries (axe-core, Faker, Mediabunny, gifenc, acorn) all come with it: nothing is loaded from a CDN, and no remote code is run. The JavaScript of your own Site CSS & JS rules runs only on the pages you chose for it.

Links the extension shows (its website, this repository, the store page to leave a review) open only when you click them.

## Permissions

Each permission the extension asks for, and what it is used for. The optional ones are asked for only when you turn on the feature that needs them, and you can refuse.

- `tabs`: list your tabs with their titles and addresses, switch to them, and close, move, sort, pin, mute, reload, duplicate and unload them.
- Host access to all sites (`<all_urls>`): show the switcher over the page, take the preview screenshots, run the page tools, highlights, sticky notes and Draw on the page you use them on, find a page’s media, read the text a page shows for the search, apply your Site CSS & JS rules, and show link previews.
- `scripting`: put the switcher and the page tools into the page you use them on.
- `storage` and `unlimitedStorage`: keep what is listed above on this device (without the browser’s 10 MB limit, for previews and drawings).
- `favicon`: show each site’s icon (Chrome).
- `sessions`: list and restore recently closed tabs and windows.
- `alarms`: wake up for snoozed tabs, planned downloads, watched pages, Time on sites and tidying.
- `idle`: stop counting time on sites while you are away (it learns only “active”, “idle” or “locked”).
- `bookmarks`: keep the Tabs Archive folder, and search and edit bookmarks in the Bookmarks view.
- `history`: search and show your history, and remove a page from it when you ask.
- `tabGroups`: show tab groups, and group tabs when you ask.
- `contextMenus` (Firefox: `menus`): the extension’s items in right-click menus.
- `downloads`, `downloads.open` and `downloads.ui`: save the media you choose, manage your downloads in the download manager, open finished ones, and hide the browser’s download bubble if you ask (Chrome).
- `offscreen`: a hidden page for what the background can’t do itself: read a watched page’s text, play the download-finished sound, and run turbo downloads and live stream recordings (Chrome).
- `webRequest`: see which media a tab loads (media downloader), and list a tab’s requests in the network inspector. It only watches.
- `webRequestBlocking` (Firefox only): answer a request with one of your own Request rules’ mock responses, only while such a rule is on.
- `declarativeNetRequestWithHostAccess`: apply your own Request rules; send the page’s address as the referrer when the media downloader needs it; and, only inside the extension’s own link preview and responsive views frames, let a page show there although its site forbids framing.
- `cookies`: show, edit and delete the current site’s cookies in the page tools’ Site data, only when you open it.
- `search`: search the selected text with the search engine you chose in your browser.
- `notifications` (optional): system notifications for watched pages and finished downloads, only if you turn them on.
- `clipboardRead` (optional): fill in a snippet’s `{clipboard}` placeholder, only after you click **Allow reading the clipboard**.
- `userScripts` (optional): run your own Site CSS & JS rules’ JavaScript, only after you click **Allow scripts**.
- `nativeMessaging` (optional): talk to the update helper, a small program you install yourself on your computer (from the `native-host/` folder) so a copy loaded unpacked from a git clone updates itself with `git pull`. Asked for only when you click **Allow talking to the helper** in Settings ? Version; the extension sends it only the commands `status`, `pull` and `version`.
- `debugger` (optional, Chrome only): slow a tab’s network (throttling) in Request rules or the network inspector, only while you throttle it. Chrome shows a bar while it is in use.

## Deleting your data

- **Settings → Storage** (“What’s kept on this computer”) shows how much each feature keeps, and **Clean up** removes what can go (the closed tabs list, the photo editor’s unsaved picture, finished download records, pictures no drawing uses, and caches).
- Each feature deletes its own data: delete a note, highlight, drawing, watch, rule, snippet or form; **Delete all the time counted** in Time on sites; **Forget what I downloaded** in the media downloader; **Forget what the search has learned** and **Forget recent actions and searches** in Settings.
- **Uninstalling the extension deletes everything it stored** on this computer. Archived tabs (bookmarks) and the files you downloaded stay: they are yours.
- **Backup & Restore** writes a file only when you ask, where you choose.

## Children

The extension is not directed at children, and it collects no personal information from anyone.

## Changes to this policy

Changes to this policy are recorded in the extension’s changelog and in this file’s history: <https://github.com/maxiikk/tabazing/commits/master/store/privacy-policy.md>.

## Contact

Questions or concerns: open an issue at <https://github.com/maxiikk/tabazing/issues>.
