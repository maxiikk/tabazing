# Windowful tabs

**Alt+Tab for your browser tabs, in Chrome and Firefox.** Windowful tabs shows every open tab as a card with a live preview of the page, so you can see where you are going before you get there. Hold Alt and tap Q to flick between tabs, or open it and type to find any tab, a tab you closed earlier, a bookmark or a page from your history. It also stars, notes, snoozes, archives, sleeps, mutes and tidies tabs, one at a time or many at once.

Your tabs stay on your computer. Previews, notes, stars and settings are stored locally by the browser, and nothing about your tabs is sent anywhere. The only things Windowful tabs fetches from the internet, and only when you ask the command palette for them, are today's exchange rates and the weather where you ask ([Privacy](#privacy-and-permissions)).

Current version: **6.24.1** (from `manifest.json`). Available in English, Greek, German, Italian, French, Spanish, Russian, Arabic, Hebrew and Romanian; in Arabic and Hebrew the whole layout runs right to left.

Made by **[MaxiiKK](https://github.com/maxiikk)**. Formerly called Tabazing: your settings, stars, notes and backups carry over unchanged.

---

## Contents

1. [Installation](#installation)
2. [Opening Windowful tabs](#opening-tabazing)
3. [Feature guide](#feature-guide)
4. [Privacy and permissions](#privacy-and-permissions)
5. [Development](#development)
6. [License](#license)

---

## Installation

Windowful tabs runs in **Chrome 123 or later** and **Firefox 140 or later** ([Firefox](#firefox) below). This guide says "Chrome" for both where they work the same.

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this folder (the one that contains `manifest.json`).
4. Pin the Windowful tabs icon to the toolbar if you like. The icon shows how many tabs you have open.

Right after installing, a small card on the page you are on says "Windowful tabs is ready – Press Alt+Q and keep holding Alt to see your tabs; let go to switch".

**Changing the shortcuts:** go to `chrome://extensions/shortcuts`, or open Windowful tabs → **Settings** → **Shortcuts**, which shows the key each command has now and a **Change** button that takes you there. If another app or extension already uses Alt+Q, Chrome leaves it unassigned. Windowful tabs then shows a warning with a button that takes you to that page. On ordinary web pages Alt+Q still works, because the page itself listens for it.

Windowful tabs does not run in Incognito windows.

### Firefox

1. Build the Firefox copy: `npm install` once, then `npm run firefox`. It writes `dist/firefox/` (the extension, with Firefox's own manifest) and `dist/windowful-tabs-firefox-<version>.zip` (the file for [addons.mozilla.org](https://addons.mozilla.org)).
2. To try it: open `about:debugging` → **This Firefox** → **Load Temporary Add-on…** and choose `dist/firefox/manifest.json` (Firefox forgets a temporary add-on when it closes; an installed one comes from the signed zip).
3. Change the shortcuts at `about:addons` → ⚙ → **Manage Extension Shortcuts**, or from Windowful tabs → **Settings** → **Shortcuts** → **Change**, which opens that dialog.

Everything works as in Chrome, over the page and in its own window, with these differences, all Firefox's rules:

- **The command palette** offers only what Firefox lets an extension open: its keyboard shortcuts dialog. Firefox refuses extensions every `about:` page (settings, add-ons, downloads, passwords, clearing data), so those actions aren't offered; **History** and **Bookmarks** open Windowful tabs' own History and Bookmarks views, and the History view has no **Clear browsing data** button.
- **Site icons:** Firefox gives extensions no icon service, so Windowful tabs keeps each site's icon itself, from your tabs (the 1000 most recently seen sites, as small pictures, with your other data). A page from a site you haven't had open since shows a plain globe.
- **Previews** are taken by Firefox as in Chrome: the tab on screen only.
- In Firefox the texts say "Firefox", "private window" and "Firefox Add-ons" where Chrome's say "Chrome", "Incognito window" and "Chrome Web Store".

---

## Opening Windowful tabs

| Shortcut | Mac | What it does |
|---|---|---|
| **Alt+Q** | Option+Q | **Hold Alt and press Q** to see your tabs, with the **previous card in the list** selected (the card before the current tab, in the order the cards are shown). From the first card it wraps around to the last. Keep holding Alt and press Q again to go further back. **Let go of Alt to switch** to the selected tab, just like Alt+Tab. |
| **Alt+W** | Option+W | The same, but selects the **next card in the list** (wrapping around from the last card to the first). Sorted by recently used, the first Alt+W goes to the tab you used just before, like Alt+Tab, even when that is a pinned tab shown first; every step after that follows the cards as shown, pinned tabs included. |
| **Alt+E** | Option+E | Opens Windowful tabs with the current tab selected and **keeps it open**, so you can search, use the arrow keys or the mouse. |
| **Alt+R** | ⌥R | Opens Windowful tabs straight into the [command palette](#command-palette): commands, sums, conversions and search in one box. |
| Toolbar icon | Toolbar icon | Opens Windowful tabs and keeps it open. The first three times, a note reminds you that Alt+Q does this from anywhere. |

While you hold Alt after Alt+Q or Alt+W:

- Press **Q** for the previous card in the list and **W** for the next (both wrap around). Add **Shift** to go the other way.
- **Turn the mouse wheel** to move through the cards. Scrolling a touchpad works too.
- **Tab** and **Shift+Tab** step to the next and previous card too.
- Press **1–9** (Alt is already down, so this is Alt+1–9) to jump straight to that numbered card.
- **Let go of Alt** to switch. If you start typing, move the mouse or let go of Alt without switching, Windowful tabs stays open as if you had pressed Alt+E. Pressing Alt+Q or Alt+W in an open Windowful tabs makes it behave like Alt+Tab again.

**Where it appears.** On normal web pages Windowful tabs opens as an overlay on top of the page. Chrome does not let extensions draw on some pages, such as `chrome://` pages, the New Tab page and the Chrome Web Store. On those, and on pages that block the overlay, it opens in its own small popup window instead. Both versions work the same way. Turn on **Always open in its own window** in Settings to use the popup window everywhere.

**Closing it.** Press **Esc** or switch to another window. Windowful tabs also closes after you pick a tab. Clicking empty space (the backdrop, the header, between cards) does not close it, so a missed click never loses your place.

**The menu.** The **☰** button at the top left opens a drawer from the left with **History**, **Bookmarks**, **Archive** and **Settings** (each with its icon and name; History and Bookmarks show their shortcuts). A press on one closes the drawer and opens that dialog; **Esc**, its **×** or a press beside it closes it. **↑ / ↓** move between its buttons. The header itself keeps only ☰, **New tab**, the search box (and the media player), ⓘ and GitHub.

**The source.** The GitHub button at the top right, after ⓘ, opens Windowful tabs' repository in a new tab.

**All the shortcuts.** The **ⓘ** button at the top right opens a card that lists every keyboard and mouse shortcut, grouped into opening and switching, moving around, acting on cards, search, the command palette, and what Esc does. It takes the keyboard focus; **Tab** stays inside it, and **Esc**, its **×**, a click outside or ⓘ again closes it. Settings → **Shortcuts** lists the same keys, next to the Chrome shortcuts that open Windowful tabs.

**A narrow window.** The header wraps cleanly down to about 800 px wide: below 1100 px the media player moves to its own row under the search box, and below 900 px New tab shows only its icon. The cards always start right below the header.

**Open when Chrome starts.** Turn this on in Settings and Windowful tabs shows all your tabs a few seconds after Chrome starts, once your tabs have been restored.

**"Looking for a tab?"** If you often click through tabs one by one (Ctrl+Tab, Ctrl+PgDn), a small note may suggest Alt+Q instead. It appears at most once a day and three times in total. It stops once you are using Windowful tabs, and **Don't show again** turns it off for good.

**First-run tour.** The first time you open Windowful tabs, a short tour walks through switching (hold Alt and press Q; let go to switch), moving around, search, the command palette, workspaces and the other tools for many work tabs (search inside pages, its filter, related tabs), the buttons on each card (notes among them), snooze and archive, selecting many tabs (every card shows its tick box for that step), sorting, the window list and the media player (when they are on screen) and settings. Use **Next**, **Back** or **Skip**, or the ← → arrow keys. Esc closes it. **Settings → Replay the tour** shows it again.

---

## Feature guide

### Cards and previews

Each open tab is a card that shows the page title, its favicon and a screenshot of the page.

- Chrome only lets extensions screenshot the tab that is currently on screen. Windowful tabs takes a picture every time you look at a tab, so previews fill in as you use your tabs. A tab you have not looked at since Chrome started shows its icon and "No preview yet".
- Right after Windowful tabs opens, the previews of the cards that fit on the screen are read first; the others follow a moment later. Until a card's preview arrives it shows just its icon on a plain tile.
- **Lite mode** (Settings → Cards → **Lite mode**): every card shows its page's icon instead of a screenshot, no screenshots are taken at all, and nothing animates. Lighter on slow computers and with hundreds of tabs.
- With more than 48 open cards, the default card size uses slightly narrower cards, so more fit on the screen.
- **Pinned tabs come first**, followed by the rest in the order you chose under [Sort](#sort-and-filters). Settings → **Pinned tabs first** turns this off.
- The **first nine cards are numbered**. Press **Alt+number** (⌥+number on a Mac) to switch to that tab.
- Titles get **two lines** on the default-size cards (Settings → **Title lines** → One line keeps them to one; small cards always use one).
- Small tags sit on the top left of the preview (in the List size, compactly in the row):
  - how long ago you last looked at the tab ("3 days ago", for tabs not viewed for a day or more; Settings → **Show "days ago" tags** turns them off)
  - which window it is in (when you view tabs from several windows)
  - **Back from snooze**, for a tab a snooze has just reopened, until you look at it
  - a pin for pinned tabs
- The site name shows next to the title on wide cards that have no tags.
- A speaker in the header marks a tab playing sound (click it to mute or unmute).
- The **☆ star** and **× close** buttons appear at the end of the header while the pointer is on the card (they are for the mouse: the keyboard has Shift+F10 and the keys); while hidden they take no room from the title. A starred page's star stays in view.
- Asleep tabs (unloaded by Chrome to save memory) show a moon with "Asleep".
- Hover a card to see its full title and address. Hovering doesn't select it: the selected card (lifted, what Enter opens) stays where the keyboard put it, and a click switches to the tab.

#### Capture preview / Capture all previews

- **One tab:** a card with no preview has a **Capture preview** button (or press **Alt+P** / Option+P with the card selected). Windowful tabs shows that tab for a moment, takes its picture and comes back.
- **Many tabs:** when some tabs have no preview, a small **camera button with the count** appears in the toolbar; its tooltip says "N without preview · Capture all" (or "Capture these" when the view is narrowed) and what it does. A small progress window opens, and each tab is shown briefly (up to 100 per run) before you are taken back where you were. Click **Stop** in that window to stop early. Asleep tabs are skipped so they are not woken up.
- Some pages cannot be captured, such as Chrome's own pages and the Web Store. If Chrome's **Site access** for Windowful tabs is not set to "On all sites", previews cannot be taken; Windowful tabs says so and offers an **Allow on all sites** button.

#### Big preview

- Press **Space** (with nothing typed in the search box), or **Shift+click** a card's preview, to see it in full size in the middle of the screen.
- In the big preview, **← / →** move to the previous or next card, **Enter** opens that tab, and **Esc**, Space or clicking outside closes it.

### Keyboard reference

On a Mac, "Alt" is the Option key (⌥).

| Key | Windows / Linux | Mac | What it does |
|---|---|---|---|
| Move | ← → ↑ ↓ | ← → ↑ ↓ | Move the selection between cards. With the search list open, ↑ ↓ move through the results. |
| Next / previous | Tab / Shift+Tab, while holding Alt | Tab / Shift+Tab, while holding ⌥ | Step to the next / previous card in the list (wrapping around), like Alt+Tab. Without Alt held, Tab moves the keyboard focus through Windowful tabs' buttons and fields, as on any page. |
| Card actions | Shift+F10 or the Menu key | Shift+F10 | Open a menu of everything you can do with the selected card: select it, star, copy link, capture, reload, duplicate, put to sleep, mute, pin, snooze, archive, note, bookmark, close. (Right-clicking a card, or its **⋯** button, opens the same menu.) |
| Jump | Alt+1 … Alt+9 | ⌥1 … ⌥9 | Switch to that numbered card. Works at any time, including while still holding Alt after Alt+Q. Plain digits do the same while you are not typing in the search box; there they type, so you can find titles that start with a number. |
| Tick | Ctrl+Space | ⌘Space | Tick or untick the selected card (see [Selecting many tabs](#selecting-many-tabs-and-the-actions-bar)). |
| Tick a range | Shift+← → ↑ ↓ | Shift+← → ↑ ↓ | Tick from the selected card to where the arrow goes, like in a file list; going back shrinks the range. Not while typing in the search box, where they select text. |
| Open | Enter | Enter | Switch to the selected tab, or open the highlighted search result. |
| Address / Google | Shift+Enter | Shift+Enter | Open what you typed as an address, or search Google for it. |
| Big preview | Space | Space | Show the selected card's preview in full size (when nothing is typed). |
| Close tab | Del | ⌘⌫ | Close the selected tab (on a group's tile, all its tabs; Undo brings them back in the group). On a snoozed tab, cancels the snooze. On a "Starred, not open" card, removes the star. On a recently closed one, removes it from the list. |
| Leave group | Esc, or Backspace | Esc, or ⌫ | In a [tab group](#tab-groups), go back to all tabs (Backspace with the search box empty). |
| Undo | Ctrl+Z | ⌘Z | Undo what you last did in Windowful tabs: reopen closed tabs, or move merged or moved tabs back (when the search box is empty). |
| Star | Alt+S | ⌥S | Star or unstar the selected page. |
| Capture | Alt+P | ⌥P | Take a preview of the selected tab. |
| Search | Ctrl+F | ⌘F | Jump to the search box. Just typing anywhere works too. |
| Windows | Ctrl+← / Ctrl+→ | ⌃← / ⌃→ | Show the previous or next window's tabs, or all windows (when there is more than one window). |
| Back / close | Esc | Esc | In this order: clears the search, leaves the duplicates view, clears the ticks, leaves the tab group, closes Windowful tabs. |

All of these, and the mouse shortcuts below, are also listed in the **ⓘ** card at the top right.

### Shortcuts on web pages

While you are on any web page, without opening Windowful tabs (Alt+Shift is ⌥⇧ on a Mac):

| Key | What it does |
|---|---|
| **Alt+Shift+C** | Copies the page's title and link as Markdown (`[Title](https://…)`), ready for a pull request, a work item or chat. |
| **Alt+Shift+S** | Stars the page, or takes its star off. |
| **Alt+Shift+Z** | Back to the tab you used before (as a quick Alt+Q tap, with nothing shown). |
| **Alt+Shift+F** | Opens Windowful tabs on the tabs of this page's site or project: `site:` and its address are typed in the search box (`site:dev.azure.com/contoso/shop`). |
| **Alt+Shift+P** | Pins or unpins the tab. |
| **Alt+Shift+M** | Mutes or unmutes the tab. |
| **Alt+Shift+D** | Duplicates the tab (right after it, in its tab group). |
| **Alt+Shift+1** … **9** | Switches to the [workspace](#workspaces) with that digit; **Alt+Shift+0** back to all tabs. |

A short note at the bottom of the page says what happened ("Starred", "Link copied as Markdown"). They never act while you type in a field or an editor (there the keys are its own: on a Mac, Option+Shift types characters such as € or Ç), and a digit only when a workspace has it (0 while there is one), so the pages' own Alt+Shift shortcuts keep working otherwise. These keys work on web pages, not on the browser's own pages (`chrome://`, the New Tab page), where Chrome lets no extension listen. Settings → Shortcuts → **Shortcuts on web pages** turns them off, and then these keys are the pages' own again.

### Mouse

| Action | Result |
|---|---|
| Click a card | Switch to that tab, or reopen a closed, snoozed or starred page. Always, even while some tabs are ticked. |
| Shift+click a card's preview | Big preview. |
| Ctrl+click (Cmd+click) a card | Tick or untick it. |
| Click the tick box on a card | Tick or untick it. |
| Shift+click a tick box | Tick every tab between the last one you ticked and this one. |
| Right-click a card, or its **⋯** | The card's menu (everything it can do). |
| Middle-click (press the wheel) | Close the tab. |
| Drag a card | Onto a tab group's tile: put the tab in that group, at its end (in any sort). Sorted **By order** (see below), also: move the tab in the tab strip. More below, under **Drag and drop**. |
| Alt + mouse wheel | Step through cards while holding Alt after Alt+Q or Alt+W. |

#### Drag and drop

While you drag, the places that take what you drag are outlined, and the one under the pointer lights up.

| Drag | Onto | What happens |
|---|---|---|
| A **recently closed** tab, a **snoozed** tab or a **starred** page that isn't open | The open tabs (anywhere on their list) | It opens there **in the background**: you stay where you are and Windowful tabs stays open. A closed tab leaves Recently closed; a snoozed one its snooze. Sorted **By order**, drop it beside a card to open it right there. In a group's view it opens in that group. |
| The same | A tab group's tile | It opens in the background **at the end of that group**. |
| The same | A window in the list on the left | It opens in the background in that window. |
| Open tabs (or the ticked ones), a group's tile | A window in the list on the left | They move to the end of that window; **Undo** moves them back. |
| Open tabs, a recently closed tab or a starred page | **Snoozed** | The snooze choices open, for them. |
| Open tabs, a group's tile | **Recently closed** | They close (**Undo** reopens them). |
| A link, from another window or app | The open tabs, a group's tile or a window | It opens there in the background. |

### Workspaces

A workspace is a set of tabs that belong together: a project's pull requests, pipelines and work items, Wrike, a client, a side project. Switch to one and Windowful tabs shows only its tabs (Alt+Q / Alt+W go through them), its recently closed and snoozed ones, and its tabs first in the search; until you switch to another one, or back to all tabs. It stays the one in use the next time you open Windowful tabs, and after the browser restarts.

- **Its buttons** sit by the **Open tabs** heading, small, in one row: **All**, then each workspace with its colour, its name and how many tabs it has (the one in use pressed), then **+**. A press switches. With none yet, only **+ Workspace** shows.
- **Its shortcut:** **Alt+Shift+1** … **Alt+Shift+9** switch to the workspace with that digit, inside Windowful tabs and on any web page; **Alt+Shift+0** shows all tabs again. From a page, the workspace's tab you used last is shown; already on one of its tabs (or with none open), Windowful tabs opens on its tabs; with none open and pages to open, those open.
- **The command palette** has "Workspace: *name*" for each, "All tabs (no workspace)" and "New workspace of *site*".
- **Making one:** **+** makes one of the selected card's site or project (its name, its address, the next free colour and digit) and opens it in Settings; a card's menu has **Add this site to a workspace…**. Right-click a workspace's button to edit it or delete it (Undo brings it back).
- **Settings → Workspaces** has every workspace's **Name**, **Colour**, **Shortcut** (Alt+Shift+1–9, each digit for one workspace), and what belongs to it:
  - **Addresses**, one per line: a tab belongs to it when its address has one of them in it, without `https://` and `www.`: `dev.azure.com/contoso/shop`, `wrike.com`, `github.com/acme/api`; a `*` stands for anything (`*atlassian.net/browse/SHOP-`).
  - **Tab groups**, by their names: every tab in a group of that name.
  - **Pinned tabs belong to it too**, if you like.
  - **Pages to open**: opened when you switch to it from a page and none of its tabs is open (its board, its pipelines).
  Changes are saved as you type. Up to 20 workspaces.
- Workspaces are in your [backups](#backup--restore).

### Search

Type anywhere and the text goes into the search box, which says what it searches ("Search tabs, history, bookmarks and the archive"). As you type, a dropdown under the box shows **one ranked list** of everything that matches, best match first:

| Icon / source | What it covers |
|---|---|
| Open tab | Your open tabs, by their title, address and note, and by **the text they show** (see [Searching inside pages](#searching-inside-pages)). A tag shows the window if it is a different one. |
| Recently closed | Tabs and windows closed in the **last 7 days**. |
| Archived | Pages in your [Archive](#archive). |
| Bookmark | Your Chrome bookmarks, with their folder path (unless Settings → Search → **Include bookmarks** is off). |
| History | Pages from your browsing history: the last 90 days, plus Chrome's own history search for older pages (unless Settings → Search → **Include history** is off). |

- An icon at the right of each row shows where the result comes from. If the same page is found in several places, it is listed once, under the most useful source (an open tab comes before its bookmark, for example).
- **By what a page is:** besides its title, address and note, a tab is found by its state: **pinned**, **asleep**, **playing**, **muted**, **starred**, with a **note**, in a **group**; and other pages by where they are: **closed** (recently closed), **archived**, **snoozed**, **bookmarked**, **history**. In your language and in English; with other words too ("pinned youtube"). These words count from their start and exactly (three letters or more), never as typos. The same goes for the command palette and the History and Bookmarks boxes.
- **Accents are optional:** "eglise" finds "Église" and "καρτελα" "Καρτέλα".
- **It learns what you choose.** The result you chose for some words comes first the next time you type them, or the start of them: choose your pipeline's run once for "pipe", and "pi" brings it first after that. Each choice counts less as the weeks go by; pages of your history you visit often, or visited today, also come before others that match as well. Kept on this computer only; Settings → Search → **Learn from the results you choose** turns it off, and **Forget what the search has learned** empties it.
- **Typos are fine.** Words can match at the start of a word, as initials ("pr" finds "Pull request"), anywhere in a word, as letters in order ("gh" finds "GitHub"), or with one wrong, missing, extra or swapped letter (two in long words). Words that contain digits must be typed exactly. Search also looks at the **notes** you wrote on tabs.
- **↑ / ↓** move through the list, **Enter** opens the highlighted row, and a click does the same. Pointing at a row doesn't move the highlight (as with the cards); the same goes for the command palette. Open tabs are switched to. Closed tabs are reopened with their back/forward history when Chrome still has it. Bookmarks and history entries switch to the tab if the page is already open, or open a new tab otherwise. A click elsewhere hides the list (typing brings it back); while it is hidden, Enter opens the selected card instead.
- **Nothing found?** The list offers **Open \<address\>** when what you typed looks like a web address, and **Search Google for "…"**. **Shift+Enter** does this at any time.
- The count in the search box shows how many open and closed tabs matched.
- While searching, the bar at the bottom offers a **Select all N matching tabs** link, so you can act on every match at once (see [Selecting many tabs](#selecting-many-tabs-and-the-actions-bar)).
- The cards behind the dropdown keep their places while you search, but the ones that don't match are dimmed (and a dimmed selected card loses its glow). Press Esc to clear the search.
- With **Include history** or **Include bookmarks** turned off in Settings, Windowful tabs doesn't read that source at all. **Include the archive** and **Include recently closed tabs** leave those out of the list too, and **Results in the list** shows 8, 14 (default) or 24 rows at once.

#### The filter: one kind of result

On top of the results, a row of buttons shows how many results each kind has: **All**, **Tabs**, **In pages**, **Closed**, **Archive**, **Bookmarks**, **History** (only those Settings → Search looks through). Press one, or **Alt+↓ / Alt+↑** (⌥↓ / ⌥↑) from the search box, to see only that kind; the list then shows up to 60 of them. Emptying the search box goes back to **All**.

You can also type it: `in:tabs`, `in:pages`, `in:closed`, `in:archive`, `in:bookmarks` or `in:history` anywhere in the box, and **`site:`** keeps the results of one site or project: `site:wrike`, `site:github.com/acme/api`, `site:dev.azure.com/contoso/shop`. With `site:` alone and no words, the list is everything of that site. These words aren't searched for themselves, and **Shift+Enter** hands them to Google as typed (where `site:` works too).

#### Searching inside pages

Search also finds open tabs by **the text they show**, not only by their titles and addresses: a word from a pull request's description, a work item's comments, a build log's first lines, a document. Such a tab comes below the tabs whose title or address matched, with the words marked in a line of its text and an **In pages** tag; a few of them always get a place in the list, and **In pages** (the filter) shows all of them, also the tabs whose title matched too.

- Each page's text is read on the page itself a moment after it has loaded, and again each time you leave the tab (pages change while you use them): its first 15,000 characters, never what is typed in its fields or editors (a draft, a comment being written). Only the page's own frame is read, not the frames inside it. When a tab goes to another page, the text the one before showed is forgotten.
- Three letters or more are needed; every word typed must be on the page (accents optional).
- The text stays **in memory on this computer** (`storage.session`): it is never written to disk, never sent anywhere, and it is forgotten when its tab closes and when the browser closes. Settings → Search → **Search inside pages** turns it off, and then everything kept is forgotten at once and pages read nothing more.
- Pages that were open before Windowful tabs was installed or updated are read the next time you leave them.

#### Azure DevOps, GitHub, GitLab, Jira and Wrike

Windowful tabs knows what a page is on the sites you keep many tabs of, from its address alone:

| Site | Recognized |
|---|---|
| Azure DevOps (`dev.azure.com`, `*.visualstudio.com`) | pull requests, work items (also opened over a board: `?workitem=`), builds, pipelines, releases, repositories, commits, wikis, boards and backlogs, with their project and repository |
| GitHub, GitLab, Bitbucket | pull and merge requests, issues, CI runs (Actions, pipelines), commits, repositories, wikis |
| Jira (`*.atlassian.net`) | issues by their key (`SHOP-123`), also opened over a board |
| Wrike | tasks and folders, however the app writes their address |

- **A tag on the card** says what it is: **PR 42**, **#4567** (a work item), **Build 901**, **Release 12**, **Repo**, **Task 123456**, **SHOP-7**, with a dot in the site's colour; its tooltip names the project and repository. The same tag shows on search results. Settings → Cards → **Show what Azure DevOps, GitHub, GitLab, Jira and Wrike pages are** turns the tags off.
- **Search finds them by it**, in your language and in English: "pr 42", "42", "pull request", "build 901", "work item", the repository's name ("web"), the project's ("shop"). Numbers are typed exactly.

### Command palette

One box for doing things, not just finding tabs, like the command palettes of code editors and Spotlight.

**Opening it.** Press **Alt+R** (⌥R on a Mac) on any page: the palette opens on its own, over the same dimmed backdrop as the switcher, without the switcher behind it. (Chrome keeps a shortcut it has already assigned when Windowful tabs is updated: if yours still says Ctrl+Shift+Space, change it at `chrome://extensions/shortcuts`.) Inside Windowful tabs, type **>** as the first character in the search box, or press **Ctrl+K** (⌘K). Like Alt+Q, the shortcut can be changed at `chrome://extensions/shortcuts`; on web pages it works even when Chrome left it unassigned.

A panel opens at the top centre with one box and one list; the switcher behind it is dimmed. As you type, the list mixes, best match first:

- **A quick answer** (a calculator icon): a sum or a conversion, shown big. **Enter** copies the result, **Shift+Enter** (or the copy button on the row) the whole expression, such as `10 km = 6.21371 mi`.
- **Actions**, found by their name and other words for them ("refresh" finds Reload) in your language and in English, so "new tab" works in every language. Typos are fine, as in the search. An action comes before a search result that matches as well.
- **Search results**: exactly what the search dropdown shows for the same text (open tabs, recently closed, archived, bookmarks, history), with the same icons and pictures.

With nothing typed it lists the most useful actions first, then the ones you ran recently (tagged **Recent**), then all the others. Only what can be done right now is listed (no "Merge windows" with one window, no media controls when nothing plays).

**Keys.** **↑ / ↓** choose, **Enter** runs, **Shift+Enter** runs and stays in the palette (to zoom in a few steps, say), **Esc** goes back to your tabs with the search box as it was, or closes Windowful tabs when you opened the palette with the shortcut. **Backspace** in the empty box also goes back. The mouse works too.

After an action, Windowful tabs gives you the page back when the action was about the page or Chrome (reload, zoom, full screen, media, opening Chrome's pages), shows the switcher when the result (or its **Undo**) is there (closing tabs, pinning, theme, sort…), and stays in the palette after copying, with a note.

**Actions**

| Group | Actions |
|---|---|
| Chrome | New tab · New window · New Incognito window · Reopen the last closed tab · Chrome settings · Windowful tabs in Chrome's extension settings · Extensions · Extension keyboard shortcuts · Chrome history · Downloads · Bookmarks manager · Clear browsing data · Passwords |
| This tab (the one Windowful tabs was opened over) | Reload · Duplicate · Pin / Unpin · Mute / Unmute · Close tab · Close the other tabs in this window (not pinned ones) · Move this tab to a new window · Zoom in / Zoom out / Reset zoom (Chrome's own steps, 25 % to 500 %) · Full screen / Exit full screen · Copy link · Copy title and link (Markdown) · Bookmark this page · Related tabs · Group / Close the tabs of this site or project |
| Windowful tabs | Close duplicate tabs · Merge all into this window · Put tabs not used for a week to sleep · Close / Archive the tabs not used for a week · Snooze this tab… · Archive this tab · Open the archive · Windowful tabs settings · Keyboard and mouse shortcuts · Theme: dark / light / match system / midnight / ocean / forest / paper / high contrast · Sort by recently used / order / name / site · Capture all previews · Replay the tour · Media: play, pause, next, previous |

Closing, moving and archiving tabs keep their usual **Undo**.

**Quick answers** (worked out on your computer):

| Type | Examples |
|---|---|
| Sums | `2+2`, `(1 + 2) * 3`, `2^10`, `10 % 3` (remainder), `1,234.5 * 2`, `sqrt(16)`, `abs(-3)`, `round(2.5)`, `floor`, `ceil`, `cbrt`, `ln`, `log`, `sin(30)` (sin, cos and tan use **degrees**), `pi`, `2pi`, `e` |
| Percentages | `15% of 80` = 12, `80 + 15%` = 92, `80 - 15%` = 68 |
| Units | `10 km in mi`, `10km to miles`, `70f in c`, `5 lb kg`, `2 GB in MB`, `1 GiB in MB`, `1.5 h in min`, `100 km/h in mph`, `100 sq ft in m2`, `1 gal in l`; lengths, weights, temperatures, volumes, areas, speeds, data sizes (KB, MB… in 1000s; KiB, MiB… in 1024s; bits as "bit", "Mbit"…) and times. A unit alone converts to its usual counterpart (`10 km` → miles). |
| Number bases | `255 in hex`, `0xff`, `0b1010 in dec`, `hex 255`, `bin 5` |
| Colours | `#ff8800` → `rgb(255, 136, 0)` and `hsl(32, 100%, 50%)`; `rgb(255, 0, 0)` → `#FF0000`; `hsl(…)`; add `in hsl` to choose. The row shows a swatch. |
| Time zones | `time in Tokyo`, `Tokyo time`, `now in UTC`, `3pm London in New York`, `15:30 in Tokyo` (from your time zone), `time in UTC+3`; city names in English, Spanish or Russian, abbreviations like PST or CET, and every time zone Chrome knows (`Europe/Paris`, or just `Paris`) |
| Dates | `days until 2027-01-01`, `days since 2026-01-01`, `days between 2026-01-01 and 2026-12-25`, `2026-10-18 + 30 days`, `today - 1 month` (a month later than Jan 31 is the end of February) |

Numbers show in your language's format; calculations are rounded to 12 significant digits (so `0.1 + 0.2` is 0.3) and conversions to 6. Enter copies plain digits (`1234.5`, no thousands separator), a unit result with its unit, and a date as `YYYY-MM-DD`. A comma alone is the decimal mark (`1,5` = 1.5), except in English, where `1,234` is a thousand.

**Currency:** `10 usd in eur`, `$10 to €`, `5 dollars in euros`, `100 rub` (to euros when no currency is named; dollars from euros), with today's exchange rates from [open.er-api.com](https://www.exchangerate-api.com) (free, updated daily, 160+ currencies; read again after six hours, and the last ones are used when they can't be read). Enter copies the amount, Shift+Enter the whole conversion. Bitcoin and Ether have no rate there.

**Weather:** `weather Athens`, `Athens weather`, `weather in New York`, and as the other languages ask (`Wetter Berlin`, `καιρός Αθήνα`, `météo Paris`, `погода Москва`…): the temperature and the sky now, what it feels like, the wind and the humidity, from [Open-Meteo](https://open-meteo.com) (free, no account). In °F and mph for places in the United States (and Liberia and Myanmar), °C and km/h everywhere else. A place name can be written in any language Windowful tabs knows (`weather Θεσσαλονίκη`). Enter copies it.

### Media player

When a tab is playing a video or music, a small player appears in the header, right of the search box and the same height (in a window narrower than 1100 px, on its own row under the search box). It shows the preview of that tab (or its icon), the title of what is playing (and the artist or the site under it), and **Previous**, **Play / Pause** and **Next** buttons. It is hidden while nothing plays, and while you hold Alt after Alt+Q or Alt+W.

- **Play / Pause** works on any video or audio. **Previous** and **Next** work where the site has its own previous / next track buttons (the ones Chrome's own media controls show, as on YouTube, Spotify or SoundCloud); elsewhere they are greyed out.
- The **⌄** button at the end opens **All media in your tabs**: one row per tab that has something to play, in every window, playing first. Each row has its preview, title, site, a moving-bars sign while it plays, and its own **Previous**, **Play / Pause**, **Next** and **Go to tab** buttons. Click a row to show it in the header player; double-click it to play or pause it. **Go to tab** switches to that tab, like picking its card. **Tab** moves through the list, **Esc**, a click outside or the ⌄ again closes it.
- What counts is what Chrome's own media controls list: a video or audio shows up once it has **played with sound**. Media that is there but hasn't played yet, muted autoplay videos (feeds, backgrounds, animated "GIFs", hover previews), videos without sound and sounds shorter than 5 seconds never show. One thing more than Chrome: a site's own player also shows when you watch it **muted or with its volume at 0** (a YouTube video with the sound off), that is, a video the site names for Chrome's media controls that is at least 400×225 on the page. Once it has played, it stays while paused, muted or finished (also when the site stops it to play something in another tab, as YouTube does), until it is taken off the page, the page loads something else, or it has been paused for an hour.
- The rows themselves don't take the keyboard focus or light up: only their buttons do. (The row shown in the header player is still marked for screen readers.)
- Pages that were already open when Windowful tabs was installed, updated or reloaded get the player at once, including media that played there before; their **Previous** / **Next** work after the page is reloaded (or once the site sets them up again, as YouTube does for every video).
- If a page doesn't respond (some players ignore outside play requests), a message says so and the button goes back.

### Windows

- **Show tabs from all windows** (Settings) lists the tabs of every Chrome window. When it is off, Windowful tabs shows only the window you opened it in.
- With more than one window shown, a **window list** appears on the left. It starts with **Merge all into this window**, then **All windows**, then each window with a small picture of the tab it is showing and its number of tabs. Click a window, or press **Ctrl+← / Ctrl+→**, to see only that window's tabs. Cards from other windows carry a "Window N" tag.

#### Merge windows

- **Everything into this window:** click **Merge all into this window** at the top of the window list. All the other windows' tabs move into the current window, after the tabs it already has, at once. Pinned tabs stay pinned and the emptied windows close. (When **Show tabs from all windows** is on but the window list isn't shown, the **Open tabs** row has a **Merge N windows into this one** button instead, next to Sort; with that setting off, there is no merge button, since the other windows aren't in view.)
- **One window:** hover a window in the window list and click its **merge** icon to pull just that window's tabs in.
- A message offers **Undo** (or press Ctrl+Z / ⌘Z): every tab goes back to its window and place, and a window the merge closed is made again, behind Windowful tabs.

### Sort and filters

Sort and the filter chips sit at the right end of the **Open tabs** heading, since they only sort and filter the open tabs (on a narrow window they wrap under it).

**Sort** (the dropdown; your choice is remembered):

| Option | Order |
|---|---|
| **By recently used** (default) | Most recently used first, like Alt+Tab. |
| **By order** | The same order as Chrome's tab strip, current window first. **Drag cards to move tabs**: drop on the left or right half of another card to place the tab before or after it. If you selected several tabs, they all move together. With all windows shown, you can drag a tab into another window. Dropped on a tab group's tile, tabs join the group **at its end**, in their order (a pinned tab is unpinned first). |
| **By name** | Title, A to Z. |
| **By site** | A section per site or project, the most recently used first: an Azure DevOps project, a GitHub repository, a Jira project, Wrike, or any other site (its host). Each section has its icon, its name and how many tabs it has, and collapses with a click (remembered). Sites with a single tab share one **Other sites** section at the end. Tab groups don't become tiles here: each tab is with its site's, tagged with its group. Alt+Q / Alt+W step through the cards as shown, site by site. |

Pinned tabs come first in every order (unless Settings → **Pinned tabs first** is off).

**Filters** (chips next to Sort): pick one at a time, and click it again to turn it off. A chip only appears when some tab matches it. Each chip shows just its icon and how many tabs it applies to; point at it for its name (screen readers hear the name and the count, such as "Pinned: 2").

| Chip | Shows |
|---|---|
| **Starred** | Only starred pages. Starred pages that are not open appear below in a **Starred, not open** section; click one to open it. |
| **Audio** | Tabs that are playing sound or are muted. |
| **Pinned** | Pinned tabs. |
| **Asleep** | Tabs that are unloaded, or marked to sleep. |
| **Notes** | Tabs that have a note. |
| **Updated** (⚡) | Tabs whose title or icon changed while you weren't looking at them (see [Updated in the background](#updated-in-the-background)). |

### Buttons on each card

Hover a card to show its quick buttons at the top right of the preview (only the mouse can press them; the keyboard has the card's menu, Shift+F10). With the **List** card size, they sit in the card's single row. On a narrow card they wrap rather than run off its edge. Only the most used ones are on the card; **⋯** opens the card's menu with everything else.

| Button | What it does |
|---|---|
| Pin / Unpin | Pins or unpins the tab. (A tab that plays sound has its mute button in the header, the speaker, so pin is the one on the card.) |
| Snooze (clock) | Closes the tab now and reopens it later. See [Snooze](#snooze). |
| Archive (box) | Moves the tab into the archive. See [Archive](#archive). |
| Note | Adds or edits a note. See [Notes](#notes). |
| ⋯ | The card's menu: select, star, copy link, capture preview, reload, duplicate, put to sleep, mute / unmute, pin / unpin, snooze, archive, note, **Bookmark…**, close. Right-clicking the card opens the same menu at the pointer, and Shift+F10 (or the Menu key) on the selected card. |

The card header also has a **☆ star** and an **× close** button.

### Stars

- Click **☆** on a card, or press **Alt+S** (⌥S), to star a page. Click or press again to remove the star.
- Stars belong to the page's address, not to the tab. A starred page stays starred after you close it, and it is kept by Windowful tabs, not in Chrome's bookmarks.
- The **Starred** chip (a star and a number, at the end of the Open tabs heading) shows how many pages are starred. Click it to see only starred tabs, plus starred pages that are **not open**, which you can reopen with one click. Pressing Del on one of those removes its star.

### Notes

1. Click the **note** button on a card.
2. Type your note (up to 1,000 characters). It is saved as you type. Click outside, press Esc or click the × to close it.
3. To remove a note, click **Clear**, or leave the box empty.

Notes belong to the page's address, so a note stays with the page when you close the tab. A card with a note has a highlighted note button, and hovering it shows the note. Search finds pages by their notes whatever state they are in (open, recently closed, archived, bookmarked or in your history): a result found by its note shows the note under its title, with the words you typed marked; one found some other way that has a note carries a **Note** tag. The **Notes** filter shows every open tab that has one.

### Snooze

Snoozing closes a tab now and has Windowful tabs reopen it later, in the background, in the window it came from.

1. Click the **clock** button on a card, or select several tabs and choose **More → Snooze…**.
2. Choose when: **In 1 hour**, **In 3 hours**, **This evening** (18:00, offered before 17:00), **Tomorrow morning** (9:00), **Tomorrow evening** (18:00, offered from 17:00 on, instead of this evening) or **Next week** (Monday 9:00). Or **Pick a time…**: a small card with a date and time box opens; choose any time still to come and press **Snooze** (Enter works too). A time that has already passed is refused with a note. Esc or **Cancel** closes it.
3. A message confirms the time and offers **Undo**.

Snoozed tabs appear in a **Snoozed** section below your open tabs, soonest first, each marked "back \<time\>" (Settings → **Show Snoozed** hides the section). Click one to open it now, or press its **×** (or Del) to cancel the snooze without reopening. If a snoozed tab comes due while Chrome is closed, it reopens the next time Chrome starts. A tab a snooze has reopened carries a **Back from snooze** tag until you look at it. Chrome's own pages (such as `chrome://` pages) cannot be snoozed.

### Archive

The archive is for tabs you want to keep but not have open. Archiving a tab saves it as a bookmark in a **"Tabs Archive"** folder under **Other bookmarks**, then closes it.

- **Archive a tab:** click the **box** button on its card, or select several tabs and choose **More → Archive**. A message offers **Undo**, which takes the tabs out of the archive and reopens them where they were.
- **See the archive:** choose **Archive** in the menu (☰). It opens as a dialog, like Settings, listing every archived tab as a compact row, newest first, with its preview when one is available (otherwise its icon) and when it was archived; **↑ / ↓**, **Home / End** move.
  - **Open** a page by clicking it, or select it with the arrow keys and press **Enter**. It opens in a new tab and is **taken out of the archive**. A **middle-click** or **Ctrl+Enter** opens it in the background instead: Windowful tabs stays open (Undo puts it back in the archive and closes that tab).
  - **Remove** a page without opening it with the trash button on its row, or **Del** (⌘⌫). Undo is offered.
  - Close the archive with **Esc** or the red ×.
- Archived pages also show up in [search](#search) with an Archived icon.
- Because the archive is a normal bookmarks folder, it **syncs with your Chrome account** like any bookmark and **is kept if you remove Windowful tabs**. You can also manage it in Chrome's bookmark manager.

### History

**History** in the menu (☰; or **Ctrl+H**, ⌘Y on a Mac, or the command palette's **Open the History view**) opens your Chrome browsing history as a dialog, like Settings, newest first, under a heading for each day; a press beside it closes it.

- It shows **50 pages** at a time; reaching the bottom of the list loads the next 50 by itself (so do **Show 50 more** there and **↓** past the last one). The count says "50 shown" while there are more.
- Each page shows its **preview** when Windowful tabs has one, and otherwise just the **page's icon**, with its site and a **last opened** tag saying how long ago ("5m ago", "3h ago", "1 year ago"); hold the pointer on the tag for half a second for the full date and time, the row for the number of visits. The **Cards** / **List** button switches between rows and cards (remembered).
- **Search** with the box at the top (where the focus starts): it finds pages by title, site, address or the note you left on the page (a closed tab keeps its note), forgiving typos, with the words marked. It looks through your newest 5000 visits and whatever Chrome's own history search finds further back, and says so when there are more. The box starts empty each time the history opens, and is emptied when it closes.
- **Time range:** All time, Today, Last 7 days or Last 30 days (remembered). **Clear browsing data…** opens Chrome's own page for it.
- **Open** a page by clicking it, or select it with the arrow keys and press **Enter**: its tab if one is open, otherwise a new tab beside the page you came from. A **middle-click** or **Ctrl+Enter** opens it behind Windowful tabs, which stays open.
- **Big preview:** the expand button, **Shift+click**, or **Space** (outside the search box); **← →** step through the history, **Enter** opens that page, **Esc** goes back. A page without a preview shows its address, last visit and number of visits.
- **Tick several** with their boxes, **Ctrl+click** or **Ctrl+Space**; **Shift+click** ticks a range, **Ctrl+A** everything shown. The bar then offers **Open**, **Copy links**, **Remove** and **Clear**.
- **Remove from history:** the trash button, or **Del** (⌘⌫), for the ticked pages or the selected one. This removes every visit to those pages from Chrome's history; **Undo** puts them back (as a visit now, since Chrome can't restore the old visits).
- **⋯** (or right-click, or Shift+F10): **Open**, **Open in a new window**, **Open in the background**, **Big preview**, **Copy link**, **Star**, **Note**, **Bookmark…**, **Snooze: open it later**, **Archive**, **Select**, **More from this site** (searches for its site), **Remove from history** and **Remove all from this site** (it asks first, saying how many pages).
- **Esc** empties the search box first, then unticks, then closes the view.

### Bookmarks

**Bookmarks** in the menu (☰; or **Ctrl+Shift+O**, ⌘⌥B on a Mac, or the command palette's **Open the Bookmarks view**) opens all your Chrome bookmarks as a tree, in a dialog like Settings; a press beside it closes it.

- **Folders** open and close with a click, or **→ / ←**; **\*** opens every folder beside the selected one. Chrome's own folders start open the first time; after that, the folders you left open and the selected row come back. The search box starts empty each time, and is emptied when the view closes.
- Each **bookmark** shows its **preview** when Windowful tabs has one (otherwise its icon), its site, and its **note**. Click it (or **Enter**) to open it: its tab if one is open, otherwise a new tab. A **middle-click** or **Ctrl+Enter** opens it behind Windowful tabs. **Shift+click**, **Space** or its expand button shows it big (with its address, folder and when it was added).
- **Search** with the box at the top: it finds bookmarks by name, site, address or note, and folders by name, forgiving typos, with the words marked and each bookmark's folder path. The folders around each match are shown with it, and the first match is selected.
- **Duplicates** (shown when there are some) lists only the addresses bookmarked more than once, each marked with how many times.
- **Notes on bookmarks** are the bookmark's own. They stay with the bookmark even if you change its address, they are separate from the notes on tabs (which belong to the page a tab shows), and they are kept on this computer. They also count in the main search and the command palette. A note on a bookmark deleted elsewhere (say in Chrome's bookmark manager) is dropped.
- **Add and edit:** **Add bookmark** (it starts as the page you opened Windowful tabs over, and says where that page is bookmarked already) and **New folder** in the bar, into the selected folder; **Edit** (F2) a bookmark's name, address, folder and note, or a folder's name and place. Each offers **Undo**.
- **Move:** drag rows onto a folder (its middle) or above / below another row; **Ctrl+↑ / Ctrl+↓** moves the selected one within its folder; **Move to…** in the bar moves the ticked ones. A folder's ⋯ sorts it **by name** (folders first) or **by date added**. Each offers **Undo**.
- **Tick several** (bookmarks and folders) with their boxes, **Ctrl+click** or **Ctrl+Space**; **Shift+click** ticks a range, **Ctrl+A** everything shown. The bar then offers **Open**, **Move to…**, **Copy links**, **Delete** and **Clear**.
- **Delete** (Del) a bookmark or a folder with everything in it; 10 bookmarks or more ask first. **Undo** puts it all back where it was, notes included.
- **Open all** of a folder behind Windowful tabs, **in a new window**, or **in a new tab group** named after the folder; more than 15 tabs at once asks first.
- **Stars and bookmarks:** stars are Windowful tabs' own and stay on this computer; bookmarks are Chrome's and sync. When some starred pages aren't bookmarked yet, **Bookmark N stars** puts them in a "Windowful tabs stars" folder (Undo takes it out).
- The **Tabs Archive** folder is marked as Windowful tabs' archive, and its ⋯ opens the Archive view.
- **⋯** (or right-click, or Shift+F10): a bookmark's **Open**, **Open in a new window**, **Open in the background**, **Big preview**, **Copy link**, **Star**, **Note**, **Snooze**, **Select**, **Edit…**, **Delete**; a folder's **Add a bookmark here**, **New folder inside**, **Open all** (here, in a new window, in a new tab group), **Sort by name**, **Sort by date added**, **Select**, **Rename…**, **Delete folder**.
- **Esc** empties the search box (or Duplicates) first, then unticks, then closes the view. On a narrow window each row keeps only its ⋯ (and a note's button).

### Recently closed

- Below your open tabs, a **Recently closed** section shows what you closed in the last few hours (up to 8 items, including up to 2 whole windows). Click one to reopen it. Tabs Chrome still remembers come back with their back/forward history.
- **Show more** under the section (a button, reachable with Tab) shows everything Windowful tabs knows you closed in the last 7 days, up to 24 items; **Show fewer** goes back.
- Settings → **Show Recently closed** hides the section (search still finds closed tabs).
- **Search reaches further back:** it finds anything closed in the **last 7 days**, using Chrome's own list plus Windowful tabs' local log of closed tabs.
- Each closed entry has a **trash** button at the end of its header (shown while the mouse is on the card): it takes the entry off the list, as **Remove from list** does (Undo puts it back).
- Each closed tab has its **note** button and **⋯** (or right-click it, or Shift+F10): **Reopen**, **Reopen in a new window**, **Reopen in the background** (Windowful tabs stays open and the tab joins your open tabs; it opens afresh, so the menu says "without its history" where Reopen would bring that back), **Copy link**, **Star**, **Note**, **Bookmark…**, **Snooze: reopen later**, **Archive** and **Remove from list** (also **Del**; Undo puts it back). A closed window offers Reopen window, Copy links, Bookmark… and Remove from list.

### Tab groups

- Chrome's tab groups show among your cards as one **tile** each, framed in the group's colour with its name on a chip of that colour (as Chrome labels a group), where the group's first tab would be (sorted by name: where the group's name goes). Its picture is the group's first tabs, as many as it has up to four (one fills the picture, two sit side by side, three are one big and two small, four are two by two), with **+N** for the rest; its header has the group's name (an unnamed group is called by its colour, "Blue group") and how many tabs it has.
- Small pills on the tile say what its tabs are doing: **Current tab** (the tab you're on is in it), how many play sound (or are muted), sleep, have a note or a star, **Collapsed** when it is collapsed in Chrome's tab strip, and its window when all windows are shown.
- A tile works like a card: **click** (or Enter, or its number) opens the group, **Space** or **Shift+click** shows all its tabs' pictures big (Enter there opens it), **Ctrl+click** (⌘-click), its tick box or Ctrl+Space tick all its tabs (some ticked shows a dash), **Del**, its **×** or a middle-click close the group (**Undo** brings the tabs back in a group of the same name and colour), right-click or **⋯** open its menu.
- **Inside a group** Windowful tabs shows only its tabs, framed in its colour, with the group's name as the heading: everything works there as usual (search lists the group's tabs first), and **New tab** (the header's or the palette's) opens the tab in the group.
- Windowful tabs **stays inside the group** every time you open it from one of its tabs. You leave with **‹ All tabs**, **Esc** (one level back, as elsewhere; Esc again closes Windowful tabs), **Backspace** in the empty search box, or the palette's **Leave the tab group**. Opening Windowful tabs from a tab outside the group (you went elsewhere) also leaves it.
- **Alt+Q / Alt+W** treat a group as one card, its tile: stepping onto it doesn't open it, **letting go of Alt on it does** (instead of switching tabs). Inside a group they step through its tabs, and letting go switches to one, as usual. **Before its first tab** (Alt+Q) or **after its last** (Alt+W) they step out of the group, to the card before or after its tile among all your tabs; that may be another group's tile, which again opens only if you let go of Alt there. Settings → Cards → **Alt+Q / Alt+W go round inside a tab group** makes them wrap at the group's ends instead.
- A tile's **⋯** menu: **Open group**, **Name and colour…**, **Copy links**, **Bookmark…**, **Move group to new window**, **Collapse / Expand in Chrome**, **Put to sleep**, **Mute / Unmute**, **Snooze…**, **Archive**, **Ungroup** (the tabs stay open) and **Close group**.
- A tab's menu has **Add to group…** (the window's groups, or **New group…**, which asks for a name and one of Chrome's colours) and, for a grouped tab, **Remove from group**; ticked tabs get **Add to group…** under **More**. The command palette offers the same for the current tab and its group.
- With **By order**, drag a tile to move the whole group; in any order, drop tabs (or a closed tab, a link) on a tile to put them in that group, or drag the tile onto a window to move the whole group there.
- Groups stay groups: **Merge windows** and **Move group to new window** move a group as a group, **Move to new window** takes the tabs' group along, and **Undo**, a snoozed tab waking up and a recently closed tab reopened put tabs back in their group. **Close duplicates** keeps the copy that's in a group.
- Filters and the Starred filter narrow tiles to the tabs they let through. Search finds groups by name (Enter opens one) and tags each grouped tab with its group.
- Settings → Cards → **Show tab groups as tiles** (on by default): turn it off to give every tab its own card again, each tagged with its group's name.

### Bookmarks

**Bookmark…** (in a tab's menu, a recently closed tab's, a group tile's, the actions bar's **More** for ticked tabs, and the command palette's **Bookmark this page**) saves pages as Chrome bookmarks in the folder you choose:

- A dialog shows the **name** (for one page) and every bookmarks folder as a tree. Type in **Find a folder…** to narrow it down; ↑ / ↓ choose a folder; **New folder** makes one inside the chosen folder. **Save** (or Enter) saves; Esc or **Cancel** closes it.
- It starts on the folder you saved into last. If the page is already bookmarked, it says where; saving into that same folder only renames the bookmark instead of adding it twice.
- A message confirms where it went and offers **Undo**.

### Undo

Closing tabs in Windowful tabs (the × button, Del, middle-click, the **Close** action or closing duplicates), merging windows and moving tabs to a new window each show a message with an **Undo** button. **Ctrl+Z** (⌘Z) works too. Because everything can be undone, none of these asks "are you sure?" first.

- **Closed tabs** come back in the same window and position, pinned if they were pinned. A tab Chrome still lists as just closed is restored through Chrome itself, **with its back/forward history**; the window then shows the tab it showed before. Others are opened afresh, in the background.
- **Merged or moved tabs** go back to their windows and places; a window that was closed by the merge is made again, behind Windowful tabs.
- You can undo several steps in a row, up to the last 20, while Windowful tabs stays open.
- The message stays while the pointer or the keyboard focus is on it, so its Undo can't disappear under you, and it sits above the actions bar instead of covering it.

### Selecting many tabs and the actions bar

1. Tick tabs with the **tick box** on each card, or **Ctrl+click** (⌘-click) the cards. **Shift+click a tick box** ticks everything from the last one you ticked. From the keyboard, **Ctrl+Space** (⌘Space) ticks the selected card and **Shift+arrows** tick a range from it. A plain click on a card still switches to that tab; the bar reminds you: "Ctrl+click cards to select more". While searching, the **Select all N matching tabs** link selects every match; otherwise **Select all N tabs** selects everything shown.
2. A bar floats at the bottom of the screen with the number selected and these actions:

| Action | What it does |
|---|---|
| **Close** | Closes the selected tabs at once. Undo brings them back, and they appear under Recently closed. |
| **Copy links** | Copies their addresses, one per line. |
| **More → Copy as Markdown** | Copies `- [Title](link)` lines, which paste as clickable titles in Notion, Obsidian, GitHub, Slack or Docs. |
| **More → Move to new window** | Moves them into a window of their own, opened behind Windowful tabs, which stays open so you can undo it. (In an overlay, with the tab Windowful tabs is drawn over among them, Windowful tabs goes along and closes.) |
| **More → Put to sleep** | Marks them to be unloaded. |
| **More → Snooze…** | Snoozes them all until the time you choose. |
| **More → Archive** | Archives them all. |
| **More → Pin / Unpin** | Pins them, or unpins them if they are all pinned already. |
| **More → Mute / Unmute** | Mutes them, or unmutes them if they are all muted already. |

**Clear** (or Esc) deselects everything. When sorted By order, dragging one selected card moves all the selected tabs.

### Duplicates

When the same page is open in more than one tab, the **Open tabs** row shows **N duplicates**, next to Sort. Windowful tabs compares addresses and ignores the `#…` part and a trailing slash.

1. Click it. Windowful tabs shows only the duplicated pages, grouped by page. Each card is marked **Stays** or **Closes**. The copy that stays is the pinned one if any, otherwise the one you used most recently.
2. Click **Close N copies**. They close at once; Undo is offered.
3. **Back**, or Esc, leaves the view without closing anything.

### Updated in the background

A tab whose **title or icon changes while you aren't looking at it** gets an orange **Updated** tag: a build or pipeline finished (Azure DevOps and GitHub change the icon), a comment arrived, a count in the title went up ("(3) Inbox"), a page finished a long job. The tag goes once you look at the tab. The **Updated** filter (⚡) shows only those tabs, and the search finds them by "updated".

- Changes in a page's first seconds after it loaded don't count: that is the page settling, not news.
- Settings → Cards → **Mark tabs that change in the background** turns it off.

### Related tabs

**Alt+L** (⌥L), the card's menu (**Related tabs**) or the command palette shows a tab together with the tabs that belong with it, as a view of its own; each card says why:

| Tag | Why |
|---|---|
| **Opened it** | the tab it was opened from (a link you followed) |
| **Opened from it** | a tab it opened |
| **Opened from the same tab** | its siblings: a board's work items, a pipeline's runs |
| **Same page** | another tab of the same pull request, work item or issue (its files, its overview) |
| **Named on it** | a tab whose pull request, work item or issue this page names ("Fixes AB#4567", "SHOP-12", "#42") |
| **Names it** | a tab whose text names this one's pull request, work item or issue |

The last two read [the text the pages show](#searching-inside-pages), so they need Search inside pages on. **Put them in a group** makes them one tab group (Undo takes them out again); **Back**, or Esc, leaves the view. **Alt+B** (⌥B) selects the card of the tab the selected one was opened from, at any time.

### A site's tabs

A tab's menu (⋯, right-click, Shift+F10) and the command palette offer, when its site or project has other tabs:

- **Group the N tabs of …**: they go into one tab group named after the site or project ("acme/api", "Shop"), in the tab's window (into the tab's own group when it is in one). Undo takes them out again.
- **Close the N tabs of …**: they all close; Undo brings them back.

The site or project is the one [Sort by site](#sort-and-filters) uses: an Azure DevOps project, a GitHub repository, a Jira project, else the host.

### Tidying up tabs you don't use

- The command palette's **Close the tabs not used for a week** and **Archive the tabs not used for a week** act on every tab you haven't looked at for seven days (not the one you are on, pinned ones or tabs playing sound), with **Undo**.
- **Automatically** (Settings → Behaviour, both off unless you choose): **Put tabs to sleep when not used for** 1 hour, 4 hours, 1, 3 or 7 days, and **Move tabs into the archive when not used for** 7, 14 or 30 days. Every quarter of an hour Windowful tabs looks for such tabs. Time away (the computer asleep, the browser closed) doesn't count as time a tab went unused, so coming back after a week archives nothing for that week. It never touches the tab you are on, pinned tabs or tabs playing sound, and the archive never takes tabs in a tab group, starred ones or ones with a note (those go to sleep instead, when that is on). Archived tabs stay in the [archive](#archive) and in the search, with their previews; the next time you open Windowful tabs, a message says how many went there, with a button to see them.

### A page open twice

Settings → Behaviour → **Switch to the open tab instead of opening a page twice** (off unless you choose): when a link from mail, chat or another app opens a page that is open already in a tab, that tab is shown instead and the new one closes, with a short note on the page ("Already open: here it is"). It compares whole addresses, the `#…` part too (a mail's link in Gmail or a section of a page is another page); only a trailing slash may differ. Only a tab opened in front counts (Ctrl+click or a middle-click opens behind, and leaves you where you are), **Duplicate** still makes a copy, two links opened together don't close each other, nothing is closed while Windowful tabs is open (its Undo reopens tabs on purpose), nor while the browser is starting and restoring its tabs.

### Sleep

Sleeping a tab unloads it from memory. It keeps its place and reloads when you open it.

- Choose **Put to sleep** in a card's menu (⋯, right-click or Shift+F10), or select tabs and choose **More → Put to sleep**. The card is marked "Goes to sleep when you close Windowful tabs". The tab is unloaded once you close Windowful tabs, so the switcher stays smooth. Choose **Don't put to sleep** to change your mind.
- Chrome won't unload the tab you are looking at.
- Tabs that Chrome itself unloaded (Memory Saver) are marked **Asleep**. The **Asleep** filter shows both kinds.

### New tab

The **New tab** button in the header opens a new tab in the current window.

### Backup & Restore

**Backup & Restore** in the menu (☰) opens a dialog, like Settings, for keeping everything Windowful tabs knows in a file of your own, and bringing it back (on this computer or another).

- **Download backup** downloads **`windowful-tabs-backup-<date>.zip`** (as Chrome downloads anything: to your Downloads folder, or where you choose). It holds one folder, **`backup`**, with a JSON file for each kind of data: `notes.json` (the notes on tabs), `bookmark-notes.json` (the notes on bookmarks, each with its bookmark's address and folder), `stars.json`, `bookmarks.json` (all your bookmarks and folders), `archive.json`, `snoozed.json`, `workspaces.json`, `settings.json` (all of them, the newer ones too) and `info.json` (the Windowful tabs version and the date). Previews, what the search learned and the text of pages are not included.
- **Choose backup folder…** restores from the `backup` folder (unzip the backup first); **Choose .zip file…** restores from the zip itself.
- **A restore only adds.** Nothing you have is ever deleted, and nothing is made twice:
  - a bookmark that is here already is skipped: one of exactly that address (`…#inbox` and `…#sent` are two pages) in the same folder, or else in any folder (you moved it). Each bookmark you have stands for one in the backup, so a page you kept in two folders comes back in both;
  - a folder goes into the one of the same name in the same place, so there is no second "Work", and a folder is only made when something goes into it (one you moved doesn't come back empty);
  - a bookmark Chrome refuses (an address it calls invalid) is left out, and the rest is still restored; bookmarks managed by your organization are never copied;
  - a star, an archived tab or a snoozed tab that is there already is skipped (as is a snooze whose time has passed);
  - a workspace is added when none here has the same name, keeping its shortcut when no workspace here has that digit;
  - a **note** in the backup goes over the note on the same page, and a **bookmark note** over the note on the same bookmark (the bookmark of that address in that folder, when it is bookmarked more than once); notes keep the time they were written;
  - when the stars, notes or snoozed tabs are at their limit, what doesn't fit is left out: the ones you have stay.
- **Settings** are restored only when you tick **Also restore Settings** (they then replace your current ones; a value that isn't valid leaves that setting as it is).
- A folder holding several backups gives the newest one, never a mix of them. A file that isn't a backup (or a damaged zip) says so, and changes nothing.
- Two restores never run at once (from two windows, say): the second waits for the first, so it makes nothing twice.
- Afterwards the dialog says, for each kind, how many were added, updated and skipped. Restoring the same backup again changes nothing.
- The backup never leaves your computer by itself: it is a file you keep, like any download.

### Settings

Choose **Settings** in the menu (☰, at the top left). Settings opens as a dialog over the dimmed switcher, with its title and a **×** at the top, the categories down the left and the chosen category's settings on the right (they scroll inside on a short window). In a window narrower than about 640 px the categories become a row of tabs above the settings. **↑** / **↓** (and **←** / **→** when they are a row), **Home** and **End** move between the categories; **Tab** goes on into the settings. Windowful tabs opens Settings on the category you last used. **Esc**, the **×** or a click outside the dialog closes it, and the keyboard focus goes back to the gear. Every change is saved at once; a new language redraws Settings in it straight away.

| Category | Setting | Options |
|---|---|---|
| Appearance | **Language** | Auto (Chrome's language), English, Ελληνικά, Deutsch, Italiano, Français, Español, Русский, العربية, עברית, Română. |
| | **Theme** | Match system (default), Dark, Light, **Midnight** (true black, for OLED screens), **Ocean** (deep blue), **Forest** (deep green), **Paper** (a warm light one) and **High contrast** (black and white, every edge light and solid, the focus a full ring of the accent). In the light ones the selected card's edge, focus rings and other outlines use a darkened accent so they stay visible. The command palette switches to any of them ("Theme: Ocean"). |
| | **Accent colour** | A set of colour swatches, or **Pick any colour**. |
| | **Card size** | Default, Small, List (one line per tab, no screenshot). |
| | **Title lines** | Two lines (default) or one line, on the default-size cards. |
| | **Animations** | On (default). Off: nothing moves or fades, everything shows at once (as Lite mode, but with the previews). |
| | **Show the media player** | On (default): the player in the header while something plays. |
| Cards | **Pinned tabs first** | On (default): pinned tabs lead every sort order. |
| | **Show "days ago" tags** | On (default): the "3 days ago" tags on cards. |
| | **Show Recently closed** | On (default): the Recently closed section below the open tabs. |
| | **Show Snoozed** | On (default): the Snoozed section. |
| | **Show tabs from all windows** | Off: only the window you open Windowful tabs in. On: every window, with the window list on the left. |
| | **Show what Azure DevOps, GitHub, GitLab, Jira and Wrike pages are** | On (default): the "PR 42", "#4567", "Build 901" tags. |
| | **Mark tabs that change in the background** | On (default): the "Updated" tag and filter. |
| | **Show the numbers 1–9 on the first cards** | On (default). Off: Alt+1–9 still switch to them. |
| | **Show the window list (with tabs from all windows)** | On (default): the list of windows on the left. |
| Search | **Search inside pages** | On (default): find open tabs by the text they show (see [Searching inside pages](#searching-inside-pages)). |
| | **Include history** | On (default): search your browsing history. |
| | **Include bookmarks** | On (default): search your bookmarks. |
| | **Include the archive** | On (default): archived pages in the search's list. |
| | **Include recently closed tabs** | On (default): tabs and windows closed in the last 7 days in the search's list. |
| | **Results in the list** | 8, 14 (default) or 24 rows at once (a filter shows up to 60). |
| | **Learn from the results you choose** | On (default): what you chose comes first the next time. **Forget what the search has learned** empties it. |
| Behaviour | **Always open in its own window** | Off (default): over the page you are on when Chrome allows it. On: always in its own popup window. |
| | **Put tabs to sleep when not used for** | Never (default), 1 hour, 4 hours, 1, 3 or 7 days (see [Tidying up](#tidying-up-tabs-you-dont-use)). |
| | **Move tabs into the archive when not used for** | Never (default), 7, 14 or 30 days. |
| | **Switch to the open tab instead of opening a page twice** | Off (default) (see [A page open twice](#a-page-open-twice)). |
| | **Open Windowful tabs when Chrome starts** | Shows all your tabs, where you left off, a few seconds after Chrome opens. |
| | **Replay the tour** | Shows the first-run tour again. |
| Workspaces | *each workspace* | Its name, colour, shortcut (Alt+Shift+1–9), addresses, tab groups, pinned tabs and pages to open (see [Workspaces](#workspaces)). **New workspace** makes one. |
| Shortcuts | **Shortcuts on web pages** | On (default): Alt+Shift+C, S, Z, F, P, M, D and 0–9 on web pages (see [Shortcuts on web pages](#shortcuts-on-web-pages)). |
| | **Chrome shortcuts** | Previous card (Alt+Q), Next card (Alt+W), Open and stay (Alt+E) and Command palette (Alt+R), each with the key Chrome has for it now, or **Not set** (then the key works only on web pages). Chrome lets you change them only on its own page: **Change**, or **Change in Chrome**, opens `chrome://extensions/shortcuts`. The list reads the keys again when you come back to Windowful tabs' window. |
| | **Inside Windowful tabs** | The keys that work inside Windowful tabs, the same list as the ⓘ card. |

Settings, the sort order and your stars, notes and snoozed tabs are remembered between sessions.

### Messages and errors

Short messages appear at the bottom ("Copied 5 links", "Closed 2 tabs · Undo"); while the actions bar shows, they sit just above it. When Chrome refuses something, the message says what failed ("Couldn't close that tab", "Couldn't move the tabs", "Couldn't pin or unpin the tab", …) instead of a generic error.

### Feedback prompt

After you have used Windowful tabs for a while, it may ask once "How is Windowful tabs working for you?". Your answer stays on your computer. The buttons only open a page (a Chrome Web Store review, or a short survey) in a new tab, where you decide what to send. **Don't ask again** stops it.

---

## Privacy and permissions

- **Nothing about your tabs leaves your computer.** Windowful tabs' pages run under a content security policy that lets them contact three addresses only, and only the command palette's money and weather answers do, when you type such a question: `open.er-api.com` for today's exchange rates (nothing is sent but the request), and Open-Meteo's `geocoding-api.open-meteo.com` and `api.open-meteo.com` for the weather (the place you typed, and then that place's coordinates). No cookies go with them. Even the pages' font (Roboto) comes with the extension. The only web pages Windowful tabs ever opens are the ones you click, such as the review link.
- **What is stored, and for how long** (all in Chrome's local extension storage, on this device):
  - **Page previews** are kept by page address. A preview no open tab uses is deleted **7 days** after it was last captured or used. Storage is capped at 300 previews (plus up to 80 sharp copies for the big preview).
  - **Closed-tabs log:** address, title and icon of tabs you closed (and the name and colour of the tab group each was in), kept **7 days** (up to 200 entries), for search.
  - **Stars, notes and snoozed tabs** (address, title, time, and a snoozed tab's group name and colour) until you remove them. **Notes on bookmarks** are kept by bookmark, on this computer only, until you remove them or the bookmark.
  - **Workspaces**: their names, colours, shortcuts, addresses, tab group names and pages to open, and which one is in use.
  - **Settings and sort order**, the first-run, nudge and feedback-prompt counters, the ids of the last few command-palette actions you ran, and what the History and Bookmarks views bring back (the history's look and time range, the open folders and the selected row; not their searches).
  - **Quick answers** in the command palette are worked out on your computer, except money and the weather (above). The last exchange rates read are kept on this device; the weather is kept in memory for ten minutes.

  - **Tab usage order**, and the tab group Windowful tabs is showing, kept only in memory and cleared when Chrome closes.
  - **Recently closed entries you removed from the list** (their address and when), for a month.
  - **What each tab is playing** (title, artist, playing or paused, which buttons the site offers) for the media player, kept only in memory and forgotten when the tab closes or loads another page.
  - **The text each open tab shows** (its first 15,000 characters), for searching inside pages: kept only in memory, never on disk, forgotten when the tab or the browser closes, or when Settings turns it off.
  - **What the search learned**: which result you chose for which words (a few hundred at most, each counting less over the weeks), until you forget it in Settings.
  - **Which tabs changed in the background**, kept only in memory until you look at them.
- **Archived tabs** are ordinary Chrome bookmarks, so they sync with your Chrome account if you have bookmark sync turned on.

| Permission | Why Windowful tabs needs it |
|---|---|
| `tabs` | List your tabs and their titles and addresses, and switch, close, move, pin, mute, reload, duplicate and unload them. |
| Host access to all sites (`<all_urls>`) | Take a screenshot of the visible tab for its preview, show the switcher as an overlay on the page, catch Alt+Q on web pages when Chrome's shortcut is unavailable, see what a page is playing for the media player, and read the text a page shows for searching inside pages (kept in memory only). |
| `scripting` | Put the overlay, the Alt+Q listener, the "Windowful tabs is ready" card and the "Looking for a tab?" note into pages, and press play, pause, previous or next in a page from the media player. |
| `storage` | Save previews, stars, notes, snoozed tabs, settings and the closed-tabs log on this device. |
| `unlimitedStorage` | Lift Chrome's 10 MB storage limit so the sharp copies used by the big preview fit. Previews are still capped and expire. |
| `favicon` | Show each site's icon on its card and in search results. |
| `sessions` | List recently closed tabs and windows, and restore them with their history. |
| `alarms` | Wake up at the right time to reopen snoozed tabs. |
| `bookmarks` | Keep the "Tabs Archive" folder, search your bookmarks, and show, add, edit and delete them in the Bookmarks view when you ask. |
| `history` | Search your browsing history from the search box, show it in the History view, and remove a page from it when you ask. |
| `tabGroups` | Show your tab groups (their names and colours) as tiles, and keep a tab in its group when Undo reopens it. |

---

## Development

The extension itself has no build step and no runtime dependencies. Load the folder unpacked (see [Installation](#installation)); after editing, click the reload button on Windowful tabs' card at `chrome://extensions`. Reload the extension after a change to `manifest.json` permissions; Chrome only grants new permissions then.

**Firefox** runs the same code from `dist/firefox/` (`npm run firefox`, `scripts/firefox.js`), whose only difference is its manifest: the background as a script (Firefox has no extension service workers), Firefox's own settings (`browser_specific_settings`), and nothing only Chrome knows. In the code:

- `utils/browser.js` says which browser it is and holds what differs (the extension's origin, the bookmark folders' ids, closing times in seconds or milliseconds).
- Firefox gives the switcher framed in a page only a content script's APIs (no tabs, windows, history, bookmarks, no `storage.session`) and lets no background broadcast reach it: `utils/api-bridge.js` puts the missing calls in place, made by the background through a port (`callBridged` in `background.js`, only those on its list). A call the switcher starts making must be added to `BRIDGED_CALLS`.
- Firefox can't tell a frame whether it is visible (IntersectionObserver v2): the page's overlay host checks it and tells the switcher (`FRAME_MESSAGE.VISIBLE`, with the launch token).
- Site icons come from `utils/favicons.js` (Chrome's are its `/_favicon/` page).
- `{browser}` in a message is the browser's name, filled in by `translate()` itself.

### Layout

- The root holds `manifest.json`, the service worker (`background.js`), the content scripts (`hotkey.js`, `media-hook.js`, `media-relay.js`) and each page's script (`switcher.js`, `sweep.js`).
- `markup/`: the HTML pages (`switcher.html`, `sweep.html`).
- `styles/`: their stylesheets, in the manner of today's Material UI (neutral surfaces with thin borders and soft shadows, the accent for what is primary or selected, a translucent accent halo for the keyboard focus; menus and small cards drop down from what opened them, `switcher.js` dropFrom), and `styles/fonts/` with Roboto (bundled, SIL Open Font License: extension pages load nothing from the web).
- `utils/`: the shared modules (storage, translations, capture, media…), imported by the scripts above.
- `dictionaries/`: every string, one file per language; `_locales/` is generated from it.
- `icons/` (the PNGs Chrome shows, drawn from `icon.svg` by `npm run icons`: `scripts/icons.js`), `scripts/` (dev tooling), `tests/`.

### Tests

The tests use [Vitest](https://vitest.dev) with jsdom.

```sh
npm install                              # once
npm test                                 # run everything
npx vitest run tests/switcher/archive    # run part of it
npm run test:watch                       # re-run on change
npm run test:e2e                         # in real Chrome (Chrome for Testing)
npm run test:firefox                     # in real Firefox (the one installed; FIREFOX_PATH to choose another)
```

- `tests/` mirrors the source: `tests/utils/<module>.test.js`, `tests/background*.test.js`, `tests/switcher/<area>.test.js`, `tests/scripts/<script>.test.js`, `tests/hotkey.test.js`, `tests/media-hook.test.js`, `tests/media-relay.test.js`, `tests/sweep-page.test.js`. Shared test code lives in `tests/helpers/` (and `tests/e2e/helpers/` for the real-browser tests).
- `tests/setup/chrome.js` is an in-memory fake of the `chrome.*` APIs, reset before every test. `tests/setup/dom.js` adds what jsdom lacks. `tests/helpers/switcher.js` (`bootSwitcher`) boots the real switcher page.
- `switcher.js` and `background.js` end with an `export { … }` list so tests can reach their functions. Add new top-level functions to it.
- **Tests find elements only by `data-testid`**, never by role, id, class or tag. Every element the extension creates carries one: in HTML as an attribute, in `switcher.js` through `makeElement(tag, className, text, testid)` (and `button(testid, label, className, action)` in dialogs), elsewhere via `element.dataset.testid`. Repeated elements share one test id per kind (`card-tab`, `card-closed`, `dropdown-row-mark`).
- Names are written out in full words, in the code, the CSS classes, the test ids and the dictionary keys: `button`, not `btn`; `message`, not `msg`; `event`, not `e`. The few short ones left are stored data (a note's `{ u, n, t }`, the storage keys) and browser API names, which can't change without a migration.
- The folder is `tests/`, not `__tests__`: Chrome refuses to load an unpacked extension that has a root entry starting with `_` (other than `_locales`).

### Translations

All the text lives in `dictionaries/` — one JSON file per language (`en`, `el`, `de`, `it`, `fr`, `es`, `ru`, `ar`, `he`, `ro`), a flat list of `"key": "message"` pairs. To change a string, edit it there, in every language.

Messages use [ICU MessageFormat](https://unicode-org.github.io/icu/userguide/format_parse/messages/) and are read in the code with `translate(key, params)` from `utils/translations.js`:

```json
"activeTab": "Active tab: {title}",
"tabs": "{count, plural, one {# tab} other {# tabs}}"
```

```js
translate('activeTab', { title: 'Inbox' }); // "Active tab: Inbox"
translate('tabs', { count: 5 });            // "5 tabs" — in Russian "5 вкладок" (one / few / many / other)
```

A counted phrase is one plural message that picks its form from the count (`#` is the count), using each language's own plural rules. Windowful tabs implements the ICU syntax it needs itself (placeholders, `plural`, `selectordinal`, `select`, `number`), so there is no library to bundle.

Arabic and Hebrew are written right to left: `localizePage()` sets `dir="rtl"` on the page, and the styles use start / end rather than left / right (`margin-inline-start`, `inset-inline-end`, `text-align: start`), so the layout turns round by itself. The **←** / **→** keys keep pointing where they go on screen: right to left, **←** is the next card.

`_locales/` is generated from the dictionaries and only holds what Chrome itself shows (the extension's name, description, shortcut names and toolbar title). After changing one of those, run:

```sh
npm run i18n
```

The tests fail if `_locales/` and the dictionaries disagree, if a language is missing a key, or if the code uses a key no dictionary has.

### Release workflow

See `CLAUDE.md` for the full rules. In short, every finished change is committed and pushed, and each commit:

1. Adds or updates tests, and the affected tests pass.
2. Bumps `"version"` in `manifest.json`: **major** for breaking changes (removed or renamed shortcuts, storage changes without migration, dropped permissions), **minor** for new features, **patch** for fixes, performance, styling, copy and refactors.
3. Adds an entry to [CHANGELOG.md](CHANGELOG.md), following [Keep a Changelog](https://keepachangelog.com).
4. Uses the message format `<type>: <summary>`, then a blank line and `v<version> (<major|minor|patch>)`, where type is `feat`, `fix`, `perf`, `style`, `refactor`, `chore` or `i18n`. Then it is pushed to `origin master`.

## License

Windowful tabs is open source under the [MIT License](LICENSE): you may use, copy, change and share it, as long as the copyright and license notice stay with it. Copyright (c) 2026 MaxiiKK.

The bundled Roboto font (`styles/fonts/`) keeps its own license, the [SIL Open Font License 1.1](styles/fonts/OFL.txt).
