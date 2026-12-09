# Windowful tabs

**Alt+Tab for your browser tabs, in Chrome and Firefox.** Windowful tabs shows every open tab as a card with a live preview of the page, so you can see where you are going before you get there. Hold Alt and tap Q to flick between tabs, or open it and type to find any tab, a tab you closed earlier, a bookmark or a page from your history. Workspaces keep each project's tabs together, also after you close them. It also stars, notes, renames, snoozes, archives, sleeps, mutes, moves, sorts and tidies tabs, one at a time or many at once, and the browser's own right-click menus have its most used actions too.

Your tabs stay on your computer. Previews, notes, stars and settings are stored locally by the browser, and nothing about your tabs is sent anywhere. Windowful tabs fetches from the internet only when you ask: today's exchange rates and the weather from the command palette (and the rates when you select an amount of money on a page), the media you download with the media downloader, read from the site it is on, and the pages you asked it to watch for changes ([Privacy](#privacy-and-permissions), and the full [privacy policy](store/privacy-policy.md)).

Current version: **6.57.3** (from `manifest.json`). Available in English, Greek, German, Italian, French, Spanish, Russian, Arabic, Hebrew and Romanian; in Arabic and Hebrew the whole layout runs right to left.

Made by **[MaxiiKK](https://github.com/maxiikk)**. Formerly called Tabazing: your settings, stars, notes and backups carry over unchanged.

---

## Contents

1. [Installation](#installation)
2. [Opening Windowful tabs](#opening-windowful-tabs)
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
4. Pin the Windowful tabs icon to the toolbar if you like. The icon shows how many tabs you have open, in the colour of the [workspace](#workspaces) in use (its usual colours on all tabs), and its tooltip names that workspace ("Windowful tabs · 🛒 Shop (Alt+Q)").

Right after installing, a small card on the page you are on says "Windowful tabs is ready – Press Alt+Q and keep holding Alt to see your tabs; let go to switch".

**Changing the shortcuts:** go to `chrome://extensions/shortcuts`, or open Windowful tabs → **Settings** → **Shortcuts**, which shows the key each command has now and a **Change** button that takes you there. If another app or extension already uses Alt+Q, Chrome leaves it unassigned. Windowful tabs then shows a warning with a button that takes you to that page. On ordinary web pages Alt+Q still works, because the page itself listens for it.

**Incognito windows.** To use Windowful tabs there too, turn on **Allow in Incognito** on its page in `chrome://extensions` (or Windowful tabs ▸ **Settings** ▸ **Behaviour** ▸ **Private windows** ▸ **Change it in Chrome’s extensions**, which also says whether it is on). In Firefox: **Add-ons and themes** ▸ Windowful tabs ▸ **Run in Private Windows** ▸ **Allow**. Private windows and the others are kept apart, as the browser keeps them: opened in a private window, Windowful tabs lists only the private windows and their tabs, and opened in any other, none of them. Nothing of a private window is kept: no previews, closed tabs, time on sites, searches or what was typed in the palette. The right-click menus there offer only what keeps nothing (the switcher, Settings, the media downloader, page tools, QR codes, copying, snippets, the network inspector); stars, workspaces, highlights, snoozing, archiving and watching say they are not for private windows. Chrome shows no extension page in a private window, so the download manager and the network inspector open in a window of their own; Firefox keeps a private window's downloads with its private downloads.

### Firefox

1. Build the Firefox copy: `npm install` once, then `npm run firefox`. It writes `dist/firefox/` (the extension, with Firefox's own manifest) and `dist/windowful-tabs-firefox-<version>.zip` (the file for [addons.mozilla.org](https://addons.mozilla.org)).
2. To try it: open `about:debugging` → **This Firefox** → **Load Temporary Add-on…** and choose `dist/firefox/manifest.json` (Firefox forgets a temporary add-on when it closes; an installed one comes from the signed zip).
3. Change the shortcuts at `about:addons` → ⚙ → **Manage Extension Shortcuts**, or from Windowful tabs → **Settings** → **Shortcuts** → **Change**, which opens that dialog.

Everything works as in Chrome, over the page and in its own window, with these differences, all Firefox's rules:

- **The command palette** offers only what Firefox lets an extension open: its keyboard shortcuts dialog. Firefox refuses extensions every `about:` page (settings, add-ons, downloads, passwords, clearing data), so those actions aren't offered; **History** and **Bookmarks** open Windowful tabs' own History and Bookmarks views, and the History view has no **Clear browsing data** button.
- **Site icons:** Firefox gives extensions no icon service, so Windowful tabs keeps each site's icon itself, from your tabs (the 1000 most recently seen sites, as small pictures, with your other data). A page from a site you haven't had open since shows a plain globe.
- **Previews** are taken by Firefox as in Chrome: the tab on screen only.
- **Right-click menus:** Firefox also has Windowful tabs' page items on a tab of its tab strip ([Right-click menus](#right-click-menus)).
- In Firefox the texts say "Firefox", "private window" and "Firefox Add-ons" where Chrome's say "Chrome", "Incognito window" and "Chrome Web Store".

---

## Opening Windowful tabs

| Shortcut | Mac | What it does |
|---|---|---|
| **Alt+Q** | Option+Q | **Hold Alt and press Q** to see your tabs, with the **previous card in the list** selected (the card before the current tab, in the order the cards are shown). From the first card it wraps around to the last. Keep holding Alt and press Q again to go further back. **Let go of Alt to switch** to the selected tab, just like Alt+Tab. |
| **Alt+W** | Option+W | The same, but selects the **next card in the list** (wrapping around from the last card to the first). Sorted by recently used, the first Alt+W goes to the tab you used just before, like Alt+Tab, even when that is a pinned tab shown first; every step after that follows the cards as shown, pinned tabs included. |
| **Alt+E** | Option+E | Opens Windowful tabs with the current tab selected and **keeps it open**, so you can search, use the arrow keys or the mouse. |
| **Alt+R** | ⌥R | Opens Windowful tabs straight into the [command palette](#command-palette): commands, sums, conversions and search in one box. |
| Toolbar icon | Toolbar icon | Opens Windowful tabs and keeps it open. The first three times, a note reminds you that Alt+Q does this from anywhere. **Right-click** it for its own menu: workspaces, saving the window as a workspace, closing duplicate tabs, Settings and What's new ([Right-click menus](#right-click-menus)). |
| **Alt+Shift+J** | ⌥⇧J | On a web page: opens Windowful tabs with a [jump letter](#jump-letters) on every card. |

While you hold Alt after Alt+Q or Alt+W:

- Press **Q** for the previous card in the list and **W** for the next (both wrap around). Add **Shift** to go the other way.
- **Turn the mouse wheel** to move through the cards. Scrolling a touchpad works too.
- **Tab** and **Shift+Tab** step to the next and previous card too.
- Press **1–9** (Alt is already down, so this is Alt+1–9) to jump straight to that numbered card.
- **Let go of Alt** to switch. If you start typing, move the mouse or let go of Alt without switching, Windowful tabs stays open as if you had pressed Alt+E. Pressing Alt+Q or Alt+W in an open Windowful tabs makes it behave like Alt+Tab again.

**Where it appears.** On normal web pages Windowful tabs opens as an overlay on top of the page. Chrome does not let extensions draw on some pages, such as `chrome://` pages, the New Tab page and the Chrome Web Store. On those, and on pages that block the overlay, it opens in its own small popup window instead. Both versions work the same way. Turn on **Always open in its own window** in Settings to use the popup window everywhere.

**Closing it.** Press **Esc** or switch to another window. Windowful tabs also closes after you pick a tab. Clicking empty space (the backdrop, the header, between cards) does not close it, so a missed click never loses your place.

**The menu.** The **☰** button at the top left opens a drawer from the left with **History**, **Bookmarks**, **Archive**, **Backup & Restore**, **Settings** and **What's new** (each with its icon and name; History and Bookmarks show their shortcuts). A press on one closes the drawer and opens that dialog; **Esc**, its **×** or a press beside it closes it. **↑ / ↓** move between its buttons. The header itself keeps only ☰, **New tab**, the search box (and the media player), ⓘ and GitHub.

**The source.** The GitHub button at the top right, after ⓘ, opens Windowful tabs' repository in a new tab.

**All the shortcuts.** The **ⓘ** button at the top right opens a card that lists every keyboard and mouse shortcut, grouped into opening and switching, moving around, acting on cards, search, the command palette, the History and Bookmarks views, workspaces, the shortcuts on web pages, and what Esc does. It takes the keyboard focus; **Tab** stays inside it, and **Esc**, its **×**, a click outside or ⓘ again closes it. Settings → **Shortcuts** lists the same keys, next to the Chrome shortcuts that open Windowful tabs.

**A narrow window.** The header wraps cleanly down to about 800 px wide: below 1100 px the media player moves to its own row under the search box, and below 900 px New tab shows only its icon. The cards always start right below the header.

**Open when Chrome starts.** Turn this on in Settings and Windowful tabs shows all your tabs a few seconds after Chrome starts, once your tabs have been restored.

**"Looking for a tab?"** If you often click through tabs one by one (Ctrl+Tab, Ctrl+PgDn), a small note may suggest Alt+Q instead. It appears at most once a day and three times in total. It stops once you are using Windowful tabs, and **Don't show again** turns it off for good.

**Getting started: the tour.** The first time you open Windowful tabs after installing it, a short guided tour shows you around the switcher. The rest of the switcher dims and a spotlight frames one thing at a time, with a card beside it saying what it does: switching like Alt+Tab (with the shortcuts as set at `chrome://extensions/shortcuts`), searching, the cards (their buttons as Settings → Cards → **Buttons on cards** has them, F2, Del, Space), the views in the menu (☰), the command palette, the page tools (🔧, with a few of their Ctrl+Alt shortcuts), what works on any page (the selection toolbar, sticky notes and Draw), the media downloader and Settings. The last step has quick switches for three settings: show tabs from every window, Lite mode and Windowful tabs in the browser's right-click menus. A step whose button isn't on screen (turned off in Settings, say) is left out. **Next**, **Back** and **Skip**, **→** / **←** (mirrored in right-to-left languages) and **Enter** move through it; **Esc** ends it. The spotlight glides from one thing to the next (at once with reduced motion), and the card stays on screen beside it in a small window too. It shows once, never after an update (that shows What's new instead), and **Take the tour** in Settings or in the command palette shows it again.

**What's new.** After an update, the next time you open Windowful tabs (once Alt is let go: never in the middle of a quick Alt+Q) a dialog shows what changed in the versions since you last looked, newest first: each version with its date and its changes under New, Changed, Fixed and so on, up to six versions at a time. **Got it** or Esc closes it; **All changes** opens every version's changes ([CHANGELOG.md](CHANGELOG.md)) on GitHub. It shows once per update, never on a fresh install (the tour comes first), and never over something you opened right away (the menu, a view, a card's menu, the big preview, a rename): then it waits for a later open. Until you have read them (you only ever flick Alt+Q, say), a small dot on ☰ and on its **What's new** says new notes are waiting. **What's new** in the menu (☰), in the toolbar button's right-click menu, or in the command palette (which also says the version you have) shows the latest versions' notes again. The headings, dates and buttons are in your language; the notes themselves are in English.

---

## Feature guide

### Cards and previews

Each open tab is a card that shows the page title (or the [name you gave the tab](#rename-a-tab)), its favicon and a screenshot of the page.

- Chrome only lets extensions screenshot the tab that is currently on screen. Windowful tabs takes a picture every time you look at a tab, so previews fill in as you use your tabs. A tab you have not looked at since Chrome started shows its icon and "No preview yet".
- Right after Windowful tabs opens, the previews of the cards that fit on the screen are read first; the others follow a moment later. Until a card's preview arrives it shows just its icon on a plain tile.
- **Lite mode** (Settings → Cards → **Lite mode**): every card shows its page's icon instead of a screenshot, no screenshots are taken at all, and nothing animates. Lighter on slow computers and with hundreds of tabs.
- **How the cards look** is yours to choose in Settings → Cards ([all the settings](#settings)): a **Card style** at the top, **Rich** (screenshots, every button on hover, the tags), **Simple** (the site's icon and only ×) or **Plain** (the title row alone: no picture, no buttons, no tags), then their size (Small, Default, **Large**, List), the picture (a screenshot, the site's **icon**, or **none**: plain rows) and its height, compact spacing, the text size, the site's name, the icons, the tags, a note's first line, when each tab was last used, a grouped tab's coloured edge, whether sleeping tabs are dimmed, the numbers, and the buttons (on hover, always, only ×, or none). They are for these cards: the History, Bookmarks and Archive views keep their own look. Whatever the buttons, everything a card can do is in [its menu](#the-cards-menu): right-click, **Shift+F10** or the menu key, or **touch and hold** the card on a touch screen.
- With more than 48 open cards, the default card size uses slightly narrower cards, so more fit on the screen.
- **Pinned tabs come first**, followed by the rest in the order you chose under [Sort](#sort-and-filters). Settings → **Pinned tabs first** turns this off.
- The **first nine cards are numbered**. Press **Alt+number** (⌥+number on a Mac) to switch to that tab (Settings → Cards → **Show the numbers 1–9 on the first cards** off hides the numbers; the keys still work). For any card, **Alt+J** puts a [jump letter](#jump-letters) on each.
- Titles get **two lines** on the default-size and large cards (Settings → Cards → **Title lines** → One line keeps them to one; small cards always use one).
- Small tags sit on the top left of the preview (in a row, compactly after the title; Settings → Cards → **Show tags on cards** off shows none at all):
  - **Updated**, for a tab that changed while you weren't looking ([Updated in the background](#updated-in-the-background)), and **New**, for one that opened behind and you haven't visited yet ([Not visited yet](#new-tabs-not-visited-yet))
  - its [workspace](#workspaces) (its colour, icon and name, outside that workspace's view), or **Until closed** for a tab that only joined the workspace shown
  - its tab group's name (when groups aren't tiles, or sorted By site)
  - what an Azure DevOps, GitHub, GitLab, Jira or Wrike page is (**PR 42**, **#4567**: [below](#azure-devops-github-gitlab-jira-and-wrike))
  - how long ago you last looked at the tab ("3 days ago", for tabs not viewed for a day or more; Settings → **Show "days ago" tags** turns them off), or "5m ago" on every card with **Show when each tab was last used**
  - which window it is in (when you view tabs from several windows): its number, or the [name you gave it](#named-windows)
  - **Back from snooze**, for a tab a snooze has just reopened, until you look at it
  - a pin for pinned tabs
- The site name shows next to the title on wide cards that have no tags (Settings: always, or never).
- A tab's note shows its first line at the foot of its picture (Settings can turn that off).
- A speaker in the header marks a tab playing sound (click it to mute or unmute).
- The **☆ star** and **× close** buttons appear at the end of the header while the pointer is on the card (they are for the mouse: the keyboard has Shift+F10 and the keys); while hidden they take no room from the title. A starred page's star stays in view. With **Buttons on cards** set to Only ×, the card keeps just its × (and its tick box); with None, no button at all.
- Asleep tabs (unloaded by Chrome to save memory) show a moon with "Asleep", and are dimmed (Settings → Cards → **Dim sleeping tabs**).
- Hover a card to see its full title and address. Hovering doesn't select it: the selected card (lifted, what Enter opens) stays where the keyboard put it, and a click switches to the tab.

#### Capture preview / Capture all previews

- **One tab:** a card with no preview has a **Capture preview** button (or press **Alt+P** / Option+P with the card selected). Windowful tabs shows that tab for a moment, takes its picture and comes back.
- **Many tabs:** when some tabs have no preview, a small **camera button with the count** appears in the toolbar; its tooltip says "N without preview · Capture all" (or "Capture these" when the view is narrowed) and what it does. A small progress window opens, and each tab is shown briefly (up to 100 per run) before you are taken back where you were. Click **Stop** in that window to stop early. Asleep tabs are skipped so they are not woken up.
- Neither is offered while the cards show no screenshots (Lite mode, or Settings → Cards → **Picture** set to the site's icon or none).
- Some pages cannot be captured, such as Chrome's own pages and the Web Store. If Chrome's **Site access** for Windowful tabs is not set to "On all sites", previews cannot be taken; Windowful tabs says so and offers an **Allow on all sites** button.

#### Big preview

- Press **Space** (with nothing typed in the search box), or **Shift+click** a card's preview, to see it in full size in the middle of the screen.
- In the big preview, **← / →** move to the previous or next card, **Enter** opens that tab, and **Esc**, Space or clicking outside closes it.

### Keyboard reference

On a Mac, "Alt" is the Option key (⌥).

| Key | Windows / Linux | Mac | What it does |
|---|---|---|---|
| Move | ← → ↑ ↓ | ← → ↑ ↓ | Move the selection between cards. With the search list open, ↑ ↓ move through the results. |
| First / last / a screen | Home, End, PgUp, PgDn | Home, End, PgUp, PgDn | The first card, the last one (not while typing in the search box), a screen up or down. |
| Next / previous | Tab / Shift+Tab, while holding Alt | Tab / Shift+Tab, while holding ⌥ | Step to the next / previous card in the list (wrapping around), like Alt+Tab. Without Alt held, Tab moves the keyboard focus through Windowful tabs' buttons and fields, as on any page. |
| Card actions | Shift+F10 or the Menu key | Shift+F10 | Open the selected card's menu: what is used most first, the rest one step away in submenus (see [The card's menu](#the-cards-menu)). Each item shows its own shortcut. (Right-clicking a card, its **⋯** button, or touching and holding it opens the same menu.) On a window in the window list, or a workspace's button, its own menu. |
| Jump | Alt+1 … Alt+9 | ⌥1 … ⌥9 | Switch to that numbered card. Works at any time, including while still holding Alt after Alt+Q. Plain digits do the same while you are not typing in the search box; there they type, so you can find titles that start with a number. |
| Jump letters | Alt+J | ⌥J | A letter (or two) on every card: type them to go there ([Jump letters](#jump-letters)). Alt+J again or Esc puts them away. |
| Rename | F2 | F2 | Give the selected tab a name of your own ([Rename a tab](#rename-a-tab)). |
| Tick | Ctrl+Space | ⌘Space | Tick or untick the selected card (see [Selecting many tabs](#selecting-many-tabs-and-the-actions-bar)). |
| Tick a range | Shift+← → ↑ ↓ | Shift+← → ↑ ↓ | Tick from the selected card to where the arrow goes, like in a file list; going back shrinks the range. Not while typing in the search box, where they select text. |
| Open | Enter | Enter | Switch to the selected tab, or open the highlighted search result. On a [workspace's](#workspaces) closed tab, open it again and go there. |
| Open behind | Ctrl+Enter | ⌘Enter | On a workspace's closed tab (its card, or its search result): open it in the background; Windowful tabs stays. |
| Address / Google | Shift+Enter | Shift+Enter | Open what you typed as an address, or search Google for it. |
| Big preview | Space | Space | Show the selected card's preview in full size (when nothing is typed). |
| Close tab | Del | ⌘⌫ | Close the selected tab (on a group's tile, all its tabs; Undo brings them back in the group). On a snoozed tab, cancels the snooze. On a "Starred, not open" card, removes the star. On a recently closed one, removes it from the list. On a workspace's closed tab, takes it out of the workspace (right after Del closed tabs, it waits for a second press). |
| Move the tab | Alt+Shift+← / → | ⌥⇧← / ⌥⇧→ | Move the selected tab (or tab group) one place along its window's tab strip, the way the arrow points ([Moving tabs](#moving-tabs)). |
| Move to an end | Alt+Shift+Home / End | ⌥⇧Home / ⌥⇧End | Move the selected tab (or group) to the start or the end of its window. |
| Leave group | Esc, or Backspace | Esc, or ⌫ | In a [tab group](#tab-groups), go back to all tabs (Backspace with the search box empty). |
| Undo | Ctrl+Z | ⌘Z | Undo what you last did in Windowful tabs: reopen closed tabs, move merged or moved tabs back, put a sorted window back in its order, put tabs taken out of a workspace (or moved to another) back, bring back a deleted workspace (when the search box is empty, or a note offers Undo). |
| Star | Alt+S | ⌥S | Star or unstar the selected page. |
| Capture | Alt+P | ⌥P | Take a preview of the selected tab. |
| Related tabs | Alt+L | ⌥L | The selected tab with the tabs that belong with it ([Related tabs](#related-tabs)). |
| Opened from | Alt+B | ⌥B | Select the card of the tab the selected one was opened from. |
| Add to a workspace | Alt+A | ⌥A | A menu of your workspaces, to add the selected tab (or the ticked ones, or the highlighted search result) to one: click it or press its digit. |
| Workspaces | Alt+Shift+1 … 9, Alt+Shift+0 | ⌥⇧1 … 9, ⌥⇧0 | Switch to the workspace with that digit; 0: all tabs again. |
| Workspace before | Alt+Shift+` | ⌥⇧` | Back to the workspace used before (or to all tabs). |
| Next / previous workspace | Alt+Shift+] / Alt+Shift+[ | ⌥⇧] / ⌥⇧[ | The next workspace, or the one before, in the order of their buttons (round from the last to the first). |
| Search | Ctrl+F | ⌘F | Jump to the search box. Just typing anywhere works too. |
| Search filter | Alt+↓ / Alt+↑ | ⌥↓ / ⌥↑ | With the search's results showing: only the next (or the previous) kind of result ([The filter](#the-filter-one-kind-of-result)). |
| Command palette | Ctrl+K, Alt+R, or > in the empty search box | ⌘K, ⌥R, or > | The [command palette](#command-palette). |
| History / Bookmarks | Ctrl+H / Ctrl+Shift+O | ⌘Y / ⌘⌥B | The [History](#history) and [Bookmarks](#bookmarks) views. |
| Windows | Ctrl+← / Ctrl+→ | ⌃← / ⌃→ | Show the previous or next window's tabs, or all windows (when there is more than one window). |
| Back / close | Esc | Esc | In this order: clears the search, leaves the related tabs, leaves the duplicates view, clears the ticks, leaves the tab group, closes Windowful tabs. |

All of these, and the mouse shortcuts below, are also listed in the **ⓘ** card at the top right, and in Settings → **Shortcuts**.

### Jump letters

Press **Alt+J** (⌥J; or the command palette's **Jump to a tab by its letters**, or **Alt+Shift+J** on any web page) and every card gets a big letter, or two, on its picture: type them and you are on that tab at once, as Enter would take you there (a group's tile opens its group), without arrows or the mouse.

- The cards on screen get the shortest letters (the home row's first), then the rest in their order, the tab you are on last. While you search, only the cards that match get any.
- A note at the bottom says what to do and shows what you typed; the cards whose letters no longer fit step back.
- **Backspace** takes back a letter; **Esc**, **Alt+J** again, a click or any other key puts the letters away (that key then does what it does).
- It works with every card size, in every language, and with keyboards in other alphabets: the letter at the key's place counts (Greek, Russian, Hebrew…).

### Rename a tab

**Rename…** in a card's menu, or **F2** on the selected card, gives a tab a name of your own ("Sprint board" instead of "Boards - Azure DevOps"). A small card opens at its title, the name selected: **Save** (Enter) keeps it, Esc or a press outside leaves it as it was, **Use the page's title** takes the name off (so does saving it empty, or saving the page's own title).

- The name shows on its card, in the search's results, the big preview, Recently closed, the archive, sorting By name, "Go to window" in the palette, and when you copy it (Markdown, Copy title). The tooltip keeps the page's title, and the browser's own tab strip is left as it is.
- The search finds the tab by its name and by its page's title.
- Names are kept by address, like notes: every tab of that page shows it, also after a restart. A workspace's closed tab can be renamed too (its menu, or F2).
- Undo brings back the name before. Names are in your [backups](#backup--restore) (`titles.json`).

### Shortcuts on web pages

While you are on any web page, without opening Windowful tabs (Alt+Shift is ⌥⇧ on a Mac):

| Key | What it does |
|---|---|
| **Alt+Shift+C** | Copies the page's title and link as Markdown (`[Title](https://…)`), ready for a pull request, a work item or chat. |
| **Alt+Shift+S** | Stars the page, or takes its star off. |
| **Alt+Shift+Z** | Back to the tab you used before (as a quick Alt+Q tap, with nothing shown). |
| **Alt+Shift+F** | Opens Windowful tabs on the tabs of this page's site or project: `site:` and its address are typed in the search box (`site:dev.azure.com/contoso/shop`). |
| **Alt+Shift+J** | Opens Windowful tabs with a [jump letter](#jump-letters) on every card: type it to go there. |
| **Alt+Shift+P** | Pins or unpins the tab. |
| **Alt+Shift+M** | Mutes or unmutes the tab. |
| **Alt+Shift+D** | Duplicates the tab (right after it, in its tab group). |
| **Alt+Shift+1** … **9** | Switches to the [workspace](#workspaces) with that digit (its tab you used last is shown; with none open, its tabs open again); **Alt+Shift+0** back to all tabs. |
| **Alt+Shift+A** | Adds the page to the workspace in use (it stays in it after it closes). |
| **Alt+Shift+`** | Back to the workspace used before (or to all tabs). |
| **Alt+Shift+]** / **Alt+Shift+[** | The next workspace, or the one before, in the order of their buttons, round from the last to the first (from all tabs: the first, or the last). |

A short note at the bottom of the page says what happened ("Starred", "Link copied as Markdown"). They never act while you type in a field or an editor (there the keys are its own: on a Mac, Option+Shift types characters such as € or Ç). The workspace keys act only while they mean something: a digit when a workspace has it (0 while there is one), A while there is a workspace, ` while there is one to go back to, ] and [ while there are two or more; so the pages' own Alt+Shift shortcuts keep working otherwise. These keys work on web pages, not on the browser's own pages (`chrome://`, the New Tab page), where Chrome lets no extension listen. Settings → Shortcuts → **Shortcuts on web pages** turns them off, and then these keys are the pages' own again.

### Right-click menus

The browser's own right-click menus have a **Windowful tabs** entry too, so the most used actions are a right-click away without opening anything:

| Right-click | What it offers |
|---|---|
| **A web page** (or a file) | **Add to workspace ▸** each workspace, with a checkmark by the ones the page is in (click a checked one to take the page out again), and **New workspace with this page** (named after its site or project, with the next free colour and digit; Windowful tabs then opens on its card in Settings → Workspaces, its name selected to type a better one). **Switch to workspace ▸** (while you have one) **All tabs (no workspace)** and each workspace, the one in use marked: as its Alt+Shift digit, its tab you used last is shown, or its tabs open when none is. **Star this page** (checked while it is starred). **Snooze ▸** In 1 hour, This evening (Tomorrow evening from 17:00), Tomorrow morning, Next week. **Archive this tab**. **Watch this page for changes…** and **Watch a part of this page…** (see [Watched pages](#watched-pages)). **Copy title and link (Markdown)**. **Show this site's tabs** (Windowful tabs opens on them, as Alt+Shift+F). **Media downloader ▸** **Show this page's media…** (the [media downloader](#media-downloader) opens), **Download the best video**, **Download the best audio** (a page with no sound of its own: its best video's sound, as M4A) and **Download all pictures (ZIP)**, at once, without opening the list. **Page tools ▸** **QR code**, **Scan QR codes**, **Pick a colour**, **Inspect fonts & styles**, **Measure**, **Screenshot**, **Hide elements**, **Edit page text**, **Page outline** and **Draw**, as the [page tools](#page-tools) button's. |
| **A video or a sound** on a page | On a video, **Picture in picture** (Chrome): that video in a small window of its own, or out of it again (see [Picture in picture](#picture-in-picture)). **Download this video** / **Download this audio**: its file, as it is. One the page builds itself as it plays (a stream, as YouTube's) opens the media downloader on its kind instead, where the site's own files are. |
| **A picture** on a page | **Scan QR code**: reads the QR codes in it, shown on the page with their text, to open or copy. **Edit image**: the picture opens in the [photo editor](#photo-editor), in a tab next to this one (fetched by the extension, so one from another site can be edited and saved too). |
| **Selected text** | **Highlight** / **Highlight with note…**: the text highlighted on the page (see [Highlights](#highlights)). **QR code for this text**: the QR code dialog opens on it. **Save selection as a snippet**: the Snippets dialog opens on it. Selecting text also shows the [selection's toolbar](#highlights): translate it, ask an assistant about it, search it, read it aloud, and see what it is worth (units, money, times, tokens, colours). |
| **A link** | **Preview link**: the page it leads to opens in a [link preview](#link-preview) over this one. **Find media at this link**: the media downloader opens and looks up what is at the address. **QR code for this link**: the QR code dialog opens on its address. While you have a workspace: **Add link to workspace ▸**: the page it leads to becomes one of the workspace's tabs, closed until you open it. **Open link in workspace ▸**: it becomes one of its tabs and opens in the workspace's window (or this one), and you are in that workspace. |
| **A text field** | **Insert snippet ▸** your most used [snippets](#snippets), and **More…** (the snippet picker). Only while you have a snippet. |
| **The toolbar button** | **Workspaces ▸** to switch (while you have one), **Save this window as a workspace** (Windowful tabs asks its name, icon and colour, as its palette does; the window's tabs are its tabs, and it is the one in use), **Close duplicate tabs** (Windowful tabs opens on the pages that are open more than once, each copy marked **Stays** or **Closes**, as its own **N duplicates** button shows them; one more click closes them, with Undo), **Media downloader**, **Watched pages**, **Snippets**, **Settings**, **What's new**. |
| **A tab in the tab strip** (Firefox) | The web page's items, for that tab (copying, which only the page itself can do, is on the page's menu). What they did is said on the page on screen, and **Switch to workspace ▸** one that tab is in shows that tab. |

Each one says on the page what it did, as the shortcuts on web pages do ("Added to Shop", "Snoozed 1 tab until 18:00"). A snoozed or archived tab closes, and the note shows on the tab the window shows in its place. A checkmark does what it shows once you click it: ticking **Add to workspace ▸** Shop or **Star this page** adds or stars, unticking takes out or takes the star off, even when the checkmark you saw was still that of the page you were on a moment before.

The menus follow as you go: the checkmarks are those of the page on screen, the workspace in use and your stars, and **This evening** gives way to **Tomorrow evening** at 17:00 (and back at midnight), as in Windowful tabs' own Snooze.

**Settings → Behaviour → Show Windowful tabs in Chrome's right-click menus** (on by default): off, the menus of pages and links (and Firefox's tabs) have no Windowful tabs entry; the toolbar button's menu keeps its items.

### Mouse

| Action | Result |
|---|---|
| Click a card | Switch to that tab, or reopen a closed, snoozed or starred page, or a workspace's closed tab. Always, even while some tabs are ticked. |
| Shift+click a card's preview | Big preview. |
| Ctrl+click (Cmd+click) a card | Tick or untick it. On a workspace's closed tab: open it behind Windowful tabs, which stays. |
| Click the tick box on a card | Tick or untick it. |
| Shift+click a tick box | Tick every tab between the last one you ticked and this one. |
| Right-click a card, or its **⋯** | The card's menu (everything it can do). |
| Touch and hold a card (a touch screen) | The card's menu, as a right-click. |
| Middle-click (press the wheel) | Close the tab (what Del does). On a workspace's closed tab, or a starred page that isn't open: open it behind Windowful tabs. |
| Drag a card | Onto a tab group's tile: put the tab in that group, at its end (in any sort). Sorted **By order** (see below), also: move the tab in the tab strip. More below, under **Drag and drop**. |
| Click / Ctrl+click / right-click a workspace's button | Switch to it / open a closed one in a new window / its menu ([Workspaces](#workspaces)). |
| Double-click a window in the window list | Name it ([Named windows](#named-windows)); right-click it for its menu. |
| Alt + mouse wheel | Step through cards while holding Alt after Alt+Q or Alt+W. |

#### Drag and drop

While you drag, the places that take what you drag are outlined, and the one under the pointer lights up.

| Drag | Onto | What happens |
|---|---|---|
| A **recently closed** tab, a **snoozed** tab, a **starred** page that isn't open or a workspace's **closed tab** | The open tabs (anywhere on their list) | It opens there **in the background**: you stay where you are and Windowful tabs stays open. A closed tab leaves Recently closed; a snoozed one its snooze. Sorted **By order**, drop it beside a card to open it right there. In a group's view it opens in that group. |
| The same | A tab group's tile | It opens in the background **at the end of that group**. |
| The same | A window in the list on the left | It opens in the background in that window. |
| Open tabs (or the ticked ones), a group's tile | A window in the list on the left | They move to the end of that window; **Undo** moves them back. |
| Open tabs, a recently closed tab or a starred page | **Snoozed** | The snooze choices open, for them. |
| Open tabs, a group's tile | **Recently closed** | They close (**Undo** reopens them). |
| A link, from another window or app | The open tabs, a group's tile or a window | It opens there in the background. |
| Open tabs (or the ticked ones), a group's tile, a closed tab, a link | A **workspace's button** | They go into that workspace (Undo takes them out again). |

### Workspaces

A workspace keeps the tabs of one project together (its pull requests, pipelines and work items, Wrike, a client, a side project), also after you close them. Its tabs are of three kinds:

- **Its own tabs** stay in it when they close: the ones you added (Alt+A, a card's menu, a drop on its button, the browser's right-click menu, Alt+Shift+A on a page) or made it of. Switching to it opens them again.
- **Tabs that joined it** are in it until they close: tabs opened from one of its tabs, in its own window, or while it is in use and open (Settings → Workspaces can keep them in it for good, or leave them out). When you close their window, they become its own tabs (only web pages, and while it has room), so closing a workspace's window keeps all of it (on a Mac, closing the last window while the browser runs on: once you open another one); and when the browser starts again, or Windowful tabs is updated, the tabs the browser puts back join it again, recognized by their address.
- **Tabs its rules take in** (addresses, tab group names, pinned tabs: Settings → Workspaces) show with it while they are open, but don't make it open, and don't stay in it once closed.

Switch to one and Windowful tabs shows only its tabs (Alt+Q / Alt+W go through them), then its closed ones, its recently closed and snoozed pages, and its tabs first in the search; until you switch to another one, or back to all tabs. It stays the one in use the next time you open Windowful tabs, and after the browser restarts; the toolbar button's tab count takes its colour, and its tooltip names it. Going to a tab of another workspace (in the tab strip, the search, or by going to another window) makes that one the one in use. A workspace is open while one of its own tabs, or a tab that joined it, is open; once you close the last of them (or close the workspace), it is no longer in use and all tabs show again (the next time Windowful tabs opens: open meanwhile, it keeps showing the workspace's closed tabs, and if you reopen them there, with Ctrl+Z, it is the one in use again). New tabs join a workspace only while it is open (or one you just switched to that has no tabs yet, such as a new one, until you leave it).

- **Its buttons** sit by the **Open tabs** heading, or on a row of their own under it when they don't fit there: **All**, then each workspace with its colour, its icon, its name and how many of its tabs are open, then **+**. A closed one (none of its tabs open) is dimmed and shows how many tabs it keeps; its tooltip says how many of its tabs are open ("3 of 7 tabs open"), its shortcut and what a press does. With none yet, only **+ Workspace** shows. When there are more than fit, the row scrolls sideways (the mouse wheel over it too), its edges fade where there are more, and the one in use is always scrolled into view; **All** and **+** stay put. With 15 or more (or more than fit), **All workspaces ▾** lists every one: type the first letters of a name to go to it.
  - **A press switches.** To an open one: only its tabs show. To a closed one: all its tabs open again, in their order, pinned ones pinned (in this window, or in a new one: Settings), the one you used last on screen at once, the others loading only when you go to them (Settings), and Windowful tabs closes on it, with a note on the page saying how many opened. **Ctrl+press** (or Shift+press) opens a closed one in a new window.
  - **Right-click** (or the **⋯** beside the one in use, or Shift+F10 on its button) for the rest: **Switch to it** or **Open its *N* tabs** (its Alt+Shift+digit shows beside it); **Open in a new window**; for a closed one, **Show its tabs (without opening them)**; **Open the *N* closed tabs**; **Add the selected tab(s)**; **Copy its links**; **Move its tabs to a new window**; **Put its tabs to sleep**; **Close it (its tabs stay in it)** (Undo opens them again in the window they closed from, and makes it the one in use again if it was); **Rename and edit…**; **Duplicate**; **Move left** / **Move right**; **Delete** (one with tabs always asks first, right there: "Delete Shop and its 12 tabs?"; its open tabs stay open, and Undo or Ctrl+Z brings it back with its tabs, in its place, in use if it was, with its shortcut unless another one took it meanwhile; not when 40 workspaces were made meanwhile, which it says).
  - **Closing the workspace you are on** (Windowful tabs is over one of its pages) asks first, saying how many tabs close and that they stay in it, since Windowful tabs closes with them and can't offer Undo; the page you land on then says how to open them again (its Alt+Shift shortcut).
  - **Drop cards on it** (tabs, the ticked tabs, a group's tile, a closed tab, a link from elsewhere) and they go into it.
- **Its window:** a workspace opened in a new window keeps that window: tabs opened there join it, and its closed tabs open there. After a restart, the window the browser puts back is that workspace's window again, recognized by its tabs' addresses (at least half of them the same), while its pages there are all that workspace's (or New Tab pages); no other window ever becomes a workspace's window, however many of its tabs it holds. With **A closed workspace's tabs open: In a new window** (Settings), opening one of its closed tabs, all of them, or a link in it also uses a new window while none of its tabs is open.
- **Its view shows all its open tabs**, in whatever window they are (each from another window tagged with that window's name), even while Windowful tabs shows only this window's tabs (Settings); choosing one goes to that window.
- **Its closed tabs** follow its open ones, as cards like a tab's, greyed, with "Closed" on them (and their kept screenshot). Choosing one (a click, Enter) opens it again in the workspace's window and switches to it; **Ctrl+click**, a middle-click or **Ctrl+Enter** opens it behind Windowful tabs, which stays. Its **bin** or **Del** takes it out of the workspace (Undo or Ctrl+Z puts it back where it was); right after you closed tabs with Del or ×, the next Del there waits for a second press, with a note, so a run of Del doesn't take closed tabs out too. Its menu has **Reopen**, **Reopen in the background** and **Reopen in a new window**; Star, **Rename…** (F2) and a note; **Copy ▸** and **Move to workspace ▸**; **Remove from *name***. **Open the *N* closed tabs** by the sort list opens them all, behind (Undo closes them again). A snoozed tab of the workspace shows once, as snoozed: switching to the workspace or opening its closed tabs leaves it to come back at its time.
- **Looking inside a closed one** ("Show its tabs" in its menu) shows its closed tabs here without opening any, and the workspace in use stays as it is (none of its tabs is put to sleep or closed); Esc leaves without changing anything. Choosing one of them opens just that tab, and you are in that workspace then; **Open its *N* tabs** in the note above them opens them all.
- **When the one shown closes** while Windowful tabs is open (you closed its last tab, or closed it), its closed tabs stay on screen, with a note that it is closed and a button that opens them again.
- **Tabs that only joined it** say **Until closed** in its view; their menu's **Keep in *name*** (also on a tab its rules take in) keeps them in it for good. One of its own tabs' menu has **Remove from *name*** (the tab stays open), and its **Move to ▸** has **Workspace ▸** (into another one, out of this one, with one Undo, or Ctrl+Z, for both).
- **Outside a workspace's view**, a tab of one has a tag with its colour, icon and name, and a dot for each other workspace it is in (Settings → Workspaces can turn the tags off). The tag is outlined when the tab is in that workspace only until it closes, and its tooltip says "until closed".
- **Adding tabs:** **Alt+A** (or a card's **Add to workspace ▸**, or the ticked tabs' **More → Add to workspace ▸**) opens a menu of the workspaces: a click, or the workspace's digit, adds the selected tab (or the ticked ones; while the search's results show, the highlighted one, even a closed tab, a bookmark or a page of your history), and Undo takes them out again. **New workspace with it…** at its end makes one of them. For one tab, as in the browser's own menu, each workspace it is in is ticked: clicking a ticked one takes it out. On any web page, **Alt+Shift+A** adds the page to the workspace in use, and the browser's right-click menu and links have [their own items](#right-click-menus).
- **An empty workspace** says it has no tabs yet, with buttons to add the tab you opened Windowful tabs over or this window's tabs, and the other ways to add some.
- **Making one:** **+** offers one of the selected tab(s), of this window's tabs, of the selected tab group, or an empty one; then a small card asks its name (its site's, the window's or the group's, to start with), an icon (an emoji: a few to pick from) and its colour. **Create** (Enter) makes it, with the next free Alt+Shift digit, and it is the one in use (Undo takes it away). The palette's **Save this window as a workspace** and the toolbar button's right-click menu do the same with this window's tabs.
- **Its shortcut:** **Alt+Shift+1** … **Alt+Shift+9** switch to the workspace with that digit, inside Windowful tabs and on any web page; **Alt+Shift+0** shows all tabs again; **Alt+Shift+`** goes back to the workspace used before; **Alt+Shift+]** and **Alt+Shift+[** go to the next workspace and the one before, in the order of their buttons (round from the last to the first). From a page, the workspace's tab you used last is shown; with none open, its tabs open again.
- **The search** finds the workspaces' closed tabs too, each saying which workspace it is in ("In Shop"); choosing one opens it in its workspace. **in:workspace** (or the **Closed in workspaces** filter button) shows only them.
- **The command palette** has "Workspace: *name*" for each, "All tabs (no workspace)", "Back to workspace *name*", "New workspace from this tab", "Save this window as a workspace", "Add this tab to a workspace…", and for the one in use "Close workspace *name*" and "Open the closed tabs of *name*".
- **Settings → Workspaces** has, on top, **How they behave**:
  - **A closed workspace's tabs open**: In the window you are in (default) or In a new window.
  - **New tabs opened from a workspace** (from one of its tabs, in its own window, or while it is in use): Join it until they close (default), Stay in it, also after they close, or Stay out of it.
  - **When you switch to another workspace, the tabs of the one you leave**: Stay open (default), Go to sleep, or Close, staying in it. They are left only once the new one has a tab on screen, never the page you switched from nor the one shown, and a window that would lose all its tabs keeps a New Tab page; going through the buttons inside Windowful tabs leaves only the workspace you started from, once Windowful tabs closes, and nothing if it closes on one of that workspace's tabs.
  - **Load a reopened workspace's tabs only when you go to them** (on): the one shown opens first, the others open behind it a few at a time and go to sleep as soon as their address is there.
  - **When one of its tabs goes to another page, the workspace keeps the new page** (on).
  - **Tag tabs with their workspace outside its view** (on).

  Then **Your workspaces**, each as a card that opens from its row (its colour, icon, name, how many of its tabs are open, its shortcut): its **Name**, **Icon**, **Colour** and **Shortcut** (Alt+Shift+1–9, each digit for one workspace); **its tabs**, in the order they open (each with its icon, title and site, "open" while it is; ↑ ↓ reorder them, × takes one out; **Add this window's tabs**); **Also include automatically**, closed at first:
  - **Addresses**, one per line: an open tab is in it when its address has one of them in it, without `https://` and `www.`: `dev.azure.com/contoso/shop`, `wrike.com`, `github.com/acme/api`; a `*` stands for anything (`*atlassian.net/browse/SHOP-`).
  - **Tab groups**, by their names: every tab in a group of that name.
  - **Pinned tabs belong to it too**, if you like.
  (These take in open tabs only while they are open. They show with the workspace, but don't make it open: switching to a workspace none of whose own tabs is open opens them, and closing it leaves the pinned tabs they take in open. A workspace with rules only shows, when you switch to it, the tab they take in that you used last.) Then **Switch to it** (**All tabs (no workspace)** for the one in use), **Open in a new window** or **Close it (its tabs stay in it)**, **Duplicate**, **Move up** / **Move down** and **Delete** (one with tabs asks first). Changes are saved as you type (at once on Enter, when you leave the field, or as Settings or Windowful tabs close). **New workspace** at the end makes one at once (of the selected tab, this window's tabs, a tab group, or empty), its card open and its name selected to type; the workspace in use stays as it is. Up to 40 workspaces, of up to 300 tabs each.
- Workspaces and their own tabs are in your [backups](#backup--restore); the tabs that only joined one, and which window is whose, are not.

### Search

Type anywhere and the text goes into the search box, which says what it searches ("Search tabs, history, bookmarks and the archive"). As you type, a dropdown under the box shows **one ranked list** of everything that matches, best match first:

| Icon / source | What it covers |
|---|---|
| Open tab | Your open tabs, by their title (and the [name you gave them](#rename-a-tab)), address and note, and by **the text they show** (see [Searching inside pages](#searching-inside-pages)). A tag shows the window if it is a different one. |
| Recently closed | Tabs and windows closed in the **last 7 days**. |
| Closed tab of a workspace | Every [workspace's](#workspaces) closed tabs, each saying which workspace it is in ("In Shop"). |
| Archived | Pages in your [Archive](#archive). |
| Bookmark | Your Chrome bookmarks, with their folder path (unless Settings → Search → **Include bookmarks** is off). |
| History | Pages from your browsing history: the last 90 days, plus Chrome's own history search for older pages (unless Settings → Search → **Include history** is off). |

- An icon at the right of each row shows where the result comes from. If the same page is found in several places, it is listed once, under the most useful source (an open tab comes before its bookmark, for example).
- **By what a page is:** besides its title, address and note, a tab is found by its state: **pinned**, **asleep**, **playing**, **muted**, **starred**, with a **note**, in a **group**, **updated** in the background, **new** (or **unvisited**: not visited yet); and other pages by where they are: **closed** (recently closed), **archived**, **snoozed**, **bookmarked**, **history**. In your language and in English; with other words too ("pinned youtube"). These words count from their start and exactly (three letters or more), never as typos. The same goes for the command palette and the History and Bookmarks boxes.
- **Accents are optional:** "eglise" finds "Église" and "καρτελα" "Καρτέλα".
- **It learns what you choose.** The result you chose for some words comes first the next time you type them, or the start of them: choose your pipeline's run once for "pipe", and "pi" brings it first after that. Each choice counts less as the weeks go by; pages of your history you visit often, or visited today, also come before others that match as well. Kept on this computer only; Settings → Search → **Learn from the results you choose** turns it off, and **Forget what the search has learned** empties it.
- **Typos are fine.** Words can match at the start of a word, as initials ("pr" finds "Pull request"), anywhere in a word, as letters in order ("gh" finds "GitHub"), or with one wrong, missing, extra or swapped letter (two in long words). Words that contain digits must be typed exactly. Search also looks at the **notes** you wrote on tabs.
- **↑ / ↓** move through the list, **Enter** opens the highlighted row, and a click does the same. Pointing at a row doesn't move the highlight (as with the cards); the same goes for the command palette. Open tabs are switched to. Closed tabs are reopened with their back/forward history when Chrome still has it. A workspace's closed tab opens again in its workspace (**Ctrl+Enter**: behind Windowful tabs). Bookmarks and history entries switch to the tab if the page is already open, or open a new tab otherwise. A click elsewhere hides the list (typing brings it back); while it is hidden, Enter opens the selected card instead.
- **Nothing found?** The list offers **Open \<address\>** when what you typed looks like a web address, and **Search Google for "…"**. **Shift+Enter** does this at any time.
- The count in the search box shows how many open and closed tabs matched.
- While searching, the bar at the bottom offers a **Select all N matching tabs** link, so you can act on every match at once (see [Selecting many tabs](#selecting-many-tabs-and-the-actions-bar)).
- The cards behind the dropdown keep their places while you search, but the ones that don't match are dimmed (and a dimmed selected card loses its glow). Press Esc to clear the search.
- With **Include history** or **Include bookmarks** turned off in Settings, Windowful tabs doesn't read that source at all. **Include the archive** and **Include recently closed tabs** leave those out of the list too, and **Results in the list** shows 8, 14 (default) or 24 rows at once.

#### The filter: one kind of result

On top of the results, a row of buttons shows how many results each kind has: **All**, **Tabs**, **In pages**, **Closed**, **Closed in workspaces** (while you have a workspace), **Archive**, **Bookmarks**, **History** (only those Settings → Search looks through). Press one, or **Alt+↓ / Alt+↑** (⌥↓ / ⌥↑) from the search box, to see only that kind; the list then shows up to 60 of them. Emptying the search box goes back to **All**.

You can also type it: `in:tabs`, `in:pages`, `in:closed`, `in:workspace`, `in:archive`, `in:bookmarks` or `in:history` anywhere in the box, and **`site:`** keeps the results of one site or project: `site:wrike`, `site:github.com/acme/api`, `site:dev.azure.com/contoso/shop`. With `site:` alone and no words, the list is everything of that site. These words aren't searched for themselves, and **Shift+Enter** hands them to Google as typed (where `site:` works too).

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

**Opening it.** Press **Alt+R** (⌥R on a Mac) on any page: the palette opens on its own, straight over the page (nothing dims it, and the switcher isn't behind it). (Chrome keeps a shortcut it has already assigned when Windowful tabs is updated: if yours still says Ctrl+Shift+Space, change it at `chrome://extensions/shortcuts`.) Inside Windowful tabs, type **>** as the first character in the search box, or press **Ctrl+K** (⌘K). Like Alt+Q, the shortcut can be changed at `chrome://extensions/shortcuts`; on web pages it works even when Chrome left it unassigned.

A panel opens at the top centre with one box and one list; the switcher behind it is dimmed. As you type, the list mixes, best match first:

- **A quick answer** (a calculator icon): a sum or a conversion, shown big. **Enter** copies the result, **Shift+Enter** (or the copy button on the row) the whole expression, such as `10 km = 6.21371 mi`.
- **Actions**, found by their name and other words for them ("refresh" finds Reload) in your language and in English, so "new tab" works in every language. Typos are fine, as in the search. An action comes before a search result that matches as well.
- **Settings** (once two letters are typed): **Settings › Theme**, **Settings › Lite mode**… open Settings on that setting, scrolled to it and flashing. They are found by the same words as in [Settings' search box](#settings).
- **Search results**: exactly what the search dropdown shows for the same text (open tabs, recently closed, archived, bookmarks, history), with the same icons and pictures.

With nothing typed it lists, under headings, the actions you pinned, the most useful ones, the ones you ran recently, then all the others by what they act on (this tab, the browser, Windowful tabs). Only what can be done right now is listed (no "Merge windows" with one window, no media controls when nothing plays).

**Where it looks.** The chips under the box choose: **All**, **Actions**, **Tabs**, **Bookmarks**, **History** or **Calculator** (Bookmarks and History while the search looks through them). They are one radio group: **Tab** reaches the checked chip, **←** / **→**, **Home** and **End** choose. A sign typed first does the same without leaving the box: **>** actions, **@** open tabs (all of them, with nothing more typed), **\*** bookmarks, **^** history, **=** the calculator, **?** everything the palette understands. **Backspace** in the empty box goes back to where it opened (Settings chooses that place). The number of results is read out to screen readers once you stop typing.

**Web search keywords.** `yt cats` searches YouTube for cats, as a browser's keywords do: `g` Google, `ddg` DuckDuckGo, `yt` YouTube, `w` Wikipedia (in your language), `gh` GitHub, `maps` Google Maps, `so` Stack Overflow, `r` Reddit. The search is the first row; Enter opens it.

**Keys.** **↑ / ↓** choose, **PgUp / PgDn** move a page, **Ctrl+Home / Ctrl+End** go to the first and last row, **Enter** runs, **Shift+Enter** runs and stays in the palette (to zoom in a few steps, say), **Alt+1–9** run the numbered rows at once, **Esc** goes back to your tabs with the search box as it was, or closes Windowful tabs when you opened the palette with the shortcut. **Backspace** in the empty box also goes back. **Ctrl+C** with nothing selected in the box copies the highlighted row: an action's name, a page's link, an answer. **Alt+↑ / Alt+↓** bring back what you typed before running something (the last 20), then what you were typing. The mouse works too.

**Each row's menu.** The **⋯** at a row's end (shown on hover), **Shift+F10**, the menu key or a right-click open everything the row can do: run it, run it and stay, **Pin to the top** (up to 20 pinned actions, listed first), **Set a shortcut…**, **Remove the shortcut**, copy its name; a page's: open it, copy its link or its name.

**Your own shortcuts.** **Set a shortcut…** waits for the next key pressed with **Ctrl** or **Alt** (Shift may come too) and a letter, a digit or F1–F12; **Esc** gives up. The shortcut shows at the end of the action's row and runs it from anywhere in the palette. Keys the browser or the box need (Ctrl+C, Ctrl+T…), Alt+1–9 and Alt+Q / W / E / R can't be given, nor one another action has: the palette says which. The switcher's own keys for an action (Alt+J to jump, Ctrl+H for history…) work in the palette too. Settings lists your shortcuts, each with **×** to take it away.

After an action, Windowful tabs gives you the page back when the action was about the page or Chrome (reload, zoom, full screen, media, opening Chrome's pages), shows the switcher when the result (or its **Undo**) is there (closing tabs, pinning, theme, sort…), and stays in the palette after copying, with a note.

**Actions**

| Group | Actions |
|---|---|
| Chrome | New tab · New window · New Incognito window · Reopen the last closed tab · Chrome settings · Windowful tabs in Chrome's extension settings · Extensions · Extension keyboard shortcuts · Chrome history · Downloads · Bookmarks manager · Clear browsing data · Passwords |
| This tab (the one Windowful tabs was opened over) | Reload · Duplicate · Pin / Unpin · Mute / Unmute · Close tab · Close the other tabs in this window (not pinned ones) · Close the tabs to the right of this one / to the left of this one · Move this tab to a new window · Zoom in / Zoom out / Reset zoom (Chrome's own steps, 25 % to 500 %) · Full screen / Exit full screen · Copy link · Copy title and link (Markdown) · Bookmark this page · Related tabs (Alt+L) · Group / Close the tabs of this site or project · Put the other tabs to sleep · Mute the other tabs · Add this tab to a group… · Remove this tab from its group · New workspace from this tab · Add this tab to a workspace… |
| This window and the others | Merge all into this window · Go to window: *name* (each other window, with its number of tabs and the tab it shows) · Name this window… · Sort this window's tabs by site / by title / most recently used first · Put each site's tabs in a tab group · Copy the links of this window's tabs · Copy this window's tabs as Markdown · Copy the links of every window's tabs |
| Workspaces | Workspace: *name* (each one, with its Alt+Shift digit) · All tabs (no workspace) · Back to workspace *name* · Save this window as a workspace · Close workspace *name* · Open the closed tabs of *name* |
| Tab groups | Open this tab's group · Leave the tab group · Ungroup this tab's group · Close this tab's group |
| Windowful tabs | Jump to a tab by its letters (Alt+J) · Open links… · Close duplicate tabs · Put tabs not used for a week to sleep · Close / Archive the tabs not used for a week · Snooze this tab… · Archive this tab · Open the archive · Open the History view · Open the Bookmarks view · Windowful tabs settings · Keyboard and mouse shortcuts · What's new (with the version you have) · Theme: dark / light / match system / midnight / ocean / forest / paper / high contrast · Sort by recently used / order / name / site · Capture all previews · Replay the tour · Media: play, pause, next, previous |

Closing, moving, sorting, grouping and archiving tabs keep their usual **Undo**. "Go to window" isn't kept among the recently run actions (a window lasts one browser session).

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

**Snippets:** type a snippet's name (or its abbreviation, or words of its text) and it is listed among the actions. Enter puts it into the text field you were typing in on the page (Windowful tabs closes and the snippet goes where the caret was), or, when there was no field, copies it, its fill-ins asked for first.

### Snippets

Saved blocks of text you put into any text field in a couple of keystrokes: addresses, signatures, replies you write again and again, a link with its title, today's date in the format a form wants. **Snippets** in the menu (☰), **Snippets…** in the command palette, or **Snippets** in the toolbar button's right-click menu (while you have no workspace) opens their dialog.

**Putting one in.** Works in text boxes, text areas and rich editors (`contenteditable`, as Gmail's), never in password or card-number fields. The text goes in as if you had typed it, so the page sees an ordinary change (forms built with React and the like keep it) and **Ctrl+Z** takes it back.

- **Type its abbreviation** (`;addr`, `;sig`): it is replaced by the snippet. By default at once; or, in the dialog's settings, only at the **Space, Tab or Enter** after it (a Space stays). An abbreviation that begins with a letter or a digit only counts as a word of its own: `sig` expands in "my sig", not in "design". Start them with a sign such as `;` or `/` so they never come up in ordinary writing.
- **The picker**: **Alt+Shift+Space** in a field (or the shortcut you give **Insert a snippet** in `chrome://extensions/shortcuts`; it has no key of its own until you do) opens a small list of your snippets at the caret, the most used first. Type to find one (by name, abbreviation, folder or text; the letters of a name in order also find it, `adr` → "Address"), **↑ ↓** to choose, the selected one's text shown beside the list, **Enter** to put it in, **Esc** to close. **Manage** opens the dialog.
- **Right-click a text field**: **Insert snippet ▸** your most used snippets, and **More…** (the picker).
- **Right-click selected text**: **Save selection as a snippet**. It is saved at once and the dialog opens on it, its name selected to type a better one.
- **The command palette** (above): a snippet's name, then Enter.

**Placeholders** are filled in as the snippet goes in (the dialog's **Insert a placeholder** button lists them):

| Placeholder | Becomes |
|---|---|
| `{date}`, `{time}` | Today's date, the time now, as your language writes them. |
| `{date:YYYY-MM-DD}`, `{time:HH:mm}`, `{date:dddd D MMMM}` | In a format of your own: `YYYY` `YY` year, `MMMM` `MMM` `MM` `M` month, `DD` `D` day, `dddd` `ddd` weekday, `HH` `H` `hh` `h` hour, `mm` minutes, `ss` seconds, `A` AM/PM; `[text]` stays as it is. Month and day names are in your language. |
| `{date+7d}`, `{date-1m:YYYY-MM-DD}`, `{time+2h}` | Another day or time: `d` days, `w` weeks, `m` months, `y` years, `h` hours, `min` minutes (a month after the 31st is the last day of that month). |
| `{url}`, `{title}`, `{site}` | The page's address, its title, its site (`github.com`). |
| `{selection}` | The text that was selected in the field (so a snippet can wrap it, as `**{selection}**`). |
| `{clipboard}` | What you last copied. Reading the clipboard needs your leave: **Allow reading the clipboard** in the dialog's settings asks Chrome for it once. Until then the placeholder stays empty and a note on the page says why. |
| `{cursor}` | Where the caret ends, so you type on from there. |
| `{input:Name}`, `{input:Name=Default}` | A field to fill in. |
| `{choice:Yes\|No\|Maybe}`, `{choice:Day=Mon\|Tue}` | A list to choose from (the first one is chosen until you pick another). |
| `{{` | A `{` of its own. |

A snippet with fill-ins opens a small form on the page first (Enter puts it in, Esc doesn't); the same name twice is asked once and used in both places.

**The Snippets dialog** has two panes: the list on the left, the selected snippet on the right.

- **The list**: a search box, a folder to keep to, and the order (**Most used** or **By name**). Each row shows the name, the abbreviation, the first line and how often it was used. **↓** from the search box goes to the list, **↑ ↓ Home End** move, **Enter** edits the text, **Delete** deletes.
- **The editor**: the name, the abbreviation, a folder (type a new one, or choose one you have) and the text, saved as you type. The **preview** under it shows the text as it would go in on the page you came from, with a coloured chip for what is filled in only then (a field, the clipboard, the selection, the caret). Under the abbreviation, a warning when another snippet has the same one, or one that begins the same way (expanding at once, the shorter one would always win).
- **New**, **Duplicate** (without the abbreviation) and **Delete** (with **Undo**, also **Ctrl+Z**).
- **Export** downloads `windowful-tabs-snippets.json`; **Import** adds the snippets of such a file, or of a list of `{ name, shortcut, text }` (as other text expanders export them). A snippet that is here already, with the same name and text, isn't added twice.
- **Settings**: **Expand abbreviations as I type** (on by default), when they expand, the **sites where abbreviations stay off** (one per line: `mail.example.com`, and its subdomains with it), reading the clipboard, and the picker's shortcut.
- The first time it opens, four **examples** show what snippets can do (today's date, this page's link, a thank-you reply with a name to fill in, a meeting suggestion with a day and a time to choose). **Remove the examples** takes them all out at once.

The script that listens for abbreviations on pages is tiny and does nothing until you type in a text field, and only when you have a snippet with an abbreviation; the rest is only put into a page when a snippet goes in.

### Weather

A small button in the header, next to the focus timer, shows the sky and the temperature where you choose (the picture moves, unless Animations are off, in Lite mode, or when your system asks for less motion). Until you choose a place it is a quiet cloud: click it to search for one.

- **Click it** for the forecast there: the temperature now, the sky, what it feels like and today's high and low; tiles for the humidity, the wind (its speed and an arrow the way it blows), the chance of rain, the UV index (low to extreme), sunrise and sunset; the **next 24 hours**, hour by hour, with the chance of rain where there is one; and the **next 7 days**, each day's low to high on a bar against the whole week's, today's temperature a dot on it. The times are the place's own, whatever your computer's time zone.
- **°C / °F** at the top switches the units (km/h or mph go with them). **Change place** (🔍) searches for another, **Refresh** reads the forecast again now.
- **The search** finds places as you type their name, in any language (`Θεσσαλονίκη`, `München`, `Paris` in France or in Texas): each with its region and country, the likeliest first. **↑ ↓** move through them, and the weather at each is shown below the list before you choose it; **Enter** or a click chooses it. Before you type, it offers the city of your computer's time zone. **Esc** clears what you typed, then goes back to the forecast; **Esc** again closes the card.
- **Every list is one Tab stop:** the hours with **← →**, the days with **↑ ↓**, **Home** / **End** to the first and the last.
- The forecast is kept and shows at once when Windowful tabs opens, and is read again when it is older than 15 minutes; offline, the last one shows, marked as such.
- Settings → Appearance → **Weather**: show it or not, the units (**Automatic** by the region of your browser's language: °F in the United States, °C elsewhere), and the place.

### Media player

When a tab is playing a video or music, a small player appears in the header, right of the search box and the same height (in a window narrower than 1100 px, on its own row under the search box). It shows the preview of that tab (or its icon), the title of what is playing (and the artist or the site under it), and **Previous**, **Play / Pause** and **Next** buttons. It is hidden while nothing plays, and while you hold Alt after Alt+Q or Alt+W.

- **Play / Pause** works on any video or audio. **Previous** and **Next** work where the site has its own previous / next track buttons (the ones Chrome's own media controls show, as on YouTube, Spotify or SoundCloud); elsewhere they are greyed out.
- The **⌄** button at the end opens **All media in your tabs**: one row per tab that has something to play, in every window, playing first. Each row has its preview, title, site, a moving-bars sign while it plays, and its own **Previous**, **Play / Pause**, **Next** and **Go to tab** buttons. Click a row to show it in the header player; double-click it to play or pause it. **Go to tab** switches to that tab, like picking its card. **Tab** moves through the list, **Esc**, a click outside or the ⌄ again closes it.
- What counts is what Chrome's own media controls list: a video or audio shows up once it has **played with sound**. Media that is there but hasn't played yet, muted autoplay videos (feeds, backgrounds, animated "GIFs", hover previews), videos without sound and sounds shorter than 5 seconds never show. One thing more than Chrome: a site's own player also shows when you watch it **muted or with its volume at 0** (a YouTube video with the sound off), that is, a video the site names for Chrome's media controls that is at least 400×225 on the page. Once it has played, it stays while paused, muted or finished (also when the site stops it to play something in another tab, as YouTube does), until it is taken off the page, the page loads something else, or it has been paused for an hour.
- The rows themselves don't take the keyboard focus or light up: only their buttons do. (The row shown in the header player is still marked for screen readers.)
- Pages that were already open when Windowful tabs was installed, updated or reloaded get the player at once, including media that played there before; their **Previous** / **Next** work after the page is reloaded (or once the site sets them up again, as YouTube does for every video).
- If a page doesn't respond (some players ignore outside play requests), a message says so and the button goes back.

### Picture in picture

Pop a tab's video out into a small floating window that stays above your other windows and tabs, and keep watching while you work elsewhere (Chrome; Firefox has its own picture in picture button on videos and lets no extension open it, so Windowful tabs shows none of this there).

- **Where:** the **Picture in picture** button in the media player (pressed while that video floats); the button on the card of a tab playing a video, and the same item in its card menu; the command palette's **Picture in picture** (the tab you opened it over, or the tab whose video plays) and **Leave picture in picture**; the browser's right-click menu on a video; and the **Picture in picture for the current tab's video** shortcut, which has no key until you give it one in Chrome's shortcuts page (Settings → Shortcuts → Change in Chrome).
- **Which video:** every frame of the page is asked, as the popular picture in picture extensions do: the video right-clicked, else the one playing with sound, else the one playing, else the biggest one in view (also inside a player's shadow DOM). A site that turned picture in picture off for its video (`disablePictureInPicture`) gets it back. Asking again while a video floats closes its window.
- **On a card:** while a tab's video floats, its card shows a small picture in picture mark; click it to bring the video back to the page.
- **Keep it playing as you switch:** with **Settings → Behaviour → Keep a video playing in picture in picture when you switch away from its tab with Windowful tabs**, leaving a tab whose video plays opens it in picture in picture on the way, and coming back to that tab closes the window again (**Close picture in picture when you return to its tab**, on by default; a window you opened yourself stays). **Also when you switch tabs any other way** asks Chrome to do the same by itself, for a video playing with sound, when you click another tab, use a shortcut or follow a link (where Chrome and the site allow automatic picture in picture).
- **Skip buttons:** the floating window gets **10 s back** and **10 s forward** buttons (on by default), unless the site has its own.
- If the page has no video, the video hasn't loaded yet, the site blocks picture in picture, or Chrome didn't allow it, a message says so.

### Media downloader

The **download** button beside the search box (in the overlay on a page) lists every video, sound, picture and subtitle that page has, ready to save. Its badge counts the videos found. Click it to open the list as a dialog over the cards.

**What it finds**

- Files the page plays or loads (`<video>`, `<audio>`, sources, links to media files, posters, pictures), what it fetched over the network, HLS (`.m3u8`) and DASH (`.mpd`) streams with each of their qualities, and the subtitles beside them.
- What sites keep behind their players, read from the site itself, as [yt-dlp](https://github.com/yt-dlp/yt-dlp) does:
  - **YouTube**: every quality the video has (144p to 4K and 8K, 60 fps, HDR), in each codec (H.264, VP9, AV1) as a file of its own, its sound in each language and bitrate, the captions (the automatic ones marked), and every video of a playlist. Picture and sound come separately above 360p and are joined into one file as they download.
  - **Music**: YouTube Music, SoundCloud, Bandcamp and Yandex Music save the track itself. Spotify, Deezer, Apple Music and Qobuz protect theirs (DRM), so each song (or the album's or the playlist's) is found by its title, artist and length on YouTube Music instead, as [spotDL](https://github.com/spotDL/spotify-downloader) does, marked **Found on YouTube Music**. On Tidal, Amazon Music and other music sites, the song playing is found the same way.
  - **Video sites and players**: Vimeo, Dailymotion, Twitch (clips, past broadcasts and live channels), Kick, Rutube, Rumble, Odysee, BitChute, PeerTube (any of its sites), TED, Streamable, Loom, Coub, 9GAG, Imgur, Pinterest, Bluesky, the Internet Archive's files, and the players sites embed (JW Player, Brightcove, Wistia, Kaltura, Vidyard, and others).
  - **Social and Russian sites**: VK Video, OK.ru, Dzen, Yandex Video, Yandex Disk, Facebook, Instagram, X, TikTok, Reddit and Bilibili. Some need you to be signed in to the site, as watching would.
  - **Adult video sites**: Pornhub, YouPorn, RedTube, Tube8, XVideos, XNXX, xHamster, SpankBang, Eporner, YouJizz, and the KVS player many smaller sites use, every quality each has.
- **Deep search** reloads the page with a finder in it that catches the streams a player hides (blobs, media source buffers). **Record it** saves what plays, for a stream no link reaches; play the video, then come back to save the recording.
- **Paste a link** in the search box and press **Enter** to look up the media at that address.
- What is protected by DRM (Netflix, Disney+, Spotify's own streams…) can't be saved: its row shows a lock, and its button explains why instead of offering a broken file (see [Streams](#streams-live-recording-tracks-subtitles-and-drm) below).
- **The page's links, archives, SVGs and icons**, each in a kind of its own, read from the page the first time one of them is opened (a quick look, never more than a few seconds, in every frame it may read):
  - **Links**: every link on the page (`<a>`, image map areas, and addresses pages keep for links in `data-href` and the like), each once, with its text, address, site and a type guessed from its name (page, document, image, video, audio, archive, program, data). Filters: **Type** and **Site** (this site or other sites).
  - **Archives**: the links to ZIP, RAR, 7z, TAR, GZ, TGZ, BZ2, XZ, ZST, ISO, DMG, CAB, JAR, APK and other archives and packages (DEB, RPM, IPA, WHL…), by their names. A link that doesn't say what it is (`/download?id=42`) can be asked about: **Check N links** asks their sites (only when you press it, up to 100 at a time) and adds the ones that are archives, with their sizes and names.
  - **SVGs**: the drawings in the page itself (with the symbols they borrow through `<use>` and the colours they inherit, so each still looks the same on its own), SVG pictures, CSS backgrounds and embedded SVG files, each with its preview. A row's **⋯** has **Copy the SVG code**.
  - **Icons**: the site's favicons (and `/favicon.ico` when it names none), Apple touch icons, Safari's mask icon, the icons in its web app manifest (read from the manifest itself), Windows tiles, and the pictures it gives for sharing (`og:image`, `twitter:image`), each with its sizes, the largest marked.
  - A page with thousands of links draws 200 rows at a time, with **Show more** under them; each kind says when it is empty.

**The list**

- Every kind at first (a music site's page: its songs), largest first. The kinds (**All**, **Videos**, **Audio**, **Images**, **Subtitles**, then **Links**, **Archives**, **SVGs** and **Icons**) each show their count. **Sort** orders by size, name or length, either way, and is kept for next time.
- Each row has a picture (or the kind's icon), the name, the length, the size (asked of the server when the page doesn't say), the quality and the format, with marks such as **Live**, **DRM**, **No sound**, **Downloaded** and **#3 in the playlist**.
- **Search** finds by name, format or address. **Filters** narrow by format, minimum size, quality and length, where it was found and the site, and can show **Only the best of each** (one video row and one sound row per site video) or hide what was **Downloaded**; the button shows how many are on, and **Clear filters** removes them.
- A row's **⋯** menu (or a right-click on the row): **Download with options…**, **Edit in Media studio…** (a video or a sound: it downloads, then opens in the [Media studio](#media-studio)), **Edit image** (a picture, an SVG or an icon: it opens in the [photo editor](#photo-editor)), **Quality** (another height, the sound only, another codec), **Preview** (plays it in the dialog, its separate sound with it, with **Edit in Media studio** under it), **Download the picture**, **Copy link**, **Copy title**, **Copy as a command** (for yt-dlp, ffmpeg or curl), **Open in a new tab**, **Select every MP4** (its format) and **Hide from the list**.
- The header's **⋯**: **Edit pictures in Image tools…** (the ticked pictures, else all the pictures shown: they download, then open together in the [Image tools](#image-tools) to be converted, resized and renamed), **Select the ones not downloaded**, **Invert selection**, **Save as playlist (.m3u)** (opens in VLC, mpv and other players) and **Save as table (.csv)** (the ticked rows, else all shown), **Show the hidden ones**, the download manager and forgetting which files were downloaded.
- Drag a row out of the list onto a folder or the desktop to save its file there (Chrome), or into anything else for its link.

**Downloading**

- A row's button saves it to **Downloads** at once, named after the media. Tick several (Shift+click ticks a range, **Select all** what is shown) to download them together or **Copy links**.
- **Download as ZIP** (under the list, or **Ctrl+Shift+Enter**, with two or more ticked) puts the ticked files into one ZIP named after the site, the page and the day (`example.com - Spring sale - 2026-05-14.zip`), up to 500 at a time. Each file is fetched as its own download would be (with the page's cookies and referrer), its name made unique inside the ZIP, and stored as it is (no packing again of what is already packed). Its progress, file by file, and **Cancel** are in the [download manager](#download-manager). A file that can't be fetched doesn't stop the rest: the ZIP is made with what came, and a **Not in this ZIP.txt** inside it names what is missing (its row in the download manager has **Retry**, which saves it on its own).
- **Links** and **Archives**: the header's **⋯** has **Copy links as** plain text (one per line), a Markdown list or an HTML list, and **Open in tabs** (it asks first when there are more than 10; at most 100). Links are downloaded and zipped as files are.
- **Convert…** (under the list, or a picture's, an SVG's or an icon's **⋯**) turns the ticked pictures into other formats, on your computer:
  - **PNG**, **JPEG** and **WebP** (with their quality), **AVIF** where the browser can write it (greyed out, with the reason, where it can't), **ICO** with the sizes you tick (16, 32, 48, 64, 128 and 256 pixels, each kept as a PNG inside the icon) and **SVG**: **Embedded as it is** (the picture inside an SVG, exactly), or **Traced into shapes** (redrawn as shapes that stay sharp at any size, with how many colours and how much detail; best for logos and icons), traced in a worker with [imagetracerjs](https://github.com/jankovicsandras/imagetracerjs).
  - **Size**: as it is, the favicon set (16, 32, 48), the Apple touch icon (180), the web app icons (192, 512) or sizes of your own (one file per size, its longer side that many pixels, up to 4096). An SVG is drawn at the size chosen, so it makes a sharp PNG, WebP or ICO at any size.
  - A **preview** of the first picture, with its format, size and weight, changes as you choose. Several pictures, or several sizes, are saved in one ZIP (up to 200 pictures at a time); the ones that couldn't be read are listed, with **Try those again**. **Open in Image tools** takes them to the [Image tools](#image-tools) for everything else (renaming, removing metadata, more sizes and formats at once); with one picture ticked, **Edit image** opens it in the [photo editor](#photo-editor).
- **Options…** (for one file or all the ticked ones) has three sections, kept for next time (**Reset** goes back):
  - **Saving**: a folder inside Downloads, the file name (or, for several, a pattern made of the name, title, site, quality, number, date and kind), what to do when the name is taken, asking where to save each file, and showing it when it is done.
  - **Format**: the quality (best or smallest), converting to another format (MP4, MOV, MKV or WebM, or the sound only as M4A, MP3, Opus or WAV), the subtitles to save beside a video, a part of it (from / to), writing the title, artist and cover into the file, and one ZIP for all.
  - **Connection**: connections per file (1 to 16, for faster downloads), a speed limit, retries, the referrer, and keeping the sound when it comes separately.
- Streams, joined picture and sound, conversions and downloads with several connections or a speed limit run in the [download manager](#download-manager) page, at the top of its list, which shows each one's progress, speed and time left, with **Pause**, **Resume**, **Stop and save** (a live stream), **Retry**, **Show in folder**, a speed limit for all and how many run at once. Keep it open until they finish. Converting happens on your computer.

#### Streams: live recording, tracks, subtitles and DRM

- **Live streams** (an HLS playlist that has no end yet, a DASH manifest of the `dynamic` type) are marked **Live**. A row's **⋯** → **Record the live stream…** records it:
  - **Start** from now, or from as far back as the stream keeps (the segments still in its playlist, or its `timeShiftBufferDepth`); **Stop after** 15 minutes to 4 hours and **Stop at size** 500 MB to 8 GB, whichever comes first, or never (you stop it). The defaults are in Settings → **Downloads** → **Streams and recordings**.
  - The recording runs in the background (Chrome: a hidden page; Firefox: its background page), so it goes on after the switcher and the page close. It reads the playlist as often as the stream says it changes, fetches each new segment once and in order (by its sequence number, or by a DASH timeline or template), and writes it to the extension's private storage as it comes, so memory stays flat for hours.
  - The [download manager](#download-manager) shows it at the top of its list: how long it has run, its size, its segments, its bitrate and the gaps skipped, with **Stop recording**. The page it was started from says when it starts and when it is saved.
  - A segment that fails is tried again (waiting longer each time); after a few failures it is skipped and counted as a gap. A break in the stream (`#EXT-X-DISCONTINUITY`) or a playlist that starts counting again goes on recording.
  - When it stops, the pieces are put together into one MP4 (MKV when MP4 can't hold its codecs) and saved to Downloads, in the folder your folder rules choose. MPEG-TS segments that can't be joined that way are saved as the `.ts` they came as.
- **Choose quality and tracks…** (a row's **⋯**, for an HLS or DASH stream and a site video with separate qualities) lists the pictures (size, bitrate, codec, frame rate, and the estimated size when the length is known), the sound tracks (language, name, channels, codec) and the subtitles. Tick several sound tracks and subtitles at once; they are joined into one file:
  - **MKV** holds any mix: every sound track, the subtitles as text tracks, each with its language and name, the picture and the first sound track marked as the default.
  - **MP4** when the codecs allow it; its subtitles are saved beside it as `.srt` files (MP4's own subtitle format isn't written). **Auto** makes an MP4 of a picture with one sound track and no subtitles when MP4 can hold their codecs, else an MKV.
  - A site video's chosen picture and sound are joined as before; its chosen subtitles are saved beside it.
  - The languages you choose are remembered, with the largest picture you want (Settings → **Downloads** → **Streams and recordings**), and picked first next time. A row's button still downloads the best in one click.
- **Subtitles** are found as the video plays: `<track>` elements, the cues a player puts on the video (read in the page), WebVTT, TTML, DFXP and SRT files the page fetches, and HLS and DASH subtitle tracks (segmented WebVTT joined, with each segment's timing applied). Each shows its language, its label and whether it is automatic. Its **⋯** → **Save as SRT or VTT…** saves it as **SRT** or **WebVTT**, converted on your computer: overlapping lines merged, the styling (italics, colours) kept or taken out, and an optional shift (+/− milliseconds) when the timing is off.
- **AES-128** encrypted HLS (`#EXT-X-KEY:METHOD=AES-128` with a key the page can reach) is not DRM: it is decrypted as it downloads or records (the browser's own WebCrypto).
- **DRM**: a stream protected by copy protection (`SAMPLE-AES`, `SAMPLE-AES-CTR` or a Widevine, PlayReady or FairPlay key format in HLS; DASH `ContentProtection`; a page asking the browser for a key system) shows a **lock**. Its **Download** and **Record** are turned off, and say why (in their tooltip and for screen readers); pressing them explains what DRM is and which system was detected, and lists what can still be saved (subtitles and sound tracks that aren't encrypted). Windowful tabs never decrypts or saves DRM-protected content, and never will.
- **Limits:** recording needs the stream's playlist and segments to stay reachable from the extension (a stream whose signed addresses expire may stop, and is saved up to there); a recording interrupted by the browser closing is lost (it doesn't resume); MP4 files get no embedded subtitles (`tx3g`), only `.srt` files beside them.

#### Galleries across pages

The header's **⋯** → **Download gallery…** collects the pictures (and, if you tick it, the videos) of a whole gallery or listing, page after page, or of numbered addresses.

- **Follow “Next” pages**, from the page you are on (or another address):
  - The next page is found by itself: `<link rel="next">` and `rel="next"` links; a link or button whose label says “Next”, “›”, “»”, “Older posts” and so on, in any of the extension's languages (“Weiter”, “Suivant”, “Siguiente”, “Επόμενη”, “Далее”…); the number after the current one in a pagination block; or an address with a page number (`?page=2`, `&p=2`, `/page/2/`), one higher.
  - **Point at the Next button…** shows the page with a picker: point at its Next button, and its selector is used instead.
  - The pages are fetched in the background with the site's cookies (never opened in tabs) and read like the page scan reads a page: the largest picture of a `srcset`, lazy-loading attributes (`data-src`, `data-srcset`, `data-original`…), and the full-size picture a thumbnail links to rather than the thumbnail.
  - **Limits:** at most 20 pages unless you say otherwise (up to 500), 1 second between pages (0 to 60), this site only unless you untick it, and 5000 files at most. A server that answers “too many requests” is waited for (its `Retry-After`, else longer each time); the crawl stops at a page already seen, a page with nothing new, or the last page.
- **From a pattern**: one address with ranges, such as `https://example.com/photos/img[001-120].jpg`:
  - Numbers (zero-padded as written: `[001-120]`), letters (`[a-z]`), a step (`[0-100:5]`) and lists (`{small,large}`); several in one address give every combination, up to 5000 addresses (a warning says when there are more).
  - A live preview shows how many, and the first and last few.
  - **Check first which exist** asks each server (HEAD requests, a few at a time) and leaves out the missing ones.
- **Review**: the files appear as they are found, each with its picture, its size and dimensions when known and the page it was on. Filter by minimum width or height, type, minimum size or text in the address; copies of one picture in other sizes (`photo-300x200.jpg`, `photo.jpg?w=800`…) are shown once, the largest. **Select all** and **Invert**, then **Download** (through the download manager's queue, into a folder named after the site and the gallery, numbered by page and order: `p01-001.jpg`) or **Download as ZIP**.
- It runs in the background, so it goes on after the switcher closes: the [download manager](#download-manager) shows it (pages, files found, errors) with **Cancel**, and the page says when it is done, with **Review**.
- Infinite scrolling and “Load more” buttons are not followed: a gallery has to have pages with addresses, or a pattern.

#### Automatic download rules

**Auto rules** (in the [download manager](#download-manager) page) download what you want from the sites you name by themselves, such as every new picture wider than 1500 px on one site.

- A rule has a **site** (`*.example.com` takes its subdomains too) and optionally a **path** (`/gallery/*`); **what** to collect (pictures, videos, sounds, archives, documents, or links matching a pattern); **conditions** (minimum width and height, minimum and maximum size, file types, text or a regular expression in the address); **when** (as the page loads, also what appears later, such as an endless feed, or only when you press its **Run**); and a **folder** inside Downloads (`{site}`, `{rule}` and `{kind}` can be used; left empty, your folder rules decide).
- **Try on the open page** shows what it would download on its site's open page now, without downloading anything. Each rule shows how many files it downloaded and when it last did, with an on/off switch.
- From the media downloader's **⋯**: **Always download files like these on this site…** opens a new rule made from the ticked files (their site, kinds, file types and smallest width and height) in the download manager's editor; **Automatic download rules on this site** turns its rules off or on; a rule that waits for its button has **Run** there. A card whose site has rules running shows a small mark.
- Each file is downloaded once per rule (it remembers the last 2000 per rule, 20000 in all), through the download manager's queue. A rule downloads at most 30 files a minute (you can change it) and 200 on one visit of a page; one that tries far more at once is paused, and the page says so. The page says what each rule downloaded (“Auto rule ‘Photos’ downloaded 5 images”).
- Rules run only on the sites they name, and in private windows only when the extension is allowed there and the rule's **Also in private windows** is ticked. They are in backups.

**Keys:** with the arrows alone: **↓** (or **Enter**) on the downloader’s button opens it in its search box; **↓ ↑** go from part to part (the header’s buttons, the search and the order, the kinds, the filters, the rows, the bar under them) and between the rows, **← →** along the kinds and along a row (its tick box, its name, its buttons; in Arabic and Hebrew the way they point), **Home End** to the first and last, and **↓ ↑** keep to the same button from row to row. Each part is one **Tab** stop. **Enter** downloads the row, **Space** ticks its box, **Ctrl+A** ticks every row, **Ctrl+I** turns the ticks round, **Ctrl+Enter** downloads the ticked rows, **Delete** hides the row (with Undo), **Shift+F10** or the Menu key opens its **⋯**, **Ctrl+F** or **/** goes to the search, **Esc** empties the search, then leaves Options or Preview, then closes the list, back on its button. In **Options…** the arrows go through each section’s choices the same way.

### Media studio

An editor for one video or sound file: cut it, make it fit a size, crop it, speed it up, turn it, make it louder, then save a copy. Everything happens on your computer (the browser's own encoders, through [Mediabunny](https://mediabunny.dev)): the file is never uploaded anywhere.

**Opening a file**

- From the media downloader: a row's **⋯** → **Edit in Media studio…**, or **Edit in Media studio** under its Preview. The file downloads first, then opens in the studio.
- From the [download manager](#download-manager): a finished video or sound's **⋯** → **Edit in Media studio**. One it has just made opens at once; for any other, the studio asks you to choose it again (a page can't read files from your disk by itself).
- In the studio itself: **Open a file**, **Choose a file**, or drop a file anywhere on the page. A studio already open is reused rather than a new tab. Pictures chosen or dropped there open in the [Image tools](#image-tools).

**Cutting**

- The timeline shows the video's frames (a sound's waveform) under a ruler, with the cut's **start** and **end** handles to drag and a playhead. **Ctrl + wheel** or the zoom buttons zoom in on it, down to single frames.
- **Start** and **End** take exact times (`1:23.456`), and follow the handles both ways; **Length** shows what is left.
- **Fast (nearest key frame)** copies the file without encoding it again, so it is quick and loses nothing, but a video starts at the key frame at or before the start chosen (the studio says how far before). **Exact** encodes it again, at the very frame chosen. When another tool changes the picture, the cut is exact anyway.
- **Keys:** **Space** plays or pauses, **I** and **O** set the start and end at the playhead, **← →** step a frame (**Shift**: a second), **J K L** shuttle backwards, stop and forwards (faster each time), **Home End** go to the cut's start and end, **+ −** zoom. On a handle or the playhead, the arrows move it.

**Tools** (each opens and closes, shows a dot when it is changed, and has its own **Reset**)

- **Compress to a size**: 8 MB, 10 MB, **Discord** (25 MB), 50 MB, 100 MB, **WhatsApp** (16 MB, an H.264/AAC MP4 of at most 720p), **Email** (20 MB) or a size of your own. The bitrate is worked out from the length after the cut, leaving room for the sound and the file's own overhead; when it would be too low for the picture's size, the picture is made smaller (1080p, 720p, 480p, 360p) so it still looks clean. The estimate shows before exporting; if the file still comes out larger, it is encoded once more at a lower bitrate.
- **Crop and resize**: the shape (free, 16:9, 9:16 for Shorts, Reels and TikTok, 1:1, 4:5, 4:3), a crop box on the picture with handles and rule-of-thirds lines that snaps to the centre (hold **Alt** while dragging to stop that); the arrows move it (**Shift**: 10 pixels), **Alt** + the arrows resize it, or type its place and size. The output size: original, 1080p, 720p, 480p or your own width and height (keeping the shape or not). Sides are rounded to even pixels, as video codecs need.
- **Speed and direction**: 0.25× to 4× (the sound keeps its pitch), **Play backwards** (clips of up to 60 s and 1080p, which are held in memory while they are written), **Without sound**, turn left or right, mirror and upside down.
- **Sound**: **Loudness** set to −14 LUFS (streaming), −16 LUFS (podcasts), −23 LUFS (broadcast) or a peak of −1 dB, measured over the whole clip as streaming services do (ITU-R BS.1770), with a limiter so that nothing clips; **Trim silence** at the start and end (below a level, lasting at least so long), and in a sound file, removing long silences in the middle too; fades in and out.
- **Join clips**: **Add clips** (or drop files on the list) to play other videos or sounds after this one, joined into one file (up to 16). Each clip has its own **Start** and **End**; drag the clips to change their order, or on a clip **Alt + ↑ ↓** moves it, **↑ ↓ Home End** go from one to the next and **Delete** removes it (each also has **Move up**, **Move down** and **Remove** buttons). The picture size is the first clip's or the largest one's, and clips of another shape are fitted in with bars or fill it, cropped. When every clip has the same size, frame rate and codecs, they are copied without encoding them again (fast, nothing lost; each clip then starts at a key frame); otherwise they are encoded again, and the tool says why. The total length shows as you go.
- **Music**: **Choose music** (any sound file, or a video's sound) to **replace** the video's own sound or play **under it**, with a volume for each, looped to the video's length or cut where it ends, and faded out over the last seconds.
- **Make a GIF**: the cut (cropped, resized, sped up or backwards as the other tools say) as an animated GIF: 5 to 30 frames a second, 320, 480 or 640 pixels wide or a width of your own, played once, a few times or forever, 32 to 256 colours, with or without dithering. A quick, small preview plays as you change the settings, with the estimated size; **Make GIF** writes the real one (its real size shown, then **Save GIF**). A cut longer than 15 s or a GIF likely over 20 MB is warned about. Animated WebP isn't offered: browsers can't write one and there is no small, reliable encoder for it, so for a full-colour loop far smaller than a GIF the tool offers a short silent WebM instead. The GIF is written with [gifenc](https://github.com/mattdesl/gifenc) in a worker, so the page stays smooth.
- **Save frames**: **Save this frame** (or **S**) saves the frame at the playhead at full size as PNG, JPEG or WebP, **Copy** puts it on the clipboard; **Every (s)** saves a frame every few seconds of the cut, all in one ZIP; **Contact sheet** makes one picture of a grid of frames spread over the cut (columns, rows and width chosen), each with its time, under the file's name, size and length.
- Joining clips or adding music leaves out **Speed and direction**, **Compress to a size** and the **Sound** tool, which work on one file (the tools say so).

**Export**

- The format: keep the file's own, or MP4, WebM, MKV or MOV, or the sound only as M4A, MP3, Opus or WAV; the picture and sound codecs (only those this browser can encode are offered); the quality; the file name. A summary says what comes out, such as `1080p → 720p · 02:13 · ~24.6 MB`.
- **Export** runs in the download manager like a download (its progress here and there, **Cancel**), saved to Downloads under the file name given (the file's own at first). When it is done, the studio says its real size and offers **Show in the download manager**.
- In Firefox the same works where Firefox can encode the format chosen (WebCodecs, Firefox 130 and later); a format it can't encode says so.

### Image tools

Many pictures at once, on your computer: convert them, resize them, remove their metadata and rename them, then save them one by one or in one ZIP. Nothing is uploaded anywhere.

- **Opening**: the media downloader's header **⋯** → **Edit pictures in Image tools…** (the pictures download through the download manager, then open here together, in the list's order), pictures chosen or dropped on the [Media studio](#media-studio), or its link **Pictures? Convert, resize and rename many at once**; here, **Add pictures**, **Choose pictures** or drop them anywhere on the page (up to 500).
- **The pictures** show as a grid, each with its size and format before → after. The arrow keys go from one to the next, **Home End** to the first and last, **Delete** removes one (or its **×**), **E** (or its pencil button) opens it in the [photo editor](#photo-editor).
- **Format**: keep each one's own, or PNG, JPEG, WebP or AVIF (only what this browser can write is offered: Chrome writes no AVIF), with a quality for JPEG, WebP and AVIF.
- **Resize**: the original size, **Fit within** a width and height (keeping the shape), **Exact** (stretched to it) or a **Percent**; smaller pictures are never made larger unless you ask.
- **Metadata**: **Remove metadata** (on by default) draws each picture again without its EXIF data: the camera, the date and the GPS place. A photo is turned upright first, as its EXIF orientation says, so it doesn't end up on its side.
- **Rename** from a pattern of `{name}`, `{n}` (its number), `{date}`, `{width}x{height}` and `{site}` (where it was downloaded from), with the new names shown as you type; two that would be the same get a number.
- **Save** as **One ZIP** or **Separate files** in Downloads, with its progress and **Cancel**. The pictures are made a few at a time in workers, so a large batch keeps the page smooth.

### Photo editor

One picture, edited as in a compact Photopea: cropped, straightened, adjusted, painted on, written on, in layers, then saved. Everything happens on your computer: the picture is never uploaded anywhere.

**Opening a picture**

- On any page: right-click a picture → **Edit image**. It opens in a tab next to the page's.
- From the [media downloader](#media-downloader): a picture's, an SVG's or an icon's **⋯** → **Edit image**, or **Edit image** in the **Convert…** dialog with one picture ticked.
- From the [Image tools](#image-tools): a picture's pencil button or **E**, or the **Photo editor** link in its toolbar.
- In the editor itself: **Choose a picture** (**Ctrl+O**), drop a file anywhere on the page, paste one (**Ctrl+V**; with a picture already open, it comes in as a new layer), or a link under **Or open one from the web**.
- A picture from another site is fetched by the extension (with its page as the referrer, as the page itself would), then handed to the editor as a file, so it can always be edited and saved. A picture over 64 MB isn't opened; one of more than 50 million pixels is opened smaller.

**The canvas**

- **Ctrl + wheel** or a pinch zooms towards the pointer; **Ctrl+=** and **Ctrl+-** zoom in and out, **Ctrl+0** fits the picture, **Ctrl+1** shows it at 100%. **Space** + drag, the middle button or the **Hand** (**H**) move around it.
- A checkerboard shows what is transparent. **Rulers** (**Ctrl+R**) show the pixels along the sides. The status bar shows the pointer's pixel, the size, the zoom and how much memory the history holds.
- **Compare**: hold `\` to see the original, or turn on the split (the compare button) and drag where before turns into after.

**The picture** (the **Image** panel)

- **Crop** (**C**): free, 1:1, 4:3, 16:9, 3:2 or the original shape, each upright too, with rule-of-thirds lines; drag its handles, **Enter** applies it, **Esc** puts it back.
- **Rotate** 90° either way (**Ctrl+Shift+[** and **]**), **flip** across or upside down.
- **Straighten**: turn by any angle (−45° to 45°) to level a horizon, seen as you turn; **Apply** crops it to the largest rectangle with no empty corners, whose size shows beside the angle.
- **Resize**: width and height in pixels or a percent, keeping the shape or not, resampled smoothly. **Canvas size**: a larger or smaller canvas around the picture, placed by an anchor (one of nine), the new space transparent or the background colour.

**Adjust** (the **Adjust** panel)

- **Light**: exposure, brightness, contrast, highlights, shadows, gamma. **Colour**: temperature, tint, saturation, vibrance, hue. **Detail**: sharpen, blur, grain. **Effects**: vignette, black and white, sepia, invert, threshold, posterize.
- **Levels** (input and output black and white) and **Curves** (RGB, or red, green or blue alone: click to add a point, drag it, drag it off to remove it; from the keyboard **[ ]** choose a point, the arrows move it, **+** adds one, **Delete** removes it), over the picture's histogram. **Auto levels** stretches the picture's darkest and lightest tones to black and white.
- Every change shows at once and changes nothing until **Apply**; **Reset** (or a double-click on a slider) goes back. Each slider has its value beside it, to type in. The work is done on the graphics card (WebGL2), or in a worker where it isn't available, so a large picture stays smooth. With a selection, only what is inside it changes.

**Filters**: Vivid, Warm, Cool, Golden, Lush, Fade, Matte, Vintage, Crisp, Dramatic, Mono, Noir and Sepia, each shown on a small copy of your picture, with a **Strength**. They are made of the same adjustments, so **Apply** keeps them.

**Tools** (the bar on the side; each one's key is in its tooltip, and its options show above the picture)

- **Move** (**V**): drags the layer, or what is selected; the arrows nudge it (**Shift**: 10 pixels).
- **Select** (**M**): a rectangle or an ellipse. **Ctrl+A** selects all, **Ctrl+D** or **Esc** deselects, **Delete** deletes what is in it; **Fill the selection** and **Crop to the selection** are in its options.
- **Brush** (**B**) and **Eraser** (**E**): size (**[ ]**), hardness and opacity; **Shift**+click draws a straight line from the last point. **Clone stamp** (**S**): **Alt**+click where to copy from, then paint.
- **Fill** (**G**), with a tolerance; **Gradient** (**Shift+G**): linear or radial, from the foreground to the background colour or to transparent. **Eyedropper** (**I**): a click picks the foreground colour, **Alt**+click the background colour. **X** swaps the two colours, **D** makes them black and white.
- **Text** (**T**): click to write, double-click a text to change it, **Ctrl+Enter** or **Esc** finishes. Font, size, weight, italic, colour, outline, shadow and alignment.
- **Shapes** (**U**): rectangle, ellipse, line and arrow, outlined or filled; **Shift** keeps it square, or the line at 45°.
- **Hide details** (**R**): drag over names, numbers or faces in a screenshot to pixelate them, blur them or cover them with a solid colour.
- **Zoom** (**Z**): a click zooms in, **Alt**+click out.

**Layers**

- **New layer** (**Ctrl+Shift+N**), **Duplicate** (**Ctrl+J**), **Delete**, **Move up** and **Move down** (**Ctrl+]** and **Ctrl+[**), **Merge down** (**Ctrl+E**), **Flatten**; each layer's eye shows or hides it, a double-click renames it. Its **Opacity** and **Blend mode** (normal, multiply, screen, overlay, darken, lighten, colour dodge, colour burn, hard light, soft light, difference, exclusion, colour, luminosity).
- Text and shapes stay their own layers, still editable, until **Rasterise** turns them into pixels (painting on them or adjusting them asks for that first).

**History**

- **Undo** (**Ctrl+Z**) and **Redo** (**Ctrl+Y** or **Ctrl+Shift+Z**), their buttons naming the step. The **History** panel lists every step: click one to go back to it.
- It keeps up to 100 steps, within about a quarter of the computer's memory (between 128 MB and 768 MB), dropping the oldest steps first; the panel says how much it holds.

**Saving** (the **Save** panel)

- **PNG**, **JPEG** and **WebP** (with their quality), **AVIF** where the browser can write it (greyed out, saying why, where it can't), **ICO** (the sizes you tick, from 16 to 256 pixels) and **SVG** (the picture embedded in it as it is, not traced into shapes), through the same converter as the media downloader's **Convert…**.
- **Scale**: the size it is saved at, in percent. The file's size and dimensions are worked out as you choose.
- **Download** (**Ctrl+S**) saves it to Downloads under the picture's name; **Copy to the clipboard** (**Ctrl+Shift+C**) as a PNG.
- Saving leaves out the picture's metadata (the camera, the place and the date it was taken), as every browser export does.

**Kept through a refresh**: the picture and its layers are kept in the extension's own storage as you work. When the editor opens again, it offers to **Continue** where you left off or **Discard** it. A picture too large to keep (over 150 MB of layers) says so: download it to keep your work.

**Keys:** **?** lists every shortcut. The tools, the panels' tabs and each group of buttons are reached with the arrow keys, each one **Tab** stop. The editor follows the extension's theme and accent, and works right to left (the picture itself is never mirrored).

### Page tools

The **wrench** button beside the media downloader's opens a grid of tools for the page you opened Windowful tabs on: **QR code**, **Scan QR codes**, **Pick a colour**, **Page colours**, **Inspect fonts & styles**, **Measure**, **Screenshot**, **Hide elements**, **Edit page text**, **Page outline**, **Sticky note** and **Draw**; under them, **For developers**: **Responsive views**, **Live reload**, **Switch environment**, **Layout debugger**, **Site data**, **Page errors**, **Broken links**, **URL parameters**, **Accessibility check**, **Form filler**, [**Site CSS & JS**](#site-css--js) and [**Request rules**](#request-rules). The grid is as wide as the window allows (four tools a row in most), so every tool shows at once. Each tile says in a line what it does, and shows its [shortcut](#page-tools-shortcuts). **1**–**9** and **0** run the first ten, the arrows move between them all (**↓** to the tile under), **Esc** closes the grid. Each is also an action of the [command palette](#command-palette) and an item of the page's right-click menu **Page tools ▸**. The tools that work in the page (all but QR code and Page colours) need a web page: on the browser's own pages they are greyed out. Everything is worked out on your computer; nothing is sent anywhere (Broken links asks each link's own site whether it answers, as clicking it would).

#### Page tools shortcuts

Every page tool has a shortcut of its own, **Ctrl+Alt** with a letter (**⌃⌥** on a Mac), which starts it straight away on the page you are on, without opening Windowful tabs; it works too while Windowful tabs is open, on the page it was opened over. Each tile shows its shortcut.

| Key | Tool | Key | Tool |
|---|---|---|---|
| **Ctrl+Alt+Q** | QR code | **Ctrl+Alt+R** | Responsive views |
| **Ctrl+Alt+Shift+Q** | Scan QR codes | **Ctrl+Alt+W** | Live reload |
| **Ctrl+Alt+C** | Pick a colour | **Ctrl+Alt+N** | Switch environment |
| **Ctrl+Alt+Shift+C** | Page colours | **Ctrl+Alt+G** | Layout debugger |
| **Ctrl+Alt+I** | Inspect fonts & styles | **Ctrl+Alt+K** | Site data |
| **Ctrl+Alt+M** | Measure | **Ctrl+Alt+J** | Page errors |
| **Ctrl+Alt+S** | Screenshot | **Ctrl+Alt+B** | Broken links |
| **Ctrl+Alt+H** | Hide elements | **Ctrl+Alt+U** | URL parameters |
| **Ctrl+Alt+E** | Edit page text | **Ctrl+Alt+O** | Page outline |
| **Ctrl+Alt+P** | Sticky note | **Ctrl+Alt+Y** | Accessibility check |
| **Ctrl+Alt+Shift+P** | Hide or show sticky notes | **Ctrl+Alt+F** | Form filler |
| **Ctrl+Alt+A** | Draw | **Ctrl+Alt+V** | Site CSS & JS |
| | | **Ctrl+Alt+X** | Request rules |

The letters are the keys' places on the keyboard, so they work in any keyboard layout (on a German keyboard **Ctrl+Alt+Y** is the key marked Z). On Windows, with a layout that has an **AltGr** key (Greek, German, Polish…), Ctrl+Alt is AltGr, and the shortcuts work with it too; in a text field, an AltGr key that types a character of its own there (€, @, ń) types it instead. They never act while you type in a page's field or editor. Settings → Shortcuts → **Page tools** changes them (click one, then press the new keys; **Backspace** removes it) or restores the defaults; turning off **Shortcuts on web pages** turns these off too.

#### Moving the panels

Every panel that floats over a page or over Windowful tabs can be moved where it is out of your way: the page tools' toolbar and cards, the **Hide elements** panel, the in-page **Switch environment**, **Accessibility check**, **Form filler**, **Site CSS & JS**, Draw's style panel, the download notices, the update notice and the switcher's dialogs (Switch environment, Bookmark, What’s new, the update’s progress and the rest), and the dialogs of the Request rules, download manager and photo editor pages.

- Drag it by its header or by its grip (the six dots, named **Move**), with the mouse, a pen or a finger; the buttons in the header still work as before.
- From the keyboard, with the grip focused, the arrows move it 10 pixels (**Shift**: 50), and **Home** puts it back.
- A double-click on the grip puts it back too.
- It always stays inside the window, also when the window gets smaller, and each kind of panel opens where you last put it (right to left too: it keeps its distance from the nearer side). Where they were put is kept on this device only, not in backups.
- A modal dialog still keeps the keyboard and its dimmed backdrop; only its box moves. Menus that open from a button, tooltips, short messages and the views that fill Windowful tabs (Settings, Backup & Restore, the archive) don't move.

**QR codes**

- **QR code** makes a code for the page's address, drawn as you type: edit the text, or switch to **Wi-Fi** (a network: the name, password, security and whether it is hidden, which phones offer to join) or **Contact** (a vCard, which phones offer to save). Right-click a link for **QR code for this link**, or selected text for **QR code for this text**.
- Choose the error correction (**L**, **M**, **Q**, **H**: how much of the code may be lost and still read), the size (128 to 2048 pixels), the colours (a warning shows when they are too alike, or light on dark, which some scanners can't read) and **Site icon in the middle** (which takes error correction H). Under it: its version, size and length, or a note when the text is too long for a QR code.
- **Copy text**, **Copy image**, **Download PNG** and **Download SVG** (sharp at any size).
- Its **Scan** tab reads the codes in a picture: drop it on the dialog, paste it (**Ctrl+V**) or **Choose a picture**. **Scan this page** reads every code on the visible part of the page and marks each one on the page, numbered. Right-click a picture for **Scan QR code**.
- Each code found says what it is (a link, a Wi-Fi network, a contact, text). A link shows its whole address with its site in bold before you open it, as a code may lead somewhere other than it seems; a network offers its password to copy. **Copy** copies the text.

**Colours**

- **Pick a colour** covers the page with a magnifier that follows the pointer, pixel by pixel on a grid, with the colour under it in HEX. **← → ↑ ↓** move it by a pixel (**Shift**: 10), a click or **Enter** picks, **Esc** cancels. In Chrome, the dropper button beside the tools uses the browser's own picker, which reaches beyond the page.
- A picked colour is copied as HEX, and the **Page colours** dialog opens on it: HEX, RGB, HSL, OKLCH and a CSS variable named after it, each copied with one click; **Copy as** gives it for SCSS, Tailwind, Swift, Android and others. Its contrast on white and on black shows with WCAG **AA**, **AAA** and **AA large text** marks. Type a colour (`#3b82f6`, `rgb(…)`, `hsl(…)`) or choose one with the browser's colour chooser.
- **Recent colours** keeps the last 24 colours you picked, on this device (**Clear** forgets them; colours picked in a private window aren't kept). **Page colours** shows the colours the page uses most, the most used first: click one to see it.

**Inspect and measure**

- **Inspect fonts & styles**: hover anything on the page to see its font (the one actually shown, where it can tell, and the rest of the list), size, weight, line height, letter spacing, colour and background (with swatches), its size and its CSS selector, its margin and padding shaded on the page and its box model (margin, border, padding and content, in pixels, one inside the other) drawn in the panel, as in the browser's developer tools. A click pins it (another click lets go); **C** copies its styles as CSS.
- **Measure**: drag to draw a ruler, its width and height shown as it grows; guides follow the pointer. **← → ↑ ↓** move the ruler by a pixel (**Shift**: 10), with **Ctrl** they make it bigger or smaller. Point at one element, then hold **Alt** over another to see the distances between them.
- A small toolbar at the top switches between **Inspect**, **Measure**, **Colour**, **Screenshot**, **Hide** and **Edit text**. Drag it by its grip to put it where it is out of your way; it stays there the next time (see [Moving the panels](#moving-the-panels)). **Esc** closes it all and leaves the page as it was.

**Screenshots, hiding and editing**

- **Screenshot**: drag over an area, click an element (its size shows as you point at it), press **Enter** for the visible page or **F** for the whole page, top to bottom (taken a screen at a time and joined, with its progress shown; a page too long for one picture is cut at its top part). A preview opens with its size: **Download PNG** (**Ctrl+S**, saved in your downloads folder as `screenshot-site-date-time.png`), **Copy image** (**Ctrl+C**) or **New screenshot**.
- **Hide elements**: point at anything (an ad, a cookie banner, a pop-up, a sticky header) and click to hide it. **↑** and **↓** pick the element around the one pointed at or inside it before you click; **Delete** hides it from the keyboard. The **Hide** button's tooltip lists these keys. The toolbar counts what is hidden: **Undo** (**Ctrl+Z**) brings back the last one, **Show all again** every one.
  - **They stay hidden after a reload**, and every time you come back: each one is remembered by a selector worked out for it (its id, test id, label, name or classes, leaving out the ones that look generated, and else its place in the page), and hidden as CSS as the page loads, so it never flashes, and one the page adds later is hidden as it comes. **Keep them hidden on** chooses **This site** (the default: every page of the site) or **This page only** (its address without the `#part`).
  - **Undo** and **Show all again** forget them too. Turn off **Keep hidden after reload** in the panel to hide them only until the page reloads, as before; the choice is remembered.
  - [Site CSS & JS](#site-css--js) lists them under **Hidden elements**, to change or take back.
- **Edit page text**: every text on the page becomes editable, to try out wording or tidy a page before printing or a screenshot. The changes stay until the page reloads; **Esc** stops editing.

**Page outline**

- **Page outline** shows how the page is built: its words and reading time, how many headings, links and images it has, and the images with no alt text (marked when there are any). Under them, its headings as a nested list (**H1**–**H6**), a heading that skips a level marked **!** (as accessibility checkers do). Click one, or move with the arrows and press **Enter**, to scroll the page to it and flash it. **Copy as Markdown** copies the outline as a nested list.
- **Search and sharing** checks what search engines and shared links see: the title and description (with their length, best 30–60 and 70–160 characters), the canonical link, the language, the viewport, the robots directives (a warning on `noindex`) and the link preview (og:title and og:image), each marked good, a warning or missing.

**Sticky notes**

- **Sticky note** (**Ctrl+Alt+P**, or the page's right-click menu **Page tools ▸ Sticky note**, which puts it where you clicked) sticks a note on the page, ready to write in. It is kept for that page (its address without the `#part`) and is there again whenever you open it, in any tab, after a restart too; what you write is saved as you type. Up to 50 notes a page, in seven colours.
- They look like paper: seven soft colours that read well on light and dark pages, a strip of tape, a gently curled corner, and a shadow that lifts while you drag one. Its top bar shows when it was last changed (**Today 12:30**, **Yesterday**, or the date) and its tools when you point at it or move to it.
- **Light formatting**, still plain text: a line starting with `- [ ] ` or `- [x] ` shows as a checkbox you can tick (the text changes with it), and web addresses are links. Click the text to edit it as it is written.
- A note grows with what you write in it (up to a point, then it scrolls), until you resize it by hand. The one you click or move to comes to the front of the others, and stays there.
- Drag its top bar to move it, its corner to resize it. From the keyboard: **Tab** to its handle, then the arrows move it (**Shift**: further), **Enter** goes to its text, **Esc** back to the handle, **Delete** deletes it, **Ctrl+D** duplicates it and **Ctrl+C** copies its text. The colours are a row of their own (the palette button; **← →** choose); the other buttons duplicate it, copy its text, fold it into a small bubble that keeps its place (pointing at the bubble shows its first words; click it to open it again) and delete it, with **Undo**. A new note left empty goes away by itself.
- **Hide or show sticky notes** (**Ctrl+Alt+Shift+P**, or right-click ▸ **Page tools ▸ Hide or show sticky notes**) puts the page's notes away, and remembers it for that page until you show them again (the same key, **Show** on its message, a new note, or going to one from Windowful tabs).
- **It stays where you put it.** A note is stuck to the part of the page under its corner, so it moves with it when the page changes above it (a banner comes in, an image loads, text is added) and keeps its place in it when the window is resized. When that part is gone or says something else, it keeps its place on the page instead: as far from the left, or from the right if it was on the right. It never goes off the page, never makes the page wider or longer, and never covers the page's own scroll bars; a note stuck to a part that scrolls inside the page hides while that part is scrolled away.
- **In Windowful tabs**, the cards of pages with notes show how many, and **Sticky notes** in the menu (☰), the command palette's **Open sticky notes**, or a card's note mark opens all your notes, grouped by page, on paper of their colour. **Search** them by their text and pages, and show only some **colours**. Click a page to open it (its tab if it is open), a note to go to it on its page (scrolled to it and flashed, shown again if the page's notes are hidden); **↑ ↓** move between them and **Enter** opens one. **Copy** copies a note's text; the bin deletes it (**Undo** brings it back).
- The notes are drawn apart from the page (it can't see or change them, and its styles don't reach them), only while the page has some, and are not printed. They aren't kept in private windows, and are part of [Backup & Restore](#backup--restore).

**Draw**

- **Draw** (**Ctrl+Alt+A**, or right-click ▸ **Page tools ▸ Draw**) turns the page into a sheet to draw on, with a toolbar at the top and the style of what you draw beside it. Drag the toolbar by its grip to move it (or press the arrows on the grip). **Done** or **Esc** stops drawing: the drawings stay on the page, out of the way of its clicks, and are there again whenever you open it, in any tab, after a restart too.
- **Tools**, each with a key while you draw (shown when you point at it): **Select** (**V**), **Pen** (**P**: smooth, following a pen's pressure, or a pencil), **Highlighter** (**H**: wide and see-through, the page's text reads through it, and a stroke never darkens where it crosses itself), **Eraser** (**E**: takes away what it touches), **Line** (**L**), **Arrow** (**A**), **Rectangle** (**R**), **Ellipse** (**O**), **Text** (**T**) and **Picture** (**I**: choose a file, or paste or drop a picture on the page). Hold **Shift** for straight lines, squares and circles. The arrows move between the tools.
- **Style**, for the tool and for what is selected (it changes as you choose): the colour (ten, or any with the rainbow one), the fill of rectangles and ellipses (none, or a colour) and its pattern (solid, hatched, cross-hatched or dotted), the size (a slider and three presets), the line style (solid, dashed or dotted), the corners of rectangles, the font of texts, and the opacity of anything, pictures too.
- **Select** what you drew: click it, **Shift**-click for more, or drag a box around them; **Tab** goes from one to the next. Drag them to move them, or the arrows (**Shift**: 10 pixels); drag a handle to resize (**Shift** keeps the shape; pictures keep theirs). **Delete** deletes, **Ctrl+C** / **Ctrl+V** copy and paste, **Ctrl+D** duplicates, and the panel's buttons bring forward or send back. A double click on a text edits it.
- **Rotate** anything (strokes, shapes, texts and pictures, one or several at once): drag the round handle above the selection, with its angle shown beside the pointer as it turns; **Shift** turns it in 15° steps. **,** and **.** turn it by 15° (**Shift**: 1°), and the panel shows its angle with **Rotate left**, **Rotate right** and **Straighten** (back to 0°). A turned drawing still resizes along its own sides, snaps into line and is selected where it is. A lone line or arrow has its round handle beside its middle and turns about it (its ends can still be dragged one by one); the panel shows the way it points, and **Straighten** lays it level or upright, whichever is nearer.
- **Crop** a picture: double-click it (or select it and press **Enter**, or **Crop** in the panel). The part cut away is dimmed: drag the handles to crop, or inside to move what is kept; **Enter** or **Apply** keeps it, **Esc** or **Cancel** leaves it as it was. Nothing is lost: crop it again to get any of it back, or **Reset crop** to show it whole. Cropping works on turned and see-through pictures too.
- **They snap into line.** Moved or resized near another drawing, an edge, a middle or a corner jumps to line up with that one's (its top, bottom, sides, middles and nine points), or with the middle of the window, and pink guides show what lines up. Hold **Alt** to place it freely.
- **Undo** (**Ctrl+Z**) and **Redo** (**Ctrl+Shift+Z** or **Ctrl+Y**) go back and forth through every change. **Clear page** takes everything away, with **Undo** on its message; **Hide drawings** puts the page's drawings away until you draw there again.
- **They stay where you put them**, as sticky notes do: each drawing is stuck to the part of the page under it, moves with it when the page changes above it, and keeps its place when the window is resized; it never makes the page wider or longer.
- **In Windowful tabs**, the cards of pages with drawings show how many objects they have, and **Drawings** in the menu (☰), the command palette's **Open drawings**, or a card's drawing mark lists every page you drew on, newest first, each with a small picture of its drawings (inserted pictures shown as they are, cropped, turned and see-through; drawn as you scroll to them), its title, site, how many objects and when you last drew there (and whether they are hidden on it). **Search** them by title or address. Click a page (or **Enter**) to open it, its tab if it is open, with its drawings shown; **↑ ↓**, **Home** and **End** move between them. The bin (or **Delete**) deletes a page's drawings: **Undo** on its message (or **Ctrl+Z**) brings them back.
- Pictures are made smaller when they are large, to keep them light: to the largest side chosen in Settings → Storage (2048 px unless you change it), as WebP or JPEG (PNG when they have see-through parts and that comes out smaller), saying how big they are now (one that is still too big says so). Up to 500 drawings a page. A drawing that can’t be saved (the storage full) says so, and stays on the page. They are drawn apart from the page, are not printed, aren't kept in private windows, and are part of [Backup & Restore](#backup--restore).

**For developers**

- **Responsive views** opens the page in a tab of its own at several screen sizes side by side (small phone, phone, large phone, tablet, laptop, desktop, wide screen, or a size you type), each as wide and tall as that screen so the page's own media queries apply, drawn smaller to fit (**Zoom**: fit or a percentage). Each view can be turned sideways, reloaded, opened in a tab or removed; **Reload all** reloads them together, and another address can be typed at the top. The sizes you choose are kept. Sites that refuse to be shown in frames are let while the page is open, in its tab only. It changes the size only: not the pixel density, touch or the browser's user agent, and each view goes its own way when you click a link in it.
- **Live reload** reloads the page by itself while you work on it. **When its files change**: the page, its style sheets and scripts (of its own site) are read every second; a changed style sheet is swapped in place, keeping the scroll and what is typed, anything else reloads the page. **On a timer**: every 2 seconds to 5 minutes, for pages whose files can't be read (and files on your computer). A small pill in the corner of the page says it is on, with its own **Stop**; it keeps going as the page reloads, until you stop it or leave the site. The dialog lists every tab it is on, with **Go to**, **Stop** and **Stop all**.
- **Switch environment** opens the page at another address its site runs at (local, dev, staging, production…), keeping the rest of its address: `http://localhost:3000/cart?id=7` becomes `https://shop.example/cart?id=7`. Group the addresses into a set once (**Add this site** starts one from the page and the open tabs that look like the same site elsewhere; `localhost:3000` may be typed without `http://`); each is labelled by its host (Local, Staging, Production…) unless you name it. Then a click opens the page there in its tab, **Shift**+click or **+** in a new tab beside it, **1**–**9** from the keyboard, **Open the other … in tabs** all at once.
  - **On the page itself**: its shortcut (**Ctrl+Alt+N**), the command palette or the right-click menu, used while Windowful tabs is not open, show a small switcher in a corner of the page instead of opening Windowful tabs: the site's addresses, the one you are on marked, each with **Open in a new tab**. **↑ ↓** move, **Enter** opens, **Esc** closes it (back to the page). **Manage environments…** opens the full dialog in Windowful tabs; a site in no set says so, with the same link. While Windowful tabs is open, the dialog shows over it, as before.
- **Layout debugger** outlines every box on the page, coloured by how deep it is, and marks in red what is wider than the screen (what makes a page scroll sideways on a phone), with by how much; **N** goes to the next one. **G** lays a column grid over the page (columns, gutter and maximum width, kept for next time), **O** turns the outlines off and on. The page can still be clicked, scrolled and typed in; **Esc** takes it all off.
- **Site data** shows what the page's site keeps in your browser, without opening DevTools: its **Cookies** (with their domain, path, size, expiry and **HttpOnly**, **Secure** and **SameSite** flags), **Local storage**, **Session storage** and **Other** (IndexedDB databases, cache storage and service workers), each chip saying how many, with how much room the site takes of what it may. Filter by name or value; edit a value in place (**Ctrl+Enter** saves), delete one, or add a storage item. **Copy as JSON** copies it all, **Clear site data** (it asks first) clears the site's cookies, storage, databases, caches and service workers in every tab of it, signing you out where you were signed in.
- **Page errors** gathers the errors of your tabs as they happen: script errors, unhandled promise rejections, `console.error`, failed requests (4xx and 5xx answers, network failures) and what the Content Security Policy blocks. It is off until you turn on **Collect errors from every tab**; then each tab's errors are listed under it (the same error again counts up, **×3**), with where it happened, its stack and a filter by kind. **Copy** an error or **Copy as JSON** all of them for a bug report; **Reload the tab** to see what happens while it loads; **Clear** a tab's or **Clear all**. A tab's errors are kept until it loads another page or closes, and only for this browser session.
- **Broken links** checks every link and image on the page, a few at a time, with its progress: **Broken** (404, 500, no answer, timed out, not a valid address, an image that didn't load, a `#part` the page doesn't have), **Restricted** (asks to sign in, refused, too many requests), **Redirected** (with where to) and **Working**. Each one: **Show on the page** (scrolls to it and flashes it), open it or copy its address; **Show the broken ones on the page** outlines them all; **Copy the list** copies the ones not working, for a report. The links are asked for without your cookies, a `HEAD` request first (a page that refuses it: `GET`), 10 seconds at most each.
- **URL parameters** lists the page's address parameters a row each, to edit, untick (left out, but kept in the list), add, remove, **Sort A–Z** or **Remove all**, and its fragment (after `#`); the new address shows as you type, to **Copy**, **Open in a new tab**, **Apply** (**Enter**) in this tab, or **Apply to all tabs of this site** (each tab keeps its own path, the parameters you changed set on it: `debug=true` on every tab at once).

**Accessibility check**

- **Accessibility check** (**Ctrl+Alt+Y**, or right-click ▸ **Page tools ▸ Accessibility check**) checks the page against every WCAG 2.0, 2.1 and 2.2 success criterion that can be tested automatically (levels A, AA and AAA) and common best practices, with [axe-core](https://github.com/dequelabs/axe-core) (the engine behind most accessibility checkers, all its rules, the experimental ones included) and with checks of its own for what axe-core can't test (the keyboard, focus, dialogs, moving content), and lists what it finds in a panel beside the page. It looks at the page as it is now (after you signed in, opened a menu or filled a form), on your computer.
- **What it finds**: images without alternative text (an `alt=""` image counts as decoration and is left alone), buttons, links and form fields without a name or label, text too close in colour to its background (with the ratio it has and the one it needs: 4.5:1, 3:1 for large text), headings that skip a level or a page without an `h1`, a page without a language or a title, ARIA roles and attributes that are wrong or point at ids used twice, a positive `tabindex`, focusable elements hidden from screen readers, content outside landmarks and no way to skip to it, zooming turned off by the viewport, media that plays sound by itself, and about 80 more of axe-core's rules.
- **Where each finding comes from**: every rule names the guidelines it is checked against, so you can look the source up and verify it:
  - the WCAG success criterion, with its number, its official name, its level and the WCAG versions that have it (**SC 2.4.11 Focus Not Obscured (Minimum) · AA · WCAG 2.2**; 4.1.1 Parsing is marked obsolete in 2.2);
  - the other standards it maps to: **Section 508** (US, WCAG 2.0 A and AA), **EN 301 549** (EU, clause 9: WCAG 2.1 A and AA; the 2.2 criteria as its coming version), the US **Trusted Tester** tests, France's **RGAA**, W3C's **ACT rules**, **WAI-ARIA**, or **Best practice** (not required by a standard) and **Experimental** (a rule still being tried out);
  - links to the sources: the W3C's **Understanding** page of the criterion, **How to meet** it (the quick reference), its sufficient **Techniques**, the **ACT rule**, the **APG pattern** (the WAI-ARIA Authoring Practices for widgets such as dialogs and carousels) and axe-core's page about the rule.
  - WCAG 3 is a working draft without success criteria to conform to: nothing is checked against it.
- **Conformance target** (WCAG 2.0, 2.1 or 2.2 at A, AA or AAA; **WCAG 2.2 AA** by default, remembered): what it asks for is an **Error** or a **Warning** (what breaks the page for someone, and what may), what lies outside it (an AAA criterion for an AA target, best practices) a **Notice**, marked **Outside the target**. What the check couldn't decide by itself (text over an image, a carousel, a dialog's Esc key) is listed apart as **Review**, with what to look at by hand. The common rules are explained in your language, the others in axe-core's English; the criteria's names stay as the W3C wrote them.
- **The panel**: a **score** (0–100: the rules the page passes, weighed by how much they matter), the count of each severity (they filter the list: click one or more), a line per WCAG principle (**Perceivable**, **Operable**, **Understandable**, **Robust**: failed, to review, passed) and filters by **standard**, **level**, rule and a **search** (by rule, selector or HTML). **Group by** **Rule**, **Criterion** (each success criterion with its findings) or **Element** (each element with everything found on it). Open a group to see why it matters, how to fix it and its sources; each finding has its HTML (as text) and a CSS selector to **Copy**, and **Show on the page** scrolls to it and flashes it. **Success criteria** at the end lists each criterion of the target as **Failed**, **Needs review** or **Passed**, and the ones no tool can check, to test by hand. **Limits of this check** says what was left out (frames, a very large page, a check that ran out of time).
- **The report**: **Copy report** or **Download report** as **Markdown** (for an issue or a pull request), **JSON** (as data) or **CSV** (for a spreadsheet), with what the list shows: each finding's criteria, standards and source links. **Re-run** checks again after you change the page; the dock button moves the panel to the other side.
- **Its own checks**, run in the page after axe-core's, each a few seconds at most, leaving the page as it was (focus, scroll, styles):
  - **Keyboard** (SC 2.1.1, 2.1.2, 2.4.3): what looks clickable (an `onclick`, a button role, a pointer cursor) but the Tab key can't reach, and keyboard traps (focus pulled back, or the Tab key cancelled).
  - **Focus** (SC 2.4.7, 2.4.11, 2.4.12, 2.4.13, 1.4.11): it focuses everything in the tab order in turn and flags what shows no focus indicator, an indicator with too little contrast (3:1) or thinner than 2 pixels, and a focused element covered by a sticky header, footer or banner.
  - **Dialogs** (SC 2.1.2, 2.4.3, 4.1.2, the APG dialog pattern): an open modal dialog must have a name, hold focus, keep Tab and Shift+Tab inside it and leave the page behind it inert or hidden from screen readers; whether Esc closes it and focus goes back to what opened it is left for you to check (that takes closing it).
  - **Moving content** (SC 2.2.2, 2.4.1, 2.3.3, 4.1.2): carousels (Swiper, Slick, Splide, Glide, Keen, Owl, Flickity, Embla, Tiny Slider, bxSlider, Bootstrap and `aria-roledescription="carousel"`), `<marquee>`, autoplaying video and endless animations that move by themselves for more than 5 seconds without a pause button, a live region announcing every slide, a carousel's tab stops to skip, and animation that ignores `prefers-reduced-motion`.
  - **Skip links** (SC 2.4.1): no skip link while many tab stops come before the main content, one whose target is missing or hidden, one that doesn't show when focused.
  - **Colours** (SC 1.4.11): form fields and controls whose border is too close to the background (3:1), next to axe-core's text contrast (1.4.3, 1.4.6) and links told apart only by colour (1.4.1).
  - **Target size** (SC 2.5.5, AAA): buttons and links smaller than 44 × 44 pixels, next to axe-core's 24 × 24 one (2.5.8, AA).
  - **Text spacing and reflow** (SC 1.4.12, 1.4.10, 1.4.4): it applies WCAG's wider line, word and letter spacing for a moment and flags text that gets cut off; reflow and zoom are left to check by hand, with how (and a warning when the page already scrolls sideways).
  - **Autocomplete** (SC 1.3.5): fields asking for a name, an email, a phone number, an address, a birthday, a card or a sign-in without the matching `autocomplete`.
  - What they can't know: listeners a script added (only handler attributes, roles and the pointer cursor show that something is clickable), hover states, and frames from other sites (named in the limits: check a frame's page on its own). A very large page is checked up to a limit, said so too.
- **Colour vision preview** shows the page as people with **protanopia**, **deuteranopia** or **tritanopia** (no red, green or blue cones) or **achromatopsia** (no colour) see it, while chosen, to spot what only colour tells apart; closing the check takes it away.
- **On the page**, each element found is outlined in its severity's colour with a badge saying how many findings it has (click it to open them); pointing at a finding in the list lights its element up.
- **Tab order** numbers everything the keyboard reaches, in the order **Tab** goes through it, joined by a line, and flags in orange where the order jumps back up or against the reading direction (and a positive `tabindex`), and in red what shows no focus indicator when focused (as far as can be told: it focuses each one and compares how it looks). They are listed as findings too.
- **From the keyboard**: **↑ ↓** move through the list, **→ ←** open and close a group or a finding, **Home** / **End**, **Enter** shows a finding on the page, **Esc** empties the search, then closes the check (as does the shortcut again).
- It never slows the page down: the rules run a few at a time while the page stays responsive, with their progress shown, and stop when you close it; nothing runs while it is closed, and axe-core is put in the page only when you open it. The panel and the marks are drawn apart from the page (it can't see or change them, and they don't move its layout).

**Form filler**

- **Form filler** (**Ctrl+Alt+F**, or right-click ▸ **Page tools ▸ Form filler**) fills the page’s forms with realistic made-up data, to try out a sign-up, a checkout or a contact form without typing it all again each time. It opens a panel beside the page and fills right away (untick **Options ▸ Fill as soon as the tool opens** to fill only when you ask): every field is flashed as it is filled, and a note says how many (**Filled 12 fields**). **Fill** fills again with new data, **Clear** empties the fields.
- **Each field gets what it asks for**, from its `autocomplete` first (`given-name`, `family-name`, `email`, `tel`, `street-address`, `postal-code`, `country`, `cc-number`, `cc-exp`, `bday`, `organization`, `username`, `new-password`…), then its type (an email, a phone number, an address, a number between its `min` and `max` and on its `step`, a date, time, month or week in its range, a colour), then its name, id, label, placeholder or `aria-label`, or the text just before it (as in forms laid out in a grid or a table with no labels), in English, Greek, German, French, Spanish and Italian (`vorname`, `όνομα`, `prénom`, `código postal`…), and keeps to its `pattern`, `minlength` and `maxlength` (dropping a number’s spaces and dashes when the field is too short for them). Besides names, addresses, phones and emails it knows titles (Mr, Dr…), middle initials, full names, job titles, work and fax numbers, sex, age, birthplace, income, social security and other national identity numbers, driving licences, IBANs and BICs, card issuers and card types; a date of birth or a card’s expiry split into day, month and year lists is filled in each, and a list of card types gets the card’s brand.
- **Lots of variety**: the names, streets, cities, regions, postcodes, companies, job titles and colours come from [Faker](https://fakerjs.dev), in each country’s own language and forms (a Greek woman’s family name, a German street’s number), so each fill is a different person. Their details agree with one another: the email is made of their name, the age of their birthday, the card type of the card. Card numbers are random numbers of a real card brand (Visa, Mastercard, American Express, Discover, Diners Club, JCB) that pass the Luhn check, with an expiry to come; identity numbers follow their country’s format with the right check digits (a US SSN in the 9xx range kept for examples, a British NI number starting QQ). None belongs to anyone. A password and its confirmation get the same value, a list gets one of its real options (not "Choose…"), a group of radio buttons one of them, required checkboxes are ticked (the others at random) and text areas get a sentence or two.
- **What is left alone**: hidden, read-only and disabled fields, file and search fields, rich text editors, and the honeypots sites set for bots (a field hidden off screen or from screen readers, or named like `website_hp`), so the form isn’t taken for spam.
- **Frameworks notice it**: each value is set the way typing sets it, with the `input` and `change` events, so React, Vue, Angular and Svelte forms take it into their state and validate it. Fields in open shadow roots and in frames of the same site are filled too; frames of other sites can’t be, and the note says how many were skipped.
- **Fields to fill**: the whole page, or one of its forms (the one you were typing in is chosen when the panel opens).
- **Invalid values** fills each field with something its rules refuse (too short, an email without its `@`, a number out of range, a date outside its range), to try out the form’s validation messages.
- **Options**: **Data from** chooses the country the names, addresses, postcodes and phone numbers come from (the United States, the United Kingdom, Greece, Germany, France, Spain or Italy), following the page’s language unless you choose; **Seed** fills the same values every time it is the same (empty: new ones each time).
- **Saved sets**: fill a form as you need it (by hand or with the tool), then **Save these values as…** keeps them under a name (“Valid checkout”, “Long names”, “Edge cases”) for that page, or with **Every page of this site** for the whole site. A click on a set fills the page’s fields with it again, after a reload or another day too, each found by its name, id, `autocomplete` or label even when the page has drawn its form again. Give a set a **Key** (**1**–**9**): with the Form filler open, that digit fills it (so **Ctrl+Alt+F**, then **1**). The pencil edits a set: its name, key, pages (a path, where `*` stands for any part) and its values, in a table of fields where one can be changed or removed; it can also be duplicated, and deleted with **Undo**. Passwords are kept in a set only when you tick **Include passwords** (they are stored unencrypted, so use it for test passwords only). Nothing is saved in a private window. Up to 500 sets, kept on this device and part of [Backup & Restore](#backup--restore).
- The [command palette](#command-palette) has **Fill form**, **Fill form with invalid values**, **Clear form** and **Fill form with “…”** for each of the page’s saved sets.
- **From the keyboard**: **Tab** goes through the panel, **↑ ↓** move through the saved sets (**← →** to their buttons), **Delete** deletes one, a digit fills the set with that key, **Esc** goes back, then closes the panel (as does the shortcut again). The panel is drawn apart from the page (it can’t see or change it), and nothing is sent anywhere.

### Site CSS & JS

Your own styles and scripts for the sites you choose, applied every time their pages load: hide a site’s distractions, give it a dark theme or a bigger font, or add the button it lacks.

- **Open it on a page** with **Ctrl+Alt+V** (or the [page tools](#page-tools), right-click ▸ **Page tools ▸ Site CSS & JS**, or the [command palette](#command-palette)). A panel beside the page lists the rules that apply there, each with its switch; **New rule** starts one for the site.
- **A rule** has a name, an on/off switch, CSS, JavaScript or both, and where it applies:
  - **Site** (the default): every page of the site you are on (`https://example.com`);
  - **Page**: only that exact address;
  - **Match pattern**: the browser’s patterns, like `https://*.example.com/app/*`;
  - **Regular expression**: any address it matches, like `^https://example\.com/(docs|blog)/`.
  
  Under it, **Matches this page** or **Doesn’t match this page** says at once whether it applies where you are, and **Try a link** tests any other address.
- **CSS** goes in as the page loads, before it is first shown, so the page never flashes its old look. While you edit, **Live preview** restyles the page as you type; **Discard** puts it back as it was. Turning a rule off takes its CSS off the open pages at once, without reloading them.
- **JavaScript** runs on every page the rule applies to, **before the page loads**, **when its content is ready** or **once it has loaded** (the default), and in **an isolated world** (the default, safer: it sees and changes the page, but not its variables, and the page can’t see yours) or in **the page’s world** (shares its variables and functions). **Run now** runs what is in the editor on the page at once, without saving or reloading (in Firefox and Chrome before 135, the page has to be reloaded). An error the script throws is shown in the editor and in the rules’ list, with its line.
- **The editor** colours the code, numbers its lines and marks syntax errors as you type (the line and what is wrong; JavaScript is checked by [Acorn](https://github.com/acornjs/acorn), never run to find out). **Tab** / **Shift+Tab** indent, brackets and quotes close themselves, **Ctrl+/** comments lines in or out, **Ctrl+F** finds, **Ctrl+S** saves. The code is always written left to right, in a language that reads right to left too.
- **All rules**: the **Site CSS & JS** item of the menu (☰), **Site CSS & JS rules…** in the command palette or **Settings → Behaviour → Manage Site CSS & JS** open a page with every rule, grouped by site: search them, turn them on or off, edit one (it opens on its site), duplicate it, delete it (with **Undo**), or export it as a `.json` file and import such a file. Rules apply in the order shown: drag one, or use **Move up** / **Move down** (**Alt+↑** / **Alt+↓**). **↑ ↓**, **Home** and **End** move through the list, **Space** turns a rule on or off, **Enter** edits it, **Delete** deletes it.
- **Hidden elements**: under the rules, the panel lists what you hid on this site with [Hide elements](#page-tools) and keep hidden: each with what it was (its tag and a few words of its text), its selector, when you hid it and whether it applies to the site or one page. Turn one off for a while, **Edit selector** (a selector this page can't use is refused), **Remove** it, or **Remove all for this site**. One that matches nothing on the page you are on says **Not found on this page**, and nothing else happens.
- **On the cards:** in Windowful tabs, the card of a tab whose page a rule that is on applies to shows a small **{ }** mark with how many rules apply there (its [Request rules](#request-rules) for that site or tab, and the elements kept hidden there, count too), so a page that looks or behaves differently says why. Its tooltip says what kinds (“Rules on this page: 2 CSS rules and 1 JS rule”). When a rule’s script failed on a page, the mark turns red with a dot, and the tooltip names the rule, the line and the error. Click it to open Site CSS & JS on that page, its tab in front (a page it can’t open on, such as a sleeping tab: the page of every rule; a page only Request rules apply to: Request rules for its tab).
- **Scripts need your permission.** CSS works right away; JavaScript runs through the browser’s user scripts, which Windowful tabs asks to use (the optional `userScripts` permission) only when you first allow scripts. Chrome also asks you to turn on **Allow User Scripts** for Windowful tabs on its page in `chrome://extensions` (before Chrome 138: **Developer mode**); the editor and the rules page say so, with a button that opens that page, and notice when it is on. Firefox asks for the permission only. Until then a rule’s script doesn’t run, and its CSS still does.
- **Safe by default.** A script runs inside the page with access to everything on it, including what you type there, so add only code you wrote or trust: the editor says so. A rule imported from a file or duplicated comes in turned off, as does one with a script restored from a backup, so no code you didn’t turn on runs. Pages no rule applies to get nothing at all.
- Rules are kept on this device only, never synced or sent anywhere, and are part of [Backup & Restore](#backup--restore).

### Request rules

Change what pages ask for, as the browser asks for it: block a script that breaks a page or an analytics call, swap a production file for the one your dev server builds, answer a request with your own JSON, add the CORS headers an API forgot, and slow a tab down to see the page as a phone on a bad network would.

- **Open it** for the page you are on with **Ctrl+Alt+X** (or the [page tools](#page-tools), right-click ▸ **Page tools ▸ Request rules**, or the [network inspector](#network-inspector)'s **Request rules** button): it shows that page's rules (untick **Only rules for …** for all of them), **Throttle this tab**, and **Its recent requests**, each with **Block…** to start a rule that blocks just that address. For every rule: the **Request rules** item of the menu (☰), **Request rules…** in the command palette or **Settings → Behaviour → Manage request rules**.
- **A rule** has a name, an on/off switch, what it does and which requests it applies to:
  - **URL filter** (the browser's own syntax: `||ads.example.com^`, `*` for anything, `|` for the start or end; **Syntax** explains it) or a **Regular expression** (RE2: no lookarounds or backreferences);
  - the **kinds of request** (scripts, stylesheets, images, XHR & fetch, fonts, media, pages, frames, WebSockets, other; none chosen: every kind but whole pages), the **methods** (none chosen: all), and **only from these sites** (the pages that make the requests, with their subdomains);
  - **Every tab**, or **Only this tab** (until the tab closes).
- **What it does:**
  - **Block** the request.
  - **Redirect** it to another address. With a regular expression, `\1`, `\2`… put in what its groups found, so `^https://cdn\.example\.com/app\.\w+\.js$` → `http://localhost:5173/app.js` swaps the production script for your dev server's. An address the rule would redirect again is refused.
  - **Mock**: answer with your own body (JSON, text, HTML, CSS, JavaScript…) and content type. The request is redirected to a `data:` address holding the body, so the status is always 200 with no headers of your own, every method gets the same answer (choose methods to limit it), a `fetch` from another site may still be refused by its CORS checks, and whole pages can't be answered this way; the dialog says so.
  - **Headers**: set, append or remove request and response headers. Presets add the common ones: **Allow CORS** (the `Access-Control-Allow-…` headers), **Remove CSP**, **User-Agent**, **Cookie** and **Authorization**.
  - **Allow**: let the requests it matches through untouched, as an exception to the rules below it.
- **Order:** the first rule in the list that applies to a request wins (drag one, or **Move up** / **Move down**); header rules above the winning one all add their changes. New rules go on top.
- **Activity:** each rule shows how many times it applied since the browser started, and when it last did (**Reset counts** starts again). **Test a URL** says which rule would apply to an address (from a page, of a kind, with a method) and what it would do, without loading anything.
- **Checked before they apply:** a rule the browser can't use (a regular expression it can't read, an address that isn't one, a header that can't be appended to) is said in words next to its field, and the rule isn't saved until it is right; should the browser still refuse one, its message shows on the rule. There is room for 500 rules.
- **Pause all** turns every rule off at once, and on again, without changing them. **Export** saves every rule (or one, with its **Export to a file** button) to a `.json` file, **Import** adds those of such a file, turned off, so nothing changes until you turn them on.
- **On the cards:** the rules that are on and limited to a site (**only from these sites**) or to one tab count in the **{ }** mark of the cards of that site’s or tab’s pages in Windowful tabs, with their [Site CSS & JS](#site-css--js) rules (“…and 3 request rules”); a click on a mark only Request rules make opens Request rules for that tab. Rules for every site in every tab don’t, as they would be on every card.
- **Throttle this tab** (Chrome): **Offline**, **Slow 3G**, **Fast 3G**, **Slow 4G** or **Custom** (latency in ms, download and upload in kbit/s), with **Disable the cache** and a slower **Processor** (2× to 20×) if you like. Throttling uses the browser's debugging protocol, so the first time Windowful tabs asks for the optional `debugger` permission, and while a tab is throttled Chrome shows a bar saying that Windowful tabs started debugging the browser. **Stop throttling**, closing that bar or closing the tab ends it. A throttled tab's card in Windowful tabs has a gauge (click it to stop), as does the Request rules tile of the page tools, and the command palette has **Stop throttling this tab**. It works alongside the network inspector. Firefox doesn't let extensions throttle a tab: the page says so, and its developer tools' Network panel can.
- **From the keyboard:** **↑ ↓ Home End** go through the rules, **Alt+↑** / **Alt+↓** move one, **Space** turns it on or off, **Enter** edits it, **Delete** deletes it (with **Undo**); the arrows go through the recent requests and the presets; **Esc** closes the dialog.
- Rules are kept on this device only and are part of [Backup & Restore](#backup--restore) (not the ones for only one tab).

### Network inspector

A page of its own that lists every request a tab makes, like the browser's developer tools' Network panel, made easier to read and to copy from. Open it for a web page from the card's menu (**More ▸ Inspect network**), the command palette (**Network inspector**, for the tab you came from), the menu (**☰ ▸ Network inspector**), the page's right-click menu or the toolbar button's (**Inspect network**). It opens in a tab beside the page (or a window of its own, in its settings); one already open for that tab comes to the front. The chooser in its header switches to another tab.

**Recording**

- It records while it is open, from the moment it opens: **Reload the page** (or the empty list's button) captures everything from the start. **Record** (Ctrl+E) pauses and resumes, **Clear** (Ctrl+L) empties the list, **Preserve log** keeps the requests across the page's navigations.
- Each request shows its method, address, type, initiator, status, request and response headers, cookies, the form or raw body sent, the remote address, whether it came from the cache, the redirects, the error (a `net::ERR_…` code explained in plain words, with the code), and its timing. Where the page allows it, the exact sizes, the protocol and the full timing breakdown (DNS, connecting, TLS, sending, waiting, downloading) come from the page itself.
- **Capture bodies** (off at first) adds a small script to the inspected page so its `fetch` and `XMLHttpRequest` responses, their JavaScript stacks and its WebSocket messages show too, for the requests made from then on. **Fetch the response again** loads any other request's response.

**The list**

- Columns: Name, Status, Method, Type, Initiator, Protocol, Remote address, Size (transferred and resource), Time, Speed, Priority, Cookies, Set-cookies, Cache and Waterfall (each request's phases, with the DOMContentLoaded and load lines). Right-click the header to choose them; drag to reorder or resize (Alt+← → on a header). They are kept for next time.
- Click a column's header to sort by it, again to reverse; Shift+click adds a second key. The list is in start order until then.
- **Filter** as in the developer tools: words or `/regex/`, `-` to leave out, and keys: `domain:*.example.com`, `status-code:404`, `method:POST`, `mime-type:`, `larger-than:100k`, `smaller-than:`, `has-response-header:`, `has-request-header:`, `is:from-cache` (or `running`, `failed`, `redirect`, `third-party`), `scheme:`, `protocol:`, `priority:`, `remote-address:`, `resource-type:`, `cookie-name:`, `set-cookie-name:`, `url:`. The kind chips (All, Fetch/XHR, Doc, CSS, JS, Font, Img, Media, Manifest, WS, Wasm, Other; Ctrl+click for several), **Errors only**, **Third-party only**, **Hide data: URLs** and **Hide extension requests** narrow it further.
- The bar below counts the requests shown, what was transferred and the resources' size, and shows the finish, DOMContentLoaded and load times.

**A request's details** (Enter or a click; Esc closes them; drag the divider to resize)

- **Headers**: General, Response headers and Request headers, parsed or raw, with a search. Tick headers and **Copy the selected** as `Name: value` lines, JSON or a table.
- **Payload** (the query string and the body sent, parsed or raw), **Preview** (JSON as a tree with **Copy the path** and **Copy the value**, pictures, fonts, pages, audio and video), **Response** (pretty-printed and coloured, with line numbers and a search), **Initiator** (the address and the stack), **Timing**, **Cookies** (sent and set, with their attributes) and **Messages** (a WebSocket's).
- Click any value to copy it. **Copy** (also a row's right-click menu) copies the URL, the request as cURL (bash or cmd), PowerShell or `fetch` (browser or Node.js), the response, the response or request headers, the request as HAR, all shown as HAR, or **selected properties** you pick (status, timing, speed, size, initiator, error…) for this request or for all shown. **Replay** sends the request again from the page.
- **Export** saves all the requests, or only the ones shown, as a HAR file; **Import** opens one.

**Settings** (the ⚙ in its header): the columns shown, preserve log, open in a tab or a window, the most requests kept (5000 at first, the oldest going first), times in ms or s, and sizes in kB or KiB.

**Keys:** **↓ ↑ Home End Page Up Page Down** move between the rows, **Enter** opens the details, **Esc** closes them, **Ctrl+F** goes to the filter (in the details: their search), **Ctrl+E** records or stops, **Ctrl+L** clears, **Ctrl+C** copies the row's URL, **Shift+F10** or the Menu key opens a row's menu.

**Throttle** (the gauge in its header, Chrome) slows the inspected tab to **Offline**, **Slow 3G**, **Fast 3G** or **Slow 4G**, or stops throttling it; **More throttling options…** and the **Request rules** button open [Request rules](#request-rules) for that tab.

In Chrome the browser shows no more than its own developer tools would let it see: no exact sizes for other sites' files that don't allow it, and no priority or cache switch. In Firefox it works the same way, without throttling.
### JSON viewer

A tab that shows raw JSON (an API's response, a `.json` file: `application/json` and the `+json` types such as `application/ld+json` or `application/problem+json`, or plain text that is all one JSON object or array) opens in a viewer instead of the browser's plain text. Nothing else is added to ordinary pages: they are only asked their type, and the viewer comes only to a JSON one. The page's own text stays in it, untouched under the viewer.

- **Tree**, **Raw** (the text as it came) and **Pretty** (formatted and coloured) views, at the top. The bar also shows the response's size and how many keys or items it holds.
- **The tree**: keys, strings, numbers, true/false and null in their own colours (in light and dark, following the system), indent guides, and on each object or array how many keys or items it has (`{…} 12 keys`, `[…] 340 items`). Links open in a new tab, CSS colours show a swatch, dates (ISO times and epoch numbers) show as a readable date on hover, and a long string is cut short with **Show all**. Numbers too big for JavaScript (beyond 2⁵³) show exactly as written.
- **Expand all**, **Collapse all** and **Expand to level** 1–6. A big document opens unfolded only as far as stays quick; an array of more than 100,000 items shows them 100,000 at a time (**Show more**). Only the rows on screen are drawn, so a 20–50 MB response stays smooth.
- **Search** (Ctrl+F in the tree; in Raw and Pretty it is the browser's own find) finds keys and values, highlights them and counts them ("3 of 12"); **Enter** / **Shift+Enter** or **↓ ↑** go from one to the next (unfolding the way to it), **Show only matches** (the funnel) hides the rest, and **Esc** clears it. It searches a little at a time, so the page stays responsive.
- **Paths**: the bar at the bottom shows where you are (`$ › data › items › [3] › name`; click a step to go there) and copies its path as **JS** (`data.items[3].name`, `["odd key"]` where a key needs it), **JSONPath** (`$.data.items[3].name`) or **jq** (`.data.items[3].name`). Each row has a copy button for its value, and its **⋮** menu (or the Menu key, Shift+F10) copies the value, the key or any of the three paths, or opens a link.
- **Copy** copies the whole JSON, formatted; **Save** downloads it as a `.json` file; the wrap button wraps long lines in Raw and Pretty.
- **Invalid JSON** shows the text as it came, with the place it goes wrong marked and said in plain words ("Unexpected “nope” at line 3, column 8").

**Keys** (the tree is a tree for screen readers too): **↓ ↑** move, **→** unfolds or goes to the first child, **←** folds or goes to the parent, **Home End Page Up Page Down**, **Enter** or **Space** folds and unfolds (on a long string: shows it all; **Enter** on a link opens it), **\*** unfolds the row and its siblings, **Ctrl+C** copies the value, and typing a key's first letters jumps to it. **← →** move between Tree, Raw and Pretty.

Chrome's own **Pretty-print** box is replaced by the viewer. In Firefox, Firefox's own JSON viewer keeps the JSON responses it shows (Windowful tabs leaves them alone); the viewer takes JSON sent as plain text, or every JSON response when Firefox's is turned off (`devtools.jsonview.enabled` in `about:config`). **Settings → Behaviour → Show JSON responses in a viewer** (on by default) turns it off.
### Download manager

One page for every download the browser makes, whatever started it, together with the media downloader's own jobs (streams, conversions, several connections) and the [Media studio](#media-studio)'s exports, which run at the top of the same page. Open it from the menu (☰) → **Download manager**, the command palette (**Open the download manager**), the toolbar button's right-click menu, the media downloader's **⋯**, or Settings → **Downloads**.

**At a glance**

- Above the list: how many run, their total speed and how far they are together; how many files came today and how big; how much room the finished files take on the disk.
- Each download shows its file's icon (a picture's preview), its name, the site it came from (with the site's icon), its size, when, a progress bar with the speed and the time left, and its state in words: in progress, paused, done, failed (and why: network error, no room on the disk, the server refused…), cancelled, file deleted or moved, or dangerous (held back until you choose **Keep anyway** or **Cancel**). The media downloader's files are marked **Media**.
- **List** (comfortable or compact, choosing which columns it shows: site, size, date, type; a column's head sorts by it, again the other way) or **Grid** (big pictures for images and videos).
- It follows the browser live and stays smooth with thousands of downloads (only what is on screen is drawn). A finished download is said to screen readers, and, when Settings ask for it, in a note on the page with **Open**.

**Finding one**

- **Search** finds by name, site or address. **Filters**: the state (in progress, paused, done, failed, cancelled, missing), the type (videos, audio, images, documents, archives, programs, other), when (today, this week, this month, or between two dates) and the site. **Clear filters** removes them.
- **Sort** by date, name, size, type or site, either way. **Group** by date (Today, Yesterday, Last 7 days, Last 30 days, then by month), by type or by site, each group with its count and size.

**What can be done**

- On each row: **Pause**, **Resume**, **Cancel**, **Retry** (starts it again from the same address, with the same referrer), **Open**, **Show in folder**. Its **⋯** (or a right-click) adds **Edit in Media studio** (a finished video or sound: see [Media studio](#media-studio)), **Open the page it came from**, **Download again**, **Copy link**, **Copy file name**, **Remove from the list** and **Delete file**.
- **Delete file** asks first (Settings can turn that off; then the note offers **Undo** for a few seconds before the file goes). **Remove from the list** never touches the file, and has **Undo** too.
- Choose several with **Ctrl+click** and **Shift+click** (or Shift with the arrows): the bar above offers what fits them all (pause, resume, cancel, retry, download again, copy their links, remove, delete). **Clear finished** takes every finished, failed and cancelled download off the list.
- Drag a finished file out of the page onto a folder, the desktop or another app (Chrome).
- **Keys:** **↓ ↑ Home End PageUp PageDown** move (in the grid **← →** too; with **Shift** they choose a range), **Space** pauses or resumes, **Enter** opens, **Delete** removes from the list, **Shift+Delete** deletes the file, **Ctrl+A** chooses all, **Ctrl+C** copies the links, **→** goes to the row's buttons, **Shift+F10** or the Menu key opens its menu, **Ctrl+F** or **/** goes to the search, **Esc** empties the search or the choice.

**Rules: where downloads are saved**

**Rules** (on the page) save the browser's downloads into folders inside Downloads by themselves, and can name them. A rule fits a download by its **type**, its **site**, or a regular expression on its **name** or its **address**; the first rule that fits (in the list's order: **Move up**, **Move down**) decides:

- **Folder**, such as `Pictures/{site}`, and **Rename**, such as `{date} {name}`, made of `{name}`, `{extension}`, `{site}`, `{type}`, `{date}`, `{time}`, `{year}`, `{month}` and `{day}` (left empty: the file keeps its name).
- **When the name is taken**: add a number, replace the file, or ask.
- **Try a link** shows where a download from that address would be saved, as you edit.

Firefox lets no extension choose where its downloads go, so it has no rules (the page says so).

**Planned, queued and turbo downloads**

**Add download** (at the top of the page) and the media downloader's **Options** (**Turbo**, **Start**) start a download now or plan it; the plan and the turbo downloads show above the list, each with what it waits for (a countdown), how far it is, and **Start now**, **Pause**, **Resume**, **Edit**, **Remove** or **Cancel**.

- **Start**: now, **when the queue has room** (at most as many at once as Settings say: 1 to 8, or no limit; downloads you start yourself in the browser are never held back, but take places), **at a set time** (a date and time), **every day** or **every week** on the days you tick, at a time: the same address downloaded again each time (a nightly build, a daily report). **Only while the computer isn't in use** waits for it to be idle.
- **Only between set hours** (Settings): planned ones start only inside them, such as 22:00 to 07:00 overnight; a day the clocks change keeps its "at 08:30".
- Plans run only while the browser is open: one missed while it was closed starts as it opens.
- **Turbo** (several connections at once): the file is asked for in parts side by side (byte ranges), starting with a few connections and adding more while the speed keeps growing, up to the most Settings allow (2 to 16); a connection that has finished takes half of what the slowest one has left. A part that breaks is asked again from where it stopped, after a wait that grows. Every part is checked against the same copy of the file (its ETag or date): a file changed on the server starts over rather than mixing two versions. The page shows the speed, the time left, the connections and how far each part is; a speed limit is in Settings.
  - The file is made at its full size up front in the extension's own storage (the browser's private file system), each part written at its place, then handed to the browser's downloads under its name and in its folder, and the private copy deleted. Room is checked first.
  - Turbo runs in the background (Chrome: a hidden page; Firefox: its background page) and keeps how far each part is, so it goes on after the browser restarts.
  - **Limits:** turbo helps only when the server sends files in parts and limits each connection's speed. A file from a server that doesn't send parts, a small one (Settings: at least 1 to 100 MB, or any size), one that needs you signed in (cookies a background request can't carry) or one bigger than the room left downloads as usual instead. The browser can't make a file at its full size in Downloads itself; that is done only in the extension's storage.

**Resuming by itself**

- A download a network error broke (the connection lost, the server stopped answering, the computer slept, the browser closed or crashed) goes on where it stopped, after a wait that grows with each try (2 s, 4 s, 8 s… up to 5 minutes, with some randomness), up to the tries Settings allow (3 to 20). While the computer is offline it waits, and goes on the moment the connection is back. It carries on after the browser restarts; as the browser starts, the downloads it interrupted are taken up again.
- **Resume all** (at the top of the page) resumes every paused or broken one at once; **Retry failed** tries every failed one again, resumed where the server allows, else from the beginning. A download the server can't continue isn't resumed by itself: its note offers **Try again**.
- **Limit (Chrome):** Chrome retries a broken download a few times itself; after that it lets an extension resume it only from your click. Then auto-resume starts it again from the beginning, while **Resume** and **Resume all** on the page go on from where it stopped.

**Notes on the page**

A small note on the page you are on (the tab that started the download, else the one you are looking at; not on the browser's own pages) says when a download starts, finishes, fails, is interrupted (and when it will resume), resumes or is planned, as Settings choose, for every download or only the extension's own. A burst of them comes as one note ("5 downloads finished"). Its buttons: **Open**, **Show in folder**, **Try again**, **Resume**, **Cancel**, **Start now**, **Downloads**; it goes after a moment, unless the pointer or the focus is on it, never takes the focus, and is read out by screen readers.

**Folders by type**

Settings → **Folders** puts each download no rule takes into a folder of Downloads: by type (**Videos**, **Audio**, **Images**, **Documents**, **Archives**, **Programs**, **Code**; others stay in Downloads), by site, both, or by day. Your rules come first. In Chrome it applies to every download (another extension that names downloads may disagree); Firefox lets an extension choose the folder only for the downloads it starts itself (the media downloader's, the plan's and turbo's).

**Settings** (on the page's gear, and in Settings → **Downloads**)

- **Display**: list or grid, density, the columns, the order and the grouping it opens with, pictures' previews.
- **Toolbar**: the number of running downloads on the toolbar button, a ring of how far they are around its icon (only while some run), and a ring in the switcher's header (only while some run) that opens a card of the running and the last finished ones, with **Pause**, **Resume**, **Cancel**, **Open**, **Show in folder** and **Open download manager**.
- **When one finishes**: a sound, a note on the page, and opening images, videos, audio or documents by themselves (Chrome; it opens only what the browser can show, and a file needs **Allow access to file URLs** in the extension's details). Also: show it in its folder, a system notification (asked for permission as you choose it), copy its path (on the page it came from), close the tab it came from. **When all downloads have finished**: a note on the page, a notification or a sound.
- **Notes on the page**: which moments (start, finish, fail, interrupted, resume, planned) and for which downloads (all, or only the extension's own).
- **Resuming**: resume interrupted downloads by themselves, and how many tries.
- **Queue and hours**: how many planned and turbo downloads run at once, and the hours planned ones may start in.
- **Turbo**: turbo by default for the extension's own downloads, the most connections per file, the smallest file it is used for, and a speed limit.
- **Folders**: by type, site, both, or day (see above).
- **Streams and recordings**: the sound track language, the subtitle languages and the largest picture chosen first for a stream, and where a live recording starts (now, or as far back as the stream keeps), when it stops (after a time) and at what size.
- **The list**: take finished downloads off the list after 1, 7, 30 or 90 days (only from the list: the files stay), ask before deleting a file, and hide the browser's own download bubble (Chrome).

### Link preview

Peek at a link without leaving the page: **Shift+click** a link and its page opens in a floating preview over the one you are on. Read it, scroll it, follow its links, then press **Esc** (or click outside it) and you are back where you were, the page untouched. If it is worth keeping, move it into a real tab with one click.

**Opening a preview**

- **Shift+click** a link (the default), or whatever **Settings → Link preview → Open a preview with** says: **Alt+click**, a **long press** (hold the button still for a moment), **hovering while holding Shift** or **Alt**, plain **hovering** (for 0.3 to 1.2 s), **dragging the link a little** and letting go, or a **middle-click**.
- Or right-click a link and choose **Preview link**, or choose **Preview a link…** in the [command palette](#command-palette) and type or paste an address (one in the clipboard is filled in for you).
- Ordinary clicks, text selection, dragging links into other places and the page's own buttons work as they always do. It works on links inside frames too, and on SVG links and the clickable rows many sites make out of other elements. `javascript:` and `mailto:` links, links that only scroll the page and downloads are left alone.

**The preview**

- A rounded panel grows out of the link in a blink (it only fades when your system asks for less motion), over the page dimmed behind it, with a loading bar until the page is in. Its header shows the page's icon, title and address.
- The header's buttons: **Back**, **Forward** and **Reload**; **Open in a new tab** (the page the preview is on, next to this tab or at the end of the window, and the preview closes); **Keep open** (a pin: the preview stays while you click and scroll the page behind it); **Maximize**; and **×**. Its **⋯** menu: **Open in a background tab**, **Open in a new window**, **Copy link**, **Dim the page behind**, and **Turn off on** this site.
- **Drag** it by its header, **resize** it from any edge or corner; double-click the header to maximize it. Its size and place are kept for next time (for each site, if you like).
- Links in the preview open in the preview (Back takes you back). With **Ctrl** (⌘ on a Mac) they open in a tab, as anywhere.
- While it is open, **Tab** stays inside it, and when it closes the focus is back on the link you opened it from.
- **Pictures, videos and sounds**: a link straight to one shows it in a viewer of its own instead of a page: a picture fits the preview (a click shows it at its real size, where you clicked, and back), a video or a sound plays with its controls. **YouTube** and **Vimeo** links show the video's player, and **PDFs** open in the browser's PDF viewer.
- **Sites that don't let themselves be shown in other pages** are shown anyway (see [Privacy](#privacy-and-permissions) for how). One that still refuses (some sign-in pages, or a site that checks for itself) says **This site can’t be previewed**, with **Open in a new tab**.
- Pages in a preview open as they would in a tab, except that the browser may keep a site's cookies apart in it, so a site may show you as signed out there.

**Keys in a preview:** **Esc** closes it, **Alt+←** / **Alt+→** go back and forward, **F5** or **Ctrl+R** reloads, **Ctrl+Enter** opens it in a new tab, **Ctrl+Shift+Enter** in a background tab, **Shift+Enter** in a new window, **Alt+C** copies the link, **Alt+B** dims the page behind or not, **Alt+P** keeps it open, **Alt+M** maximizes it. Each button's tooltip shows its key.

**Settings → Link preview:** turn it off, choose what opens a preview and, for hovering, how long; its size (**Small**, **Medium**, **Large** or **As you last left it**), its place (**In the middle**, **Beside the pointer**, **Docked on the right** or **on the left**), its theme (**Like the page**, **Light** or **Dark**), dimming the page behind it, remembering its size and place for each site, and where **Open in a new tab** puts the tab. **Sites where it’s off** lists the sites where links open as usual (their subdomains too), each with **×** to turn it on there again; add one by its address, or with **Turn off on** in a preview's **⋯** menu.

It never runs on Windowful tabs' own pages or in private windows. In Firefox a site that still refuses to be shown says so, with **Open in a new tab**.

### Windows

- **Show tabs from all windows** (Settings) lists the tabs of every Chrome window. When it is off, Windowful tabs shows only the window you opened it in.
- With more than one window shown, a **window list** appears on the left (Settings → Cards → **Show the window list** can hide it). It starts with **Merge all into this window**, then **All windows**, then each window with a small picture of the tab it is showing, its name and its number of tabs. Click a window, or press **Ctrl+← / Ctrl+→**, to see only that window's tabs. Cards from other windows carry a tag with the window's name, or "Window N" (windows are numbered among all your windows, the same whether the list shows or not).
- **Go to window:** the command palette lists **Go to window: *name*** for each of your other windows, with how many tabs it has and the tab it shows.

#### Named windows

Give a window a name ("Research", "Shopping"): **double-click** it in the window list, choose **Rename window…** in its menu, or the palette's **Name this window…** (also when the window list isn't shown). A small card asks the name; **Save** (Enter) keeps it, and an empty name gives the window its number back.

- The name shows in the window list, on the window tags of its tabs' cards, in **Move to ▸**, on its merge button, in the palette, and as a new workspace's name when you save the window as one.
- **Names last across restarts:** Windowful tabs recognizes each window by its first tabs, and when the browser starts again it gives each name back to the window most like it (at least half of its first 20 tabs the same). A window you close while others stay open loses its name; the last one closed keeps it, waiting for its window to come back (for a day).

#### A window's menu

Each window in the window list has a **⋯** button (or right-click it, or Shift+F10 / the menu key on it): **Go to this window**, **Rename window…**, **Merge into this window**; **Copy ▸** (**Copy links**, **Copy as Markdown**), **Sort its tabs ▸**; **Close window** (Undo reopens it with its tabs' history and its name). The window you are in has no Go to, Merge or Close.

#### Moving tabs

- **Move to ▸** (a tab's menu, and the ticked tabs' **More**): another window (by its name, with how many tabs it has), **New window**, **Start of the window** or **End of the window** (pinned tabs stay among the pinned ones), and, for one tab, **Split the window here**: that tab and every tab after it go into a new window. Then **Tab group ▸** ([Tab groups](#tab-groups)), and for one of a workspace's own tabs **Workspace ▸** ([Workspaces](#workspaces)). A tab group's tile has **New window** and the start or end of its window. Each move has Undo.
- **With the keyboard:** **Alt+Shift+← / →** (⌥⇧← / ⌥⇧→) move the selected tab one place along its window's tab strip, **Alt+Shift+Home / End** to the start or the end of its window. A tab group's tile moves the whole group. A tab steps over a tab group as one place and never lands inside one; a tab in a group moves within it and, at its edge, first steps out of it (as the browser's own Ctrl+Shift+PgUp / PgDn do). Pinned tabs stay among the pinned ones. A note says where it is now ("Moved to place 3 of 12"), and one Undo takes a whole run of presses back. In Arabic and Hebrew the arrows go the way they point. (On a Mac, not while you type in the search box, where they select words.)

#### Sort a window's tabs, or group them by site

These put the browser's tab strip itself in order (Windowful tabs' own [Sort](#sort-and-filters) only orders its cards):

- **Sort this window's tabs by site**, **… by title** or **…, most recently used first** (the palette; a window's menu → **Sort its tabs ▸** By site, By name, By recently used). Pinned tabs stay first as they are, each tab group stays together (its tabs sorted within it), then the other tabs. Undo puts every tab back.
- **Put each site's tabs in a tab group** (the palette, or **Sort its tabs ▸**): a tab group for every site or project with two or more of the window's tabs outside groups (not pinned), named after it ("acme/api", "Shop"), each in a colour of its own; a group of that name there already takes its tabs. Undo takes them out again.

#### Copy the links of many tabs

The palette's **Copy the links of this window's tabs**, **Copy this window's tabs as Markdown** and **Copy the links of every window's tabs** (this window's first, then the others, a blank line between windows), and a window's menu → **Copy ▸**, copy them in the tab strip's order. The ticked tabs' **Copy links** and **More → Copy as Markdown** do the same for any tabs.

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

Pinned tabs come first in every order (unless Settings → **Pinned tabs first** is off). These order Windowful tabs' cards; to put the browser's tab strip itself in order, see [Sort a window's tabs](#sort-a-windows-tabs-or-group-them-by-site).

**Filters** (chips next to Sort): pick one at a time, and click it again to turn it off. A chip only appears when some tab matches it. Each chip shows just its icon and how many tabs it applies to; point at it for its name (screen readers hear the name and the count, such as "Pinned: 2").

| Chip | Shows |
|---|---|
| **Starred** | Only starred pages. Starred pages that are not open appear below in a **Starred, not open** section; click one to open it. |
| **Audio** | Tabs that are playing sound or are muted. |
| **Pinned** | Pinned tabs. |
| **Asleep** | Tabs that are unloaded, or marked to sleep. |
| **Notes** | Tabs that have a note. |
| **Updated in the background** (⚡) | Tabs whose title or icon changed while you weren't looking at them (see [Updated in the background](#updated-in-the-background)). |
| **Not visited yet** (◉) | Tabs that opened behind the one you were on and that you haven't looked at yet (see [New: tabs not visited yet](#new-tabs-not-visited-yet)). |

### Buttons on each card

Hover a card to show its quick buttons at the top right of the preview (only the mouse can press them; the keyboard has the card's menu, Shift+F10). With the **List** card size (or no picture), they sit in the card's single row. On a narrow card they wrap rather than run off its edge. Only the most used ones are on the card; **⋯** opens the card's menu with everything else.

Settings → Cards → **Buttons on cards** chooses how they show: **Shown on hover** (default), **Always shown** (in a row of their own under the picture, so they never cover it), **Only ×, to close** (the × of tabs and tiles, the bin of closed pages, the × of snoozed tabs), or **None** (no button at all, not even the tick box). Whichever you choose, every action stays in the card's menu: right-click the card, press Shift+F10 or the menu key, or touch and hold it.

| Button | What it does |
|---|---|
| Pin / Unpin | Pins or unpins the tab. (A tab that plays sound has its mute button in the header, the speaker, so pin is the one on the card.) |
| Snooze (clock) | Closes the tab now and reopens it later. See [Snooze](#snooze). |
| Archive (box) | Moves the tab into the archive. See [Archive](#archive). |
| Note | Adds or edits a note. See [Notes](#notes). |
| ⋯ | The card's menu (see [The card's menu](#the-cards-menu)). Right-clicking the card opens the same menu at the pointer, and Shift+F10 (or the Menu key) on the selected card. |

The card header also has a **☆ star** and an **× close** button. A recently closed card has its note button and **⋯**, and a bin that takes it off the list; a workspace's closed tab, a bin that takes it out of the workspace.

### The card's menu

Right-click a card, press its **⋯**, or select it and press **Shift+F10** (or the Menu key): its menu has everything the card can do, also what its buttons do. It opens short, what is used most first, in groups, the rest one step away:

- **A tab:** **Star** (Alt+S), **Pin**, **Rename…** (F2), **Add a note** (or **Edit note**); **Add to workspace ▸** (Alt+A; in the view of the workspace in use also **Keep in *name*** or **Remove from *name***), **Move to ▸** (another window, **New window**, **Start of the window** / **End of the window**, **Split the window here**, a **Tab group ▸**, and for one of a workspace's own tabs **Workspace ▸**), **Copy ▸** (**Copy link**, **Copy title and link (Markdown)**, **Copy title**); **Snooze ▸**, **Archive**, **Put to sleep** (and **Mute** while it plays sound); **More ▸** (**Reload**, **Duplicate**, **Mute**; **Related tabs** (Alt+L), **Capture preview** (Alt+P), **Bookmark…**, **Select** (Ctrl+Space); **Group the N tabs of …**, **Put the other tabs to sleep**, **Mute the other tabs**); **Close** (Del) and **Close multiple tabs ▸** (**Close the N other tabs**, and, when it has tabs on both sides, **… to the right** and **… to the left**; **Close the N tabs of …**).
- **A tab group's tile** ([Tab groups](#tab-groups)), **a recently closed tab** ([Recently closed](#recently-closed)), **a workspace's closed tab** ([Workspaces](#workspaces)), **a snoozed tab** (**Open now**; Star, Copy ▸; **Cancel the snooze**) and **a starred page that isn't open** (**Open**, **Open in the background**, **Open in a new window**; Copy ▸; Unstar) have menus of the same shape.
- Opening a card's menu selects that card, so the shortcuts it shows act on it.
- An item with **▸** opens a submenu beside it: rest the pointer on it, click it, or press **→** (**←** right to left). **←** or **Esc** goes back to it; Esc again closes the menu. On the way from an item into its open submenu, the pointer can cross other items (diagonally, say): they wait while it keeps heading there.
- Type a letter to jump to the next item that starts with it (the same letter again: the one after); type a few letters quickly to spell more of its name (an arrow key, Home or End ends the word: the next letter starts a new one). Accents and a workspace's emoji don't get in the way. Enter or Space presses the item.
- An item's shortcut shows at its end (Alt+S, F2, Del, Alt+Shift+Home…; on a Mac with its symbols: ⌥S, ⌘⌫), so next time you can skip the menu. In a list of workspaces, a workspace's digit picks it.
- Menus and submenus stay on screen: near the right edge a submenu opens on the left of its menu, near the bottom it moves up. Arabic and Hebrew mirror the arrows and the side.

### Stars

- Click **☆** on a card, or press **Alt+S** (⌥S), to star a page. Click or press again to remove the star. On any web page, **Alt+Shift+S** or its right-click menu's **Star this page** does the same.
- Stars belong to the page's address, not to the tab. A starred page stays starred after you close it, and it is kept by Windowful tabs, not in Chrome's bookmarks.
- The **Starred** chip (a star and a number, at the end of the Open tabs heading) shows how many pages are starred. Click it to see only starred tabs, plus starred pages that are **not open**, which you can reopen with one click. Pressing Del on one of those removes its star.

### Notes

1. Click the **note** button on a card (or choose **Add a note** in its menu: the note opens at its title when the card shows no buttons).
2. Type your note (up to 1,000 characters). It is saved as you type. Click outside, press Esc or click the × to close it.
3. To remove a note, click **Clear**, or leave the box empty.

Notes belong to the page's address, so a note stays with the page when you close the tab. A card with a note has a highlighted note button, and hovering it shows the note. Search finds pages by their notes whatever state they are in (open, recently closed, archived, bookmarked or in your history): a result found by its note shows the note under its title, with the words you typed marked; one found some other way that has a note carries a **Note** tag. The **Notes** filter shows every open tab that has one, and a card shows its note's first line at the foot of its picture (Settings → Cards → **Show the first line of a tab's note**).

### Snooze

Snoozing closes a tab now and has Windowful tabs reopen it later, in the background, in the window it came from.

1. Click the **clock** button on a card, choose **Snooze ▸** in its menu (the times show beside it), or select several tabs and choose **More → Snooze ▸**. On any web page, its right-click menu has **Snooze ▸** too.
2. Choose when: **In 1 hour**, **In 3 hours**, **This evening** (18:00, offered before 17:00), **Tomorrow morning** (9:00), **Tomorrow evening** (18:00, offered from 17:00 on, instead of this evening) or **Next week** (Monday 9:00). Or **Pick a time…**: a small card with a date and time box opens; choose any time still to come and press **Snooze** (Enter works too). A time that has already passed is refused with a note. Esc or **Cancel** closes it.
3. A message confirms the time and offers **Undo**.

Snoozed tabs appear in a **Snoozed** section below your open tabs, soonest first, each marked "back \<time\>" (Settings → **Show Snoozed** hides the section). Click one (or **Open now** in its menu) to open it now, or press its **×** (or Del, or **Cancel the snooze** in its menu) to cancel the snooze without reopening. If a snoozed tab comes due while Chrome is closed, it reopens the next time Chrome starts. A tab a snooze has reopened carries a **Back from snooze** tag until you look at it. Chrome's own pages (such as `chrome://` pages) cannot be snoozed.

### Archive

The archive is for tabs you want to keep but not have open. Archiving a tab saves it as a bookmark in a **"Tabs Archive"** folder under **Other bookmarks**, then closes it.

- **Archive a tab:** click the **box** button on its card (or **Archive** in its menu), select several tabs and choose **More → Archive**, or choose **Archive this tab** in a web page's right-click menu. A message offers **Undo**, which takes the tabs out of the archive and reopens them where they were.
- **See the archive:** choose **Archive** in the menu (☰). It opens as a dialog, like Settings, listing every archived tab as a compact row, newest first, with its preview when one is available (otherwise its icon) and when it was archived; **↑ / ↓**, **Home / End** move.
  - **Open** a page by clicking it, or select it with the arrow keys and press **Enter**. It opens in a new tab and is **taken out of the archive**. A **middle-click** or **Ctrl+Enter** opens it in the background instead: Windowful tabs stays open (Undo puts it back in the archive and closes that tab).
  - **Remove** a page without opening it with the trash button on its row, or **Del** (⌘⌫). Undo is offered.
  - Close the archive with **Esc** or the red ×.
- Archived pages also show up in [search](#search) with an Archived icon.
- Because the archive is a normal bookmarks folder, it **syncs with your Chrome account** like any bookmark and **is kept if you remove Windowful tabs**. You can also manage it in Chrome's bookmark manager.

### Time on sites

Windowful tabs counts how long you spend on each site, and can hold you to a daily limit or keep distracting sites closed while you focus. Everything stays on this computer.

- **What counts:** only the active tab of the focused browser window, per site (`www.` left out). Counting stops when the browser loses focus or you are away (Settings → Time on sites → **Stop counting when I'm away for**, 2 minutes at first), except while the tab plays sound, so watching a video counts. Windowful tabs' own pages and the browser's pages never count. A **visit** is each time a site becomes the active tab again (after half an hour away, or after another site).
- **Open it:** **Time on sites** in the menu (☰), the command palette's **Time on sites**, or the toolbar button's right-click menu (**Time on sites ▸ Show time on sites**).
- **The dashboard:** **Today**, **Yesterday**, **This week** or **This month** (←/→ switch). It shows the total, how it compares with the same stretch of the period before, the most-used site and the focus time; a chart of the hours of the day (for a day) or of the days (for a week or month), each bar telling its time on hover or focus; and the sites, longest first, each with its icon, a bar, its time, its share and its visits. **Find a site** filters the list.
- **A site's own page:** click a site (or **→**) for its total, visits and daily average, its last 14 days, and its actions; **Enter** on a site opens it in a tab. There you can:
  - **Limit my time:** minutes a day, on every day or only on the days you pick. One minute before the time is up, the page says so; when it is up, the site's tabs show **Time's up** with how long you spent, **5 more minutes** (once a day at first; Settings offers never, once or twice) and **Ignore the limit today**.
  - **Block while focusing**, **Hide from the stats**, or **Delete its time** (it asks first).
- **Focus mode:** **Start focus** in the dashboard (15, 25 or 50 minutes, or any length), the command palette or the toolbar button's menu. While it runs, the sites on your focus list show a **Stay focused** page (its **End focus** asks first), the toolbar button's badge counts the minutes left, and a small pill in the switcher's header shows the time left (click it for the dashboard). Then a break (5 minutes at first), and more rounds if Settings asks for them. The dashboard sums up the focus time today and this week.
- **Settings → Time on sites:** counting on or off (turning it off offers to delete what was counted), the away time, whether sound keeps counting, how many days are kept (90 at first; older days are deleted), the first day of the week, the focus and break lengths and rounds, the focus list (with suggestions from the sites you use most), "5 more minutes" a day, every limit (edit or remove), the hidden sites, and **Delete all the time counted**.
### Watched pages

Windowful tabs can keep an eye on a page for you and tell you when it changes: a price that drops, a product back in stock, a new post, an exam result. Watch the whole page or just one part of it.

- **Watch a page:** right-click it and choose **Watch this page for changes…**, choose **More ▸ Watch for changes…** in a tab card's menu, run **Watch this page for changes…** from the command palette, or press **Watch this tab** in the Watched pages dialog. A form opens with the page filled in.
- **Watch a part of a page:** right-click it and choose **Watch a part of this page…** (or **Watch a part of this page…** in the palette, or **Pick on the page** in the form). The page shows a picker:
  - Hover over the page: the part under the pointer is outlined, with its size and what it is.
  - **↑** or the wheel up widens the pick to the element around it, **↓** or the wheel down narrows it back.
  - Click to pick it. You see the text it holds before you confirm with **Watch this part** (or **Pick another**). **Esc** cancels.
  - Windowful tabs remembers the part as a CSS selector (an id or stable classes where it can). You can also type a selector yourself in the form.
- **The form:**
  - **Name** (the page's title if you leave it empty), **Whole page** or **A part of it**, and a live preview of what the part says now. When the page is open in a tab, the preview and every check read that tab as it is shown, which is more accurate for pages built by scripts. Otherwise the page is downloaded with your cookies for that site, as your browser would load it, but without running its scripts.
  - **Alert me when:**
    - **anything changes** (optionally only changes of at least a number of characters: **Smallest change**)
    - **this text appears** / **this text disappears**
    - **the number goes below** / **goes above** a value
    - **the number changes by** a percentage
    Numbers are read in any format: `1.299,00 €`, `$1,299.00` and `1 299,00 zł` are all 1299, `CHF 1'299.95` is 1299.95 and `₹1,29,999` is 129999.
  - **Ignore upper and lower case**, **Ignore spacing**, and **Ignore numbers** (so dates, counters and timers alone don't count as a change).
  - **Check every** 5, 15 or 30 minutes, every 1, 3, 6 or 12 hours, or daily.
  - **Show a system notification** (off by default). The first time you switch them on, the browser asks for permission.
  - What the part says when you save becomes the starting point.
- **When a watched page changes the way you asked:**
  - The toolbar button shows how many changes you haven't looked at.
  - The page you are on shows a short note.
  - With notifications on, the system shows one. Clicking it opens the page.
  - **Watched pages** in the menu (☰) shows a count too.
- **The Watched pages dialog:** open it from the menu (☰) under Archive, from the command palette, or from the toolbar button's right-click menu.
  - The list shows each watch's icon and name, what it watches, its alert, how often it checks, when it last checked, and its status: **OK**, **N changes**, **Error** (with the reason, such as "The site answered with error 404" or "The part wasn't found on the page") or **Paused**. Numbers get a small chart.
  - Filter by **All / Changed / Errors / Paused**, or search by name, address or part.
  - **Check all now** and **Mark all seen** apply to every watch.
  - Select a watch to see:
    - its last 30 changes, word by word: what was removed is struck through in red and what was added is underlined in green, each also announced as "removed" / "added" for screen readers
    - for numbers, the change ("90 → 80, −11%") and a chart with now, the lowest and the highest
  - Its buttons: **Check now**, **Open page**, **Edit**, **Pause / Resume** and **Delete** (with Undo).
  - **Keys:**
    - **↑ / ↓ / Home / End / PgUp / PgDn** select.
    - **Enter** opens the page.
    - **F2** edits.
    - **Del** (⌘⌫) deletes.
    - **Ctrl+Z** undoes.
    - Typing searches.
    - **Esc** clears the search, then closes the dialog.
- **Checks run in the background**, also while Windowful tabs is closed, as long as the browser is open:
  - Their times are spread out so pages aren't all fetched at once.
  - At most three pages are fetched at a time.
  - A page that fails is tried again later and later, up to every two days, until it works again.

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
- **⋯** (or right-click, or Shift+F10): **Open** (Enter), **Open in a new window**, **Open in the background** (Ctrl+Enter), **Big preview**, **Star**, **Note**, **Copy ▸** (its link, its title and link as Markdown, its title), **Snooze ▸**, **Archive**, **Bookmark…**, **Select** (Ctrl+Space), **More from this site** (searches for its site), **Remove from history** and **Remove all from this site** (it asks first, saying how many pages).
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
- **⋯** (or right-click, or Shift+F10): a bookmark's **Open** (Enter), **Open in a new window**, **Open in the background** (Ctrl+Enter), **Big preview**, **Star**, **Note**, **Copy ▸**, **Snooze ▸**, **Select** (Ctrl+Space), **Edit…** (F2), **Delete**; a folder's **Add a bookmark here**, **New folder inside**, **Open all** (here, in a new window, in a new tab group), **Sort by name**, **Sort by date added**, **Select**, **Rename…** (F2), **Delete folder**.
- **Esc** empties the search box (or Duplicates) first, then unticks, then closes the view. On a narrow window each row keeps only its ⋯ (and a note's button).

### Highlights

Highlight text on any web page, as with a marker, and keep the highlights, each with a note of its own, together with the page's [note](#notes): they are there again the next time you open the page.

- **Select text** on a page and a small toolbar shows by it: nine **colours** (yellow, orange, red, pink, purple, blue, cyan, green, grey) highlight it, the rainbow button (**Choose a colour…**) opens a picker for a **colour of your own**: drag in its shades and along its hues, type its code (`#3a7bd5`, all selected when you click the field) and press **Enter** or **Use this colour**, or take one of your **recent colours** again (the one you used last also waits beside the nine, on every page; **Esc** closes the picker), **Add a note** highlights it and opens its note, **Copy** copies the text, and **Copy with link** copies it with a link that opens the page scrolled to that text (a `#:~:text=` link). **← / →** move between its buttons, **Esc** closes it.
- **The selection's tools**, after the colours and copies on the same toolbar:
  - **Translate** translates it in place, on your computer where the browser can (Chrome's built-in translator: the first time for a pair of languages it gets the model ready), into the language chosen in its menu or in Settings; **Open in Google Translate** takes it to the web, for languages the browser can't translate on the device. **Copy** copies the translation.
  - **Ask Claude** (or ChatGPT, Perplexity or Google AI Mode, chosen in Settings) has it **Explain**, **Summarise** or **Fact-check** the text, or answer a question you type about it (**Enter** asks): the assistant opens in a new tab next to the page, with the text and the page's title and address.
  - **Search the web** searches for it with your browser's search engine, in a new tab next to the page.
  - **Read aloud** reads it with the browser's voice, each word highlighted as it is spoken: **Pause** / **Resume**, **Stop reading**, and a **Speed** of its own. It shows only where the browser can speak.
  - **More**: **Save as a snippet** (with **Edit** to open it in Snippets), **Copy as a Markdown quote** (the text quoted, with a link to that place on the page), **Search** only the page's site, and how many words and characters it has, and the minutes it takes to read.
  - **What it is**: under the buttons, a line for what the selection holds, its value ready to copy with a click: **units** in the other system (`5 mi` → `8.05 km`, `72 °F` → `22.2°C`), **money** in your currency at today's rate (or another, chosen in Settings), **times** and Unix timestamps in your time zone, a **JWT**'s header and claims and when it expires (**Details** shows them in full), **Base64**, **URL** and **HTML**-encoded text decoded, **JSON** formatted, **colours** in their other notations with a swatch, and **sums** worked out (`12 * 4.5 + 3`).
  - Settings → Behaviour → **Selected text**: **Convert and decode what you select** (on by default), **Assistant to ask**, **Translate into** (the browser's language by default) and **Show money in** (your region's currency by default).
- Or **right-click** the selected text: **Windowful tabs ▸ Highlight** and **Highlight with note…**; or press **Alt+Shift+H** (⌥⇧H on a Mac) to highlight it in yellow. Settings → Behaviour → **Show the highlight toolbar when you select text on a page** (on by default): off, the toolbar never shows, and you highlight with the menu or the key.
- **Click a highlight** for its own small menu: change its colour (one of the nine, or one of your own), write or edit its **note** (Enter saves), copy it, copy it with its link, or **delete** it (**Undo** brings it back).
- Highlights may run across paragraphs, links and list items, and never change the page itself: they are painted over the text (with the browser's highlight painting where it has it, otherwise with marks around the text), so the page works as before.
- **They come back:** each is kept with its words and the few words before and after it, and found again when you open the page later, even when the page has changed a little around it (or loads its text late). One whose text is no longer on the page is **kept**, listed as **Not found on the page**, until you delete it. Pages without highlights get nothing from this: they are looked at only when they have some.
- **The page's highlights** (right-click ▸ **Page highlights**, or **Alt+Shift+L**) opens a slim panel at the side of the page with its note and its highlights: click one to scroll to it.
- **In Windowful tabs**, **Highlights** in the menu (☰), the command palette's **Open highlights**, or a card's highlight mark (the cards of pages with highlights show how many) opens all your highlights, grouped by page (its icon, title, how many, and its note). **Search** them by their text, notes and pages, show only some **colours** (the rainbow chip: all those in colours of your own), and sort them by **Recent** or **Page**. Click one to open its page (its tab if it is open) scrolled to it; delete one with its trash button (**Undo** brings it back). **Copy** or **Save** a page's highlights, or all of them, as **Markdown** (each a quote, with its note under it, and a link to the page).
- Both keys can be changed or given to other keys on Chrome's shortcuts page (**Highlight the selected text** and **Show the page’s highlights**). Like the other [shortcuts on web pages](#shortcuts-on-web-pages), they never act while you type, and Settings → Shortcuts → **Shortcuts on web pages** turns them off.
- Highlights are kept on this computer and go into [backups](#backup--restore). Text inside a page's embedded frames, the browser's own pages and private windows can't be highlighted.

### Recently closed

- Below your open tabs, a **Recently closed** section shows what you closed in the last few hours (up to 8 items, including up to 2 whole windows). Click one to reopen it. Tabs Chrome still remembers come back with their back/forward history.
- **Show more** under the section (a button, reachable with Tab) shows everything Windowful tabs knows you closed in the last 7 days, up to 24 items; **Show fewer** goes back.
- Settings → **Show Recently closed** hides the section (search still finds closed tabs).
- **Search reaches further back:** it finds anything closed in the **last 7 days**, using Chrome's own list plus Windowful tabs' local log of closed tabs.
- Each closed entry has a **trash** button at the end of its header (shown while the mouse is on the card): it takes the entry off the list, as **Remove from list** does (Undo puts it back).
- Each closed tab has its **note** button and **⋯** (or right-click it, or Shift+F10): **Reopen**, **Reopen in a new window**, **Reopen in the background** (Windowful tabs stays open and the tab joins your open tabs; it opens afresh, so the menu says "without its history" where Reopen would bring that back), **Star**, **Note**, **Copy ▸** (its link, its title and link as Markdown, its title), **Snooze ▸**, **Archive**, **Bookmark…** and **Remove from list** (also **Del**; Undo puts it back). A closed window offers Reopen window, Copy ▸, Bookmark… and Remove from list.
- In a [workspace's](#workspaces) view, the section shows only the pages closed in it, and not its own tabs: those are its closed tabs' cards already.

### Tab groups

- Chrome's tab groups show among your cards as one **tile** each, framed in the group's colour with its name on a chip of that colour (as Chrome labels a group), where the group's first tab would be (sorted by name: where the group's name goes). Its picture is the group's first tabs, as many as it has up to four (one fills the picture, two sit side by side, three are one big and two small, four are two by two), with **+N** for the rest; its header has the group's name (an unnamed group is called by its colour, "Blue group") and how many tabs it has.
- Small pills on the tile say what its tabs are doing: **Current tab** (the tab you're on is in it), how many play sound (or are muted), sleep, have a note or a star, **Collapsed** when it is collapsed in Chrome's tab strip, and its window when all windows are shown.
- A tile works like a card: **click** (or Enter, or its number) opens the group, **Space** or **Shift+click** shows all its tabs' pictures big (Enter there opens it), **Ctrl+click** (⌘-click), its tick box or Ctrl+Space tick all its tabs (some ticked shows a dash), **Del**, its **×** or a middle-click close the group (**Undo** brings the tabs back in a group of the same name and colour), right-click or **⋯** open its menu.
- **Inside a group** Windowful tabs shows only its tabs, framed in its colour, with the group's name as the heading: everything works there as usual (search lists the group's tabs first), and **New tab** (the header's or the palette's) opens the tab in the group.
- Windowful tabs **stays inside the group** every time you open it from one of its tabs. You leave with **‹ All tabs**, **Esc** (one level back, as elsewhere; Esc again closes Windowful tabs), **Backspace** in the empty search box, or the palette's **Leave the tab group**. Opening Windowful tabs from a tab outside the group (you went elsewhere) also leaves it.
- **Alt+Q / Alt+W** treat a group as one card, its tile: stepping onto it doesn't open it, **letting go of Alt on it does** (instead of switching tabs). Inside a group they step through its tabs, and letting go switches to one, as usual. **Before its first tab** (Alt+Q) or **after its last** (Alt+W) they step out of the group, to the card before or after its tile among all your tabs; that may be another group's tile, which again opens only if you let go of Alt there. Settings → Cards → **Alt+Q / Alt+W go round inside a tab group** makes them wrap at the group's ends instead.
- A tile's **⋯** menu: **Open group**, **Name and colour…**; **Add to workspace ▸**, **Move to ▸** (a new window, the start or the end of its window), **Copy ▸** (its links, as Markdown); **Snooze ▸**, **Archive**, **Put to sleep**; **More ▸** (**Collapse / Expand in Chrome**, **Mute / Unmute**, **Bookmark…**, **Select**); **Ungroup** (the tabs stay open) and **Close group**.
- A tab's menu has **Move to ▸ Tab group ▸**: the window's groups (each with its colour), **New group…** (which asks for a name and one of Chrome's colours) and, for a grouped tab, **Remove from group**; ticked tabs have the same under **More → Move to ▸**. The command palette offers the same for the current tab and its group.
- With **By order**, drag a tile to move the whole group; in any order, drop tabs (or a closed tab, a link) on a tile to put them in that group, or drag the tile onto a window to move the whole group there.
- Groups stay groups: **Merge windows**, a tile's **Move to ▸ New window** and **Alt+Shift+arrows** on a tile move a group as a group, a tab's **Move to ▸ New window** takes its group along, and **Undo**, a snoozed tab waking up and a recently closed tab reopened put tabs back in their group. **Close duplicates** keeps the copy that's in a group.
- Filters and the Starred filter narrow tiles to the tabs they let through. Search finds groups by name (Enter opens one) and tags each grouped tab with its group.
- Settings → Cards → **Show tab groups as tiles** (on by default): turn it off to give every tab its own card again, each tagged with its group's name (and edged in its colour: **Edge the cards of grouped tabs in their group's colour**).
- To put many tabs in groups at once: [a site's tabs](#a-sites-tabs) into one group, every site's tabs of a window into groups of their own ([Sort a window's tabs, or group them by site](#sort-a-windows-tabs-or-group-them-by-site)), [related tabs](#related-tabs), or [Open links…](#open-links) into a new tab group.

### Bookmarks

**Bookmark…** (in a tab's menu and a group tile's, under **More ▸**, in a recently closed tab's menu, the actions bar's **More** for ticked tabs, and the command palette's **Bookmark this page**) saves pages as Chrome bookmarks in the folder you choose:

- A dialog shows the **name** (for one page) and every bookmarks folder as a tree. Type in **Find a folder…** to narrow it down; ↑ / ↓ choose a folder; **New folder** makes one inside the chosen folder. **Save** (or Enter) saves; Esc or **Cancel** closes it.
- It starts on the folder you saved into last. If the page is already bookmarked, it says where; saving into that same folder only renames the bookmark instead of adding it twice.
- A message confirms where it went and offers **Undo**.

### Undo

Closing tabs in Windowful tabs (the × button, Del, middle-click, the **Close** action, **Close multiple tabs ▸**, closing duplicates), merging windows, moving tabs (to another window, a new one, along the tab strip, to its start or end), sorting a window's tabs or grouping them by site, closing a window, and changing a workspace (its tabs taken out or moved to another, the workspace deleted) each show a message with an **Undo** button. **Ctrl+Z** (⌘Z) works too. Because everything can be undone, none of these asks "are you sure?" first (only deleting a workspace that has tabs, and closing the workspace whose page Windowful tabs is over, do).

- **Closed tabs** come back in the same window and position, pinned if they were pinned. A tab Chrome still lists as just closed is restored through Chrome itself, **with its back/forward history**; the window then shows the tab it showed before. Others are opened afresh, in the background.
- **Merged or moved tabs** go back to their windows and places; a window that was closed by the merge is made again, behind Windowful tabs. A sorted or grouped window gets its tabs back in their order, and their groups.
- **Closing the tab Windowful tabs was on:** when "Close the other tabs" (or "… to the right / left", or closing ticked tabs) also closes the page Windowful tabs was shown over, Windowful tabs closes with it before it can offer Undo. Open it again within a minute and it offers Undo (and Ctrl+Z) for all of them.
- You can undo several steps in a row, up to the last 20, while Windowful tabs stays open.
- The message stays while the pointer or the keyboard focus is on it, so its Undo can't disappear under you, and it sits above the actions bar instead of covering it.

### Selecting many tabs and the actions bar

1. Tick tabs with the **tick box** on each card, or **Ctrl+click** (⌘-click) the cards. **Shift+click a tick box** ticks everything from the last one you ticked. From the keyboard, **Ctrl+Space** (⌘Space) ticks the selected card and **Shift+arrows** tick a range from it. A plain click on a card still switches to that tab; the bar reminds you: "Ctrl+click cards to select more". While searching, the **Select all N matching tabs** link selects every match; otherwise **Select all N tabs** selects everything shown.
2. A bar floats at the bottom of the screen with the number selected and these actions:

| Action | What it does |
|---|---|
| **Close** | Closes the selected tabs at once. Undo brings them back, and they appear under Recently closed. |
| **Copy links** | Copies their addresses, one per line. |
| **More → Add to workspace ▸** | Adds them to the workspace you pick, or **New workspace with these N tabs…** (web pages only). |
| **More → Move to ▸** | Another window, **New window** (a window of their own, opened behind Windowful tabs, which stays open so you can undo it; in an overlay, with the tab Windowful tabs is drawn over among them, Windowful tabs goes along and closes), the start or the end of their window, or a **Tab group ▸**. |
| **More → Copy as Markdown** | Copies `- [Title](link)` lines, which paste as clickable titles in Notion, Obsidian, GitHub, Slack or Docs. |
| **More → Snooze ▸** | Snoozes them all until the time you choose. |
| **More → Archive** | Archives them all. |
| **More → Put to sleep** | Marks them to be unloaded. |
| **More → Pin / Unpin** | Pins them, or unpins them if they are all pinned already. |
| **More → Mute / Unmute** | Mutes them, or unmutes them if they are all muted already. |
| **More → Bookmark…** | Bookmarks them, in the folder you choose. |

**Clear** (or Esc) deselects everything. When sorted By order, dragging one selected card moves all the selected tabs.

### Duplicates

When the same page is open in more than one tab, the **Open tabs** row shows **N duplicates**, next to Sort. Windowful tabs compares addresses and ignores the `#…` part and a trailing slash.

1. Click it (or the command palette's **Close duplicate tabs**, or the same item in the toolbar button's right-click menu). Windowful tabs shows only the duplicated pages, grouped by page. Each card is marked **Stays** or **Closes**. The copy that stays is the pinned one if any, then one in a tab group, otherwise the one you used most recently.
2. Click **Close N copies**. They close at once; Undo is offered.
3. **Back**, or Esc, leaves the view without closing anything.

### Updated in the background

A tab whose **title or icon changes while you aren't looking at it** gets an orange **Updated** tag: a build or pipeline finished (Azure DevOps and GitHub change the icon), a comment arrived, a count in the title went up ("(3) Inbox"), a page finished a long job. The tag goes once you look at the tab. The **Updated in the background** filter (⚡) shows only those tabs, and the search finds them by "updated".

- Changes in a page's first seconds after it loaded don't count: that is the page settling, not news.
- Settings → Cards → **Mark tabs that change in the background** turns it off.

### New: tabs not visited yet

A tab that opens behind the one you are on (a link opened in a new tab, say) shows a small **New** tag on its card until you visit it.

- The **Not visited yet** filter (◉) shows only those tabs, the search finds them by "new" or "unvisited" (in your language too), and a tab group's tile counts them.
- Tabs the browser puts back as it starts, and tabs coming back that you just closed (Undo, a reopened window), are not new. While a tab says **Back from snooze**, that tag shows instead.
- It is kept in memory only, until you visit the tab or it closes.
- Settings → Cards → **Mark tabs opened in the background as new** turns it off.

### Related tabs

**Alt+L** (⌥L), the card's menu (**More ▸ Related tabs**) or the command palette shows a tab together with the tabs that belong with it, as a view of its own; each card says why:

| Tag | Why |
|---|---|
| **Opened it** | the tab it was opened from (a link you followed) |
| **Opened from it** | a tab it opened |
| **Opened from the same tab** | its siblings: a board's work items, a pipeline's runs |
| **Same page** | another tab of the same pull request, work item or issue (its files, its overview) |
| **Named on it** | a tab whose pull request, work item or issue this page names ("Fixes AB#4567", "SHOP-12", "#42") |
| **Names it** | a tab whose text names this one's pull request, work item or issue |

The last two read [the text the pages show](#searching-inside-pages), so they need Search inside pages on. **Put them in a group** makes them one tab group (Undo takes them out again); **Back**, or Esc, leaves the view. **Alt+B** (⌥B) selects the card of the tab the selected one was opened from, at any time.

### Close the tabs around one

A tab's menu (⋯, right-click, Shift+F10) → **Close multiple tabs ▸** has **Close the N other tabs** (the rest of its window), and, when it has tabs on both sides, **Close the N tabs to the right** and **Close the N tabs to the left**, then **Close the N tabs of …** (its site's, below). The command palette has **Close the other tabs in this window**, **Close the tabs to the right of this one** and **… to the left of this one** for the tab Windowful tabs was opened over. Pinned tabs are never closed, and **Undo** (Ctrl+Z) brings them all back where they were.

### A site's tabs

A tab's menu (⋯, right-click, Shift+F10) and the command palette offer, when its site or project has other tabs:

- **Group the N tabs of …** (in **More ▸**): they go into one tab group named after the site or project ("acme/api", "Shop"), in the tab's window (into the tab's own group when it is in one). Undo takes them out again.
- **Close the N tabs of …** (in **Close multiple tabs ▸**): they all close; Undo brings them back.
- On a web page, **Alt+Shift+F** or its right-click menu's **Show this site's tabs** opens Windowful tabs on them.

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
- **Put the other tabs to sleep** (a card's menu → **More ▸**, or the command palette) does it for every other tab, in every window, at once: not the tab each window shows, tabs playing sound, pinned tabs or those asleep already. They go to sleep when you close Windowful tabs, as above; a note says how many, with **Undo**.
- **Mute the other tabs** (the same places) silences every other tab playing sound, in every window, with **Undo**.
- A workspace's menu has **Put its tabs to sleep**, and Settings can put tabs to sleep [when not used for a while](#tidying-up-tabs-you-dont-use).

### New tab

The **New tab** button in the header opens a new tab in the current window (inside a tab group's view, in that group).

### Open links…

The command palette's **Open links…** opens a box to paste any text into (a mail, a chat message, a list): every web address in it opens once, each in a tab of its own.

- Addresses written without `https://` count too (`example.com/page`, `www.example.org`), and lists separated by commas, semicolons or bars; file names and abbreviations (`README.md`, `main.rs`, `e.g.`) don't. Quotation marks of any language, a trailing ellipsis and the commas and full stops of Arabic, Chinese and Japanese text aren't taken as part of an address. `file:` addresses count only where the browser lets Windowful tabs open them (Chrome with "Allow access to file URLs" on; never Firefox).
- It says how many links it found as you paste. **Open in**: **This window** (behind Windowful tabs), **A new window**, or **A new tab group**. **Open N tabs** (or Ctrl+Enter) opens them; more than 20 at once ask first ("Open 25 tabs at once?": press it again, or **Back**).

### Backup & Restore

**Backup & Restore** in the menu (☰) opens a dialog, like Settings, for keeping everything Windowful tabs knows in a file of your own, and bringing it back (on this computer or another).

- **Download backup** downloads **`windowful-tabs-backup-<date>.zip`** (as Chrome downloads anything: to your Downloads folder, or where you choose). It holds one folder, **`backup`**, with a JSON file for each kind of data: `notes.json` (the notes on tabs), `titles.json` (the [names you gave tabs](#rename-a-tab)), `bookmark-notes.json` (the notes on bookmarks, each with its bookmark's address and folder), `stars.json`, `highlights.json` (the [highlights](#highlights) on pages, with their notes), `sticky-notes.json` (the [sticky notes](#page-tools) on pages, with their places), `drawings.json` (the [drawings](#page-tools) on pages, with their places and pictures), `bookmarks.json` (all your bookmarks and folders), `archive.json`, `snoozed.json`, `workspaces.json` (each workspace with its name, icon, colour, shortcut, its own tabs and its rules), `snippets.json` (your [snippets](#snippets), with their abbreviations, folders and use counts), `form-sets.json` (the [Form filler](#page-tools)’s saved sets, with their sites and keys), `site-code.json` (your [Site CSS & JS](#site-css--js) rules, in their order), `hidden-elements.json` (the elements [Hide elements](#page-tools) keeps hidden, with their sites or pages), `request-rules.json` (your [Request rules](#request-rules), in their order; not the ones for only one tab), `environments.json` (the sites' addresses for [Switch environment](#page-tools)), `watches.json` (your [watched pages](#watched-pages), with what they last said and their changes), `download-rules.json`, `download-plan.json` and `download-settings.json` (the download manager’s rules, planned downloads and settings), `responsive-devices.json` (the sizes chosen in [Responsive views](#page-tools)), `settings.json` (all of them, the newer ones too) and `info.json` (the Windowful tabs version, the date and the backup’s format, its `schema`). Drawings keep their pictures inside the backup, so they come back as they were. Previews and other caches, what the search learned, the text of pages, the closed tabs list and the photo editor’s unsaved picture are not included, nor what lasts one browser session or belongs to this computer's windows: the names of windows, the tabs that only joined a workspace (until they close), and which tabs are New or Updated.
- **Choose backup folder…** restores from the `backup` folder (unzip the backup first); **Choose .zip file…** restores from the zip itself.
- **First it shows what the backup holds**: when and by which version it was made, and a row for each kind with how many there are (bookmarks, notes, highlights, sticky notes, drawings…). Untick a kind to leave it out. Where it makes sense, **Replace what’s here** deletes what you have of that kind first, so you get exactly the backup’s (if that fails, say for want of room, what you had is put back). **Restore** restores what is ticked; **Cancel** changes nothing. Backups made by older versions restore as before (their format is brought up to date as they are read); one made by a newer version restores what this one knows, and says so.
- **A restore only adds**, unless you chose **Replace what’s here**. Nothing else you have is ever deleted, and nothing is made twice:
  - a bookmark that is here already is skipped: one of exactly that address (`…#inbox` and `…#sent` are two pages) in the same folder, or else in any folder (you moved it). Each bookmark you have stands for one in the backup, so a page you kept in two folders comes back in both;
  - a folder goes into the one of the same name in the same place, so there is no second "Work", and a folder is only made when something goes into it (one you moved doesn't come back empty);
  - a bookmark Chrome refuses (an address it calls invalid) is left out, and the rest is still restored; bookmarks managed by your organization are never copied;
  - a star, a tab's name, an archived tab or a snoozed tab that is there already is skipped (as is a snooze whose time has passed);
  - a workspace is added when none here has the same name, keeping its shortcut when no workspace here has that digit; one that has the same name gets the backup's tabs it doesn't have yet (a backup made before 6.25 brings each workspace's pages back as its tabs);
  - a **note** in the backup goes over the note on the same page, and a **bookmark note** over the note on the same bookmark (the bookmark of that address in that folder, when it is bookmarked more than once); notes keep the time they were written;
  - a **highlight** is added to its page; one that is there already takes the backup's colour and note;
  - a **drawing** is added to its page; one that is there already stays as it is;
  - a Form filler **set** is added unless one of the same name is there for the same site and pages, keeping its key when no set of that site has that digit;
  - a **Site CSS & JS rule** is added after yours unless the very same one is there; one with a script comes in turned off (the dialog says how many), so it runs only once you turn it on;
  - a **request rule** is added after yours unless the very same one is there, always turned off (the dialog says how many), so no request changes until you turn it on;
  - when the stars, notes, tab names or snoozed tabs are at their limit, what doesn't fit is left out: the ones you have stay.
- **Settings** are restored only when you tick **Also restore Settings** (they then replace your current ones; a value that isn't valid leaves that setting as it is).
- A folder holding several backups gives the newest one, never a mix of them. A file that isn't a backup (or a damaged zip) says so, and changes nothing.
- Two restores never run at once (from two windows, say): the second waits for the first, so it makes nothing twice.
- Afterwards the dialog says, for each kind, how many were added, updated and skipped. Restoring the same backup again changes nothing.
- The backup never leaves your computer by itself: it is a file you keep, like any download.

### Updates

**Settings** → **Version** shows the version you run, how it was installed (from a store, or **unpacked** from a folder) and when Windowful tabs last looked for a newer one. It looks each time you open the category; **Check for updates** looks again. When a newer version is out, it says so, shows what is new in it (every release between yours and the newest, from the [changelog](CHANGELOG.md)) and turns on **Update now**.

- **Check for a new version when the switcher first opens after the browser starts** (on by default): the first time you open the switcher after starting the browser, Windowful tabs looks for a newer version. If there is one, a small notice in the switcher's top corner says so, with **Update now**, **What’s new**, **Remind me later** (a day later) and **Skip this version** (said again only for a newer one). It never takes the keyboard from the search box: **Tab** reaches it, **←** / **→** move along its buttons and **Esc** closes it. A screen reader hears it politely.
- **Also check once a day in the background** (off by default).
- While a newer version waits, the toolbar icon has a dot after its tab count.

**Update now** (in Settings or in the notice) opens a dialog that shows each step as it happens: the check, a backup of your data (the same zip as [Backup & Restore](#backup--restore), saved to Downloads first), the download or `git pull`, writing the files, checking the new version, and the reload. A step that fails is said in plain words, with **Retry** and **Copy details** (what was done, to paste into an issue). After the reload, the switcher says **Updated to** the new version and shows its notes ([What’s new](#opening-windowful-tabs)).

How it updates depends on how Windowful tabs was installed:

- **From the Chrome Web Store or Firefox Add-ons:** the store updates it. **Update now** asks the store for the newest version and reloads into it; nothing is downloaded from GitHub.
- **Unpacked from a git clone (Chrome or Firefox):** through the **update helper** below, which runs `git pull --ff-only` in the folder (and, for Firefox, builds `dist/firefox/` again, as `npm run firefox` does).
- **Unpacked from a downloaded zip (Chrome):** Windowful tabs writes the newest files into its folder itself. In **Settings** → **Version** → **Folder to update**, click **Choose the folder…** and pick the folder you loaded (the one with `manifest.json`); Chrome asks whether Windowful tabs may change it. It checks that the folder holds this extension (its name and version), then on **Update now** downloads the newest code from GitHub (`codeload.github.com`), writes what changed, deletes what was removed, keeps a copy of every file it replaces (in the browser's private storage) and puts them all back if anything fails part-way. It leaves `.git`, `node_modules` and the other files that aren't part of the extension alone, and warns you first if the folder is a git checkout (the helper is the better way there). The folder is chosen in the switcher's own window: from the overlay over a page, that window opens for you.
- **Otherwise** the dialog shows the steps by hand: `git pull --ff-only` in the folder, or the zip from GitHub unpacked over it, then the reload button on Windowful tabs' card at `chrome://extensions` (Firefox: `about:debugging`).

#### The update helper

A small program that lets Windowful tabs run `git pull` in the folder it was loaded from (the browser's [native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)). It is set up once, for your user only, from a terminal in the extension's folder; **Settings** → **Version** → **Update helper** shows the command with your copy's id filled in, with a **Copy** button:

- **Windows** (Chrome, Edge and Firefox; nothing to install, it runs on the Windows PowerShell that comes with Windows): `powershell -NoProfile -ExecutionPolicy Bypass -File native-host\install.ps1 -ExtensionId <id>`. It copies the helper to `%LOCALAPPDATA%\WindowfulTabs` and registers it under `HKEY_CURRENT_USER` (no administrator rights).
- **macOS and Linux** (Chrome, Chromium, Edge, Brave and Firefox; needs `python3`: on macOS `xcode-select --install`, on Linux the `python3` package): `sh native-host/install.sh <id>`. It writes the browsers' native messaging manifests in your home folder.
- Then click **Allow talking to the helper** in **Settings** → **Version**: the browser asks whether Windowful tabs may talk to programs on your computer (the optional `nativeMessaging` permission; Firefox asks from the switcher's own window). **Test the helper** says whether it answers, with the folder's branch and version. If Chrome says to reload the extension after allowing it, reload it once at `chrome://extensions`.
- To remove it: `powershell -NoProfile -ExecutionPolicy Bypass -File native-host\uninstall.ps1` (Windows) or `sh native-host/uninstall.sh` (macOS, Linux), and turn the permission off in the browser's extension details if you like.

What the helper does, and doesn't:

- It knows one folder, the one it was installed from, written into its settings at install. It answers only three requests (`status`, `version` and `pull`) and runs only `git` (and, for Firefox's build, `node scripts/firefox.js`) in that folder, never a command sent to it, and never through a shell.
- Only Windowful tabs may talk to it: the browsers start it only for the extension ids it was installed for.
- `pull` is `git pull --ff-only` and stops, changing nothing, when the folder has changes of yours (`local-changes`), its branch has commits of its own (`diverged`), it isn't a git checkout, git isn't installed, there is no network, or the remote asks for a password (`auth`: git never prompts). The dialog says which, and shows the steps by hand.

Limits:

- A store's copy updates only through its store: the GitHub updater, the helper and the folder writing never apply to it (the stores' rules).
- Firefox has no folder picker: an unpacked Firefox copy updates through the helper or by hand. A temporary add-on (`about:debugging` → **Load Temporary Add-on…**) may not come back after the reload; if the dialog says the reload seems stuck, click **Reload** on its card in `about:debugging`.
- Chrome forgets the folder's permission when the browser restarts and asks again at the next **Update now**.
- The update comes from the `master` branch on GitHub (`maxiikk/tabazing`); looking for one reads `raw.githubusercontent.com` (its `manifest.json`, sending only the ETag of the last answer, and its `CHANGELOG.md`).

### Settings

Choose **Settings** in the menu (☰, at the top left). Settings opens as a dialog over the dimmed switcher, with its title and a **×** at the top, the categories down the left and the chosen category's settings on the right (they scroll inside on a short window). In a window narrower than about 640 px the categories become a row of tabs above the settings. **↑** / **↓** (and **←** / **→** when they are a row), **Home** and **End** move between the categories; **Tab** goes on into the settings. Windowful tabs opens Settings on the category you last used. **Esc**, the **×** or a click outside the dialog closes it, and the keyboard focus goes back to the menu button (☰). Every change is saved at once; a new language redraws Settings in it straight away.

**Searching Settings.** The search box at the top of Settings (**/** or **Ctrl+F** goes to it) finds a setting in every category at once: by its name, its note, its choices and other words for it, in your language and in English ("dark" finds the theme, "hotkey", "shortcut" or "keybind" the shortcuts, "weather" or "city" the weather's place, "incognito" private windows). Capitals and accents don't matter ("θεμα" finds Θέμα). What matches shows under its category's and section's names, the words marked; the rest hides. **↓** goes from the box to the settings found and **↑** / **↓** through them (a choice opens with **Enter**, **Space** or **Alt+↓**); **Esc** empties the box, a second **Esc** closes Settings, and choosing a category empties it too. When nothing matches, it says so, with **Clear search**. The [command palette](#command-palette) finds settings too: type two letters or more of one ("theme", "lite") and **Settings › Theme** opens Settings on it, scrolled to it, with a brief flash.

| Category | Setting | Options |
|---|---|---|
| Appearance | **Language** | Auto (Chrome's language), English, Ελληνικά, Deutsch, Italiano, Français, Español, Русский, العربية, עברית, Română. |
| | **Theme** | Match system (default), Dark, Light, **Midnight** (true black, for OLED screens), **Ocean** (deep blue), **Forest** (deep green), **Paper** (a warm light one) and **High contrast** (black and white, every edge light and solid, the focus a full ring of the accent). In the light ones the selected card's edge, focus rings and other outlines use a darkened accent so they stay visible. The command palette switches to any of them ("Theme: Ocean"). |
| | **Accent colour** | A set of colour swatches, or **Pick any colour**. |
| | **Animations** | On (default). Off: nothing moves or fades, everything shows at once (as Lite mode, but with the previews). |
| | **Show the media player** | On (default): the player in the header while something plays. |
| | *Weather:* **Show the weather in the header** | On (default): the [weather](#weather) button, once you choose a place (until then, a cloud that opens the search). |
| | **Units** | Automatic (default: °F and mph where your browser's language is from the United States, Liberia or Myanmar, °C and km/h elsewhere), Metric or Imperial. |
| | **Place** | The place chosen, and **Choose a place** / **Change place**, which opens the search. |
| Cards | **Card style** | **Rich** (default: screenshots, every button on hover, the tags), **Simple** (the site's icon and only ×) or **Plain** (the title row alone: no picture, no buttons, no tags) set the three settings marked * below at once; any other mix of them shows as **Custom**. |
| | *Size:* **Card size** | Default, Small, **Large** (about 420 px wide, for big screens; the History view's cards follow it), List (one line per tab, no screenshot). |
| | **Picture height** | Tall (16:10, default) or Short (16:7: more cards on the screen). |
| | **Spacing** | Comfortable (default) or Compact (less room in and between the cards). |
| | **Text size** | Small, Normal (default) or Large: the cards' titles, site names, tags and notes. |
| | **Title lines** | Two lines (default) or one line, on the default-size and large cards. |
| | *What a card shows:* **Picture** * | A screenshot of the page (default), the site's icon (big; no screenshots are read), or none (each card is a row with its title, at its size's width). |
| | **Lite mode** | Off (default). On: icons instead of screenshots, none taken, nothing animates. |
| | **Site name beside the title** | When there's room (default: wide cards without tags), always, or never. |
| | **Show site icons beside the titles** | On (default). |
| | **Show tags on cards** * | On (default). Off: no tags at all (window, tab group, site, "days ago", Updated, New, workspace…). |
| | **Show what Azure DevOps, GitHub, GitLab, Jira and Wrike pages are** | On (default): the "PR 42", "#4567", "Build 901" tags. |
| | **Show "days ago" tags** | On (default): the "3 days ago" tags on cards. |
| | **Show when each tab was last used** | Off (default). On: "5m ago", "2h ago" on every card, instead of "days ago". |
| | **Mark tabs that change in the background** | On (default): the "Updated" tag and filter. |
| | **Mark tabs opened in the background as new** | On (default): the "New" tag and filter. |
| | **Show the first line of a tab's note** | On (default): at the foot of its picture (in a row, after its title). |
| | **Edge the cards of grouped tabs in their group's colour** | On (default), outside that group's own view. |
| | **Dim sleeping tabs** | On (default). Off: they look like the others, with only "Asleep" on them (in a row, a moon). |
| | **Show the numbers 1–9 on the first cards** | On (default). Off: Alt+1–9 still switch to them. |
| | *Buttons and menus:* **Buttons on cards** * | Shown on hover (default), always shown (the quick buttons in a row under the picture), only × (to close), or none. Every action stays in the card's menu: right-click the card, press Shift+F10 or the menu key, or touch and hold it. |
| | *Tabs, groups and windows:* **Pinned tabs first** | On (default): pinned tabs lead every sort order. |
| | **Show Recently closed** | On (default): the Recently closed section below the open tabs. |
| | **Show Snoozed** | On (default): the Snoozed section. |
| | **Show the window list (with tabs from all windows)** | On (default): the list of windows on the left. |
| | **Show tab groups as tiles**, **Alt+Q / Alt+W go round inside a tab group** | See [Tab groups](#tab-groups). |
| | **Show tabs from all windows** | Off: only the window you open Windowful tabs in. On: every window, with the window list on the left. |
| Search | **Search inside pages** | On (default): find open tabs by the text they show (see [Searching inside pages](#searching-inside-pages)). |
| | **Include history** | On (default): search your browsing history. |
| | **Include bookmarks** | On (default): search your bookmarks. |
| | **Include the archive** | On (default): archived pages in the search's list. |
| | **Include recently closed tabs** | On (default): tabs and windows closed in the last 7 days in the search's list. |
| | **Results in the list** | 8, 14 (default) or 24 rows at once (a filter shows up to 60). |
| | **Learn from the results you choose** | On (default): what you chose comes first the next time. **Forget what the search has learned** empties it. |
| Command palette | *Look and layout:* **Theme** | Same as Windowful tabs (default), **Glass** (see-through, the page blurred behind it), **Nord**, **Solarized** (light), **Dracula** and **Terminal** (green on black, monospaced). |
| | **Place on the screen**, **Width**, **Rows** | Top (default), middle or bottom; normal (default), narrow or wide; comfortable (default) or compact rows. |
| | **Show icons**, **Show the second line**, **Show the keys at the bottom** | On (default). |
| | *What it lists:* **Where it looks when it opens** | All (default), Actions, Tabs, Bookmarks, History or Calculator (see [Command palette](#command-palette)). |
| | **Actions under headings**, **Recently run actions near the top**, **Number the first nine rows**, **Show the actions' shortcuts** | On (default). |
| | **Open with the last search** | Off (default). On: the palette opens with what you typed last, selected (typing replaces it). |
| | **Search the web with a keyword** | On (default): `yt cats` and the others. |
| | *Your pins and shortcuts* | Your shortcuts, each with **×**, and how many actions are pinned; **Unpin all**, **Remove all shortcuts**, **Forget recent actions and searches**, **Open the command palette**. |
| Behaviour | **Always open in its own window** | Off (default): over the page you are on when Chrome allows it. On: always in its own popup window. |
| | **Put tabs to sleep when not used for** | Never (default), 1 hour, 4 hours, 1, 3 or 7 days (see [Tidying up](#tidying-up-tabs-you-dont-use)). |
| | **Move tabs into the archive when not used for** | Never (default), 7, 14 or 30 days. |
| | **Switch to the open tab instead of opening a page twice** | Off (default) (see [A page open twice](#a-page-open-twice)). |
| | **Show Windowful tabs in Chrome's right-click menus** | On (default): its items on the right-click menus of pages and links (see [Right-click menus](#right-click-menus)). Off: none there; the toolbar button's menu keeps its own. |
| | **Show JSON responses in a viewer** | On (default): raw JSON pages open in the [JSON viewer](#json-viewer). Off: the browser shows them as it would (in Firefox, its own viewer still shows the ones it takes). |
| | **Open Windowful tabs when Chrome starts** | Shows all your tabs, where you left off, a few seconds after Chrome opens. |
| | **Take the tour** | Shows the [guided tour](#opening-windowful-tabs) again. |
| | *Private windows*: **Change it in Chrome’s extensions** | Says whether Windowful tabs runs in Incognito windows, and opens its page in `chrome://extensions`, where **Allow in Incognito** is (Firefox: its note says where to allow it). See [Installation](#installation). |
| | *Picture in picture* (Chrome): **Keep a video playing in picture in picture when you switch away from its tab with Windowful tabs** | Off (default). On: see [Picture in picture](#picture-in-picture). |
| | **Close picture in picture when you return to its tab** | On (default). |
| | **Also when you switch tabs any other way (where the browser supports it)** | Off (default): Chrome's own automatic picture in picture for a video playing with sound. |
| | **10-second skip buttons in the picture in picture window** | On (default), unless the site has its own. |
| Workspaces | *How they behave:* **A closed workspace's tabs open** | In the window you are in (default), or In a new window (see [Workspaces](#workspaces)). |
| | **New tabs opened from a workspace** | Join it until they close (default), Stay in it, also after they close, or Stay out of it. |
| | **When you switch to another workspace, the tabs of the one you leave** | Stay open (default), Go to sleep, or Close, staying in it. |
| | **Load a reopened workspace's tabs only when you go to them** | On (default). |
| | **When one of its tabs goes to another page, the workspace keeps the new page** | On (default). |
| | **Tag tabs with their workspace outside its view** | On (default). |
| | *Your workspaces* | Each as a card: its name, icon, colour, shortcut (Alt+Shift+1–9), its tabs, and what it takes in by itself (**Also include automatically**: addresses, tab groups, pinned tabs); switch to it, open it in a new window or close it, duplicate, move, delete. **New workspace** makes one. |
| Time on sites | *Counting:* **Count the time spent on sites** | On (default) (see [Time on sites](#time-on-sites)). Turning it off offers to delete the time counted. |
| | **Stop counting when I'm away for**, **Keep counting while the tab plays sound** | 1, 2 (default), 5, 10 or 15 minutes; on (default). |
| | **Keep the time for**, **Weeks start on** | 30, 90 (default), 180 or 365 days; as in your language (default), Monday, Sunday or Saturday. |
| | *Focus mode:* **Focus for**, **Then a break of**, **Rounds**, **Sites blocked while focusing** | 15, 25 (default), 30, 45, 50, 60 or 90 minutes; no break, 5 (default), 10, 15 or 20 minutes; 1 (default) to 8 rounds; your focus list, with suggestions. |
| | *Daily limits:* **"5 more minutes" a day**, your limits | Never, once (default) or twice; each limit, to edit or remove. |
| | *Hidden from the stats*, **Delete all the time counted** | The sites left out of the dashboard; deletes every site's time, asking first. |
| Link preview | *Opening a preview:* **Link preview** | On (default): links open in a [link preview](#link-preview) with the key or gesture below. |
| | **Open a preview with** | Shift+click (default), Alt+click, Long press, Hover while holding Shift, Hover while holding Alt, Hover, Drag the link a little, or Middle-click. Right-click → **Preview link** always works. |
| | **Hover for** | 0.3, 0.5 (default), 0.8 or 1.2 s, for **Hover**. |
| | *The preview:* **Size**, **Place**, **Theme** | Small, Medium or Large, or As you last left it (default); in the middle (default), beside the pointer, or docked on the right or left; like the page (default), light or dark. |
| | **Dim the page behind the preview** | On (default). |
| | **Remember the size and place for each site** | Off (default): one size and place for all. |
| | **“Open in a new tab” puts it** | Next to the page (default) or at the end of the window. |
| | *Sites where it’s off* | Each with **×** to turn it on there again, and a field to add one. |
| Storage | *What’s kept on this computer* | How much each feature keeps (notes, sticky notes, drawings, Site CSS & JS, request rules, closed and snoozed tabs, downloads with their unfinished turbo parts, the photo editor’s unsaved picture, caches and previews, time on sites, the rest), largest drawn as a bar, and how full each place with a limit is (the extension’s storage when it has one, the session storage, the site’s data). Past 80% it warns, here and once a day as Windowful tabs opens (with **Open**, which opens this category). **Clean up** beside what can go: the closed tabs list, the photo editor’s unsaved picture, finished download records and leftover turbo parts (each asked first), pictures and pages no drawing uses, and the caches (they fill again as needed). |
| | *Pictures:* **Largest picture side** | 1024, 2048 (default) or 4096 px: a picture put on a page with Draw is made smaller to fit, and saved as WebP or JPEG (or PNG when it has see-through parts and comes out smaller); it says how big it is now. |
| Shortcuts | **Shortcuts on web pages (Alt+Shift with a letter or a digit)** | On (default): Alt+Shift+C, S, Z, F, J, P, M, D, A, `, ], [ and 0–9 on web pages (see [Shortcuts on web pages](#shortcuts-on-web-pages)). Off: these keys are the pages' own. |
| | **Chrome shortcuts** | Previous card (Alt+Q), Next card (Alt+W), Open and stay (Alt+E), Command palette (Alt+R) and Picture in picture (no key until you give it one), each with the key Chrome has for it now, or **Not set** (then the key works only on web pages). Chrome lets you change them only on its own page: **Change**, or **Change in Chrome**, opens `chrome://extensions/shortcuts`. The list reads the keys again when you come back to Windowful tabs' window. |
| | **Inside Windowful tabs** | The keys that work inside Windowful tabs, the same list as the ⓘ card. |

Settings, the sort order, your workspaces and your stars, notes, tab names and snoozed tabs are remembered between sessions.

### Messages and errors

Short messages appear at the bottom ("Copied 5 links", "Closed 2 tabs · Undo"); while the actions bar shows, they sit just above it. When Chrome refuses something, the message says what failed ("Couldn't close that tab", "Couldn't move the tabs", "Couldn't pin or unpin the tab", …) instead of a generic error.

### Feedback prompt

After you have used Windowful tabs for a while, it may ask once "How is Windowful tabs working for you?". Your answer stays on your computer. The buttons only open a page (a Chrome Web Store review, or a short survey) in a new tab, where you decide what to send. **Don't ask again** stops it.

### Accessibility

Everything works from the keyboard, and screen readers hear what each card, row, button and field is. Windowful tabs checks itself with the same axe-core rules its **Accessibility check** uses (WCAG 2.2 A and AA, and best practices), in the dark theme, the light one and right to left. Two things are left as they are on purpose: the small buttons on a card or a row are for the mouse (the keyboard reaches the same actions through the card's menu and shortcuts), and while you search, the cards that don't match fade far back (the ones that match stay at full contrast).

**The arrow keys** move through every group of buttons, wherever there is one: the media downloader (its parts, kinds and rows), the bars around the cards (the windows, the workspaces, Sort and the filters, the selection's actions) once you reach them with **Tab**, the chips, toggles and colour swatches of the views and dialogs (the workspace's emoji and colours, the weather's units, hours and days, the usage, focus, watch, highlights and sticky notes filters), the pages (the network log's kinds, the download manager's views, column heads and selection bar, the responsive views' devices, the request rules' presets, Image tools' name tokens) and the page tools (their toolbar and panels, the selection toolbar and its **More** menu, a sticky note's buttons, the accessibility check's severities). A group is one **Tab** stop, so **Tab** goes on to the next group, and comes back to the item you left. **↑ ↓** move in a list, **← →** in a row (the way they point in Arabic and Hebrew), all four in a grid by the rows it shows at that width, **Home End** to the first and last; menus and choices of one go round, the rest stop at the ends; in the downloader's kinds and rows and the **More** menu, typing a letter jumps to the item it starts. Greyed-out items are skipped. Text fields, number fields, sliders and lists keep their arrows (**↓** goes from a search box to its results), and **Alt**, **Ctrl** and **⌘** with an arrow do what they did before.

---

## Privacy and permissions

The full privacy policy, as given to the Chrome Web Store and Firefox Add-ons: [store/privacy-policy.md](store/privacy-policy.md).

- **Nothing about your tabs leaves your computer.** Windowful tabs contacts other addresses only when you ask it to:
  - The command palette's money and weather answers, when you type such a question, and the selection's money line, when you select an amount of money on a page: `open.er-api.com` for today's exchange rates (nothing is sent but the request; they are kept for six hours), and Open-Meteo's `geocoding-api.open-meteo.com` and `api.open-meteo.com` for the weather (the place you typed, and then that place's coordinates). No cookies go with them.
  - The header's **weather**, once you choose a place: Open-Meteo's `api.open-meteo.com` for the forecast (only the place's coordinates, rounded to about 10 m, and the units), and `geocoding-api.open-meteo.com` for the names you type in its search. No cookies, no key, nothing about you or your tabs.
  - The **media downloader**, when you open it on a page: it asks that page's site (and the player it embeds) for its media, as the page itself would, with your cookies for that site, and downloads the files you choose from where they are. For a song found on YouTube Music, it searches YouTube Music for the song's title and artist. Converting, joining and zipping happen on your computer.
  - **Watched pages**, only the ones you chose to watch: each is downloaded from its own site at the interval you set, with your cookies for that site, as your browser would load it (or read from its open tab, without downloading it). What it says is compared on your computer.
  - A **link preview** loads the page you chose to preview from its site, as opening the link would. Nothing goes anywhere else.
  - The selection's **Ask**, **Search the web** and **Open in Google Translate** send the selected text (and, for Ask, the page's title and address) only when you click them, by opening the assistant, your search engine or Google Translate in a new tab. **Translate** itself and **Read aloud** run on your computer.
- Even the pages' font (Roboto) comes with the extension. The only web pages Windowful tabs ever opens are the ones you click, such as the review link.
- **What is stored, and for how long** (all in Chrome's local extension storage, on this device):
  - **Page previews** are kept by page address. A preview no open tab uses is deleted **7 days** after it was last captured or used. Storage is capped at 300 previews (plus up to 80 sharp copies for the big preview).
  - **Closed-tabs log:** address, title and icon of tabs you closed (and the name and colour of the tab group each was in), kept **7 days** (up to 200 entries), for search.
  - **Stars, notes, the names you gave tabs and snoozed tabs** (address, title or name, time, and a snoozed tab's group name and colour) until you remove them (up to 1000 names, the oldest going first). **Notes on bookmarks** are kept by bookmark, on this computer only, until you remove them or the bookmark.
  - **Highlights**: the page's address and title, and for each highlight its text, the few words before and after it, its place on the page, its colour, its note and when it was made, until you delete it (up to 2000 pages, the ones changed longest ago going first).
  - **Workspaces**: their names, icons, colours, shortcuts, their tabs (address, title, pinned, when last shown), addresses and tab group names, and which one is in use (and the one before); and the open tabs that joined one until they close (the workspace, the address, pinned), so they join it again when the browser puts them back.
  - **Snippets**: their names, abbreviations, folders, text, how often and when each was last used, and their settings (expanding, the sites where it is off), until you delete them. A short copy of the abbreviations alone (`snippetKeys`) is what the pages' listener reads; the text of a snippet goes to a page only when you put it there. What you type in pages is never kept or sent anywhere: only the last few characters before the caret are compared with your abbreviations, on the page itself.
  - **Window names** you gave: the name and the addresses of the window's first 20 tabs (to recognize it after a restart), while the window is open, and for a day after the last window closed.
  - **Settings and sort order**, the first-run, nudge and feedback-prompt counters, the version whose release notes What's new showed last, the ids of the last few command-palette actions you ran, and what the History and Bookmarks views bring back (the history's look and time range, the open folders and the selected row; not their searches).
  - **Quick answers** in the command palette are worked out on your computer, except money and the weather (above). The last exchange rates read are kept on this device; the weather is kept in memory for fifteen minutes.
  - **The header's weather**: the place you chose (its name, region, country and coordinates) with your settings, and its last forecast (to show it at once), until you choose another.

  - **Tab usage order**, and the tab group Windowful tabs is showing, kept only in memory and cleared when Chrome closes.
  - **Private windows** (when you allow Windowful tabs in them): nothing of theirs is kept, apart from what you choose to keep yourself (a download’s file); what the media downloader found on a private tab is kept only in memory, and gone when the browser closes.
  - **Recently closed entries you removed from the list** (their address and when), for a month.
  - **What each tab is playing** (title, artist, playing or paused, which buttons the site offers) for the media player, kept only in memory and forgotten when the tab closes or loads another page.
  - **The download manager**: its settings and rules on this device, the planned downloads (address, name, when) until you remove them, the downloads waiting to resume until they do, and the turbo downloads (address, name, how far each part is) with their file in the extension's private storage until it is saved to Downloads or cancelled, and which of the media downloader's files came from which job (to download one again), until the download leaves the list. The list itself is the browser's own download history: **Remove from the list** and **take finished downloads off the list after…** erase entries from it, never files. Pictures' previews are loaded from where the picture was downloaded (Settings → Downloads can turn them off).
  - **The photo editor's work**: the picture being edited and its layers, in the extension's private storage on this computer, so a refresh loses nothing; one picture at a time (the next one replaces it), until you **Discard** it.
  - **The text each open tab shows** (its first 15,000 characters), for searching inside pages: kept only in memory, never on disk, forgotten when the tab or the browser closes, or when Settings turns it off.
  - **What the search learned**: which result you chose for which words (a few hundred at most, each counting less over the weeks), until you forget it in Settings.
  - **Which tabs changed in the background**, and which opened behind and are **New**, kept only in memory until you look at them.
  - **Which open tab is which workspace's**, which window is a workspace's own, and what the browser's right-click menus show: kept only in memory, cleared when the browser closes.
  - **Recent colours**: the last 24 colours you picked with the page tools' colour picker (not those picked in a private window), until you clear them.
  - **The media downloader**: its settings (folder, name pattern, connections, speed limit, sort, conversion…) and which rows you downloaded (their addresses, the last 3000, until **Forget what I downloaded**) on this device; the media a tab was seen to load, what sites answered (for five minutes) and the downloads waiting for the download manager, only in memory.
  - **Time on sites**: for each day, the time and visits per site (the site's name only, never a page's address), per hour, and the focus time, kept **90 days** (Settings: 30 to 365), until you delete it or turn counting off and ask; today's "5 more minutes" and "Ignore the limit today", and the focus session running. The time on the active site not counted yet is kept only in memory. Your limits, focus list and hidden sites are settings.
  - **The network inspector**: only its settings (columns, their widths and order, sort, preserve log, where it opens, how many requests it keeps, the time and size formats, whether it captures bodies) on this device. The requests it captures (addresses, headers, cookies, bodies, timings) stay in the inspector page's memory only and are gone when it closes; nothing is stored or sent anywhere unless you copy or export it. **Fetch the response again** and **Replay** ask the page's site again, as the page did.
  - **Watched pages**: each watch's page (address, title), name, part (its CSS selector), alert and options, what the part said when last checked (up to 20,000 characters), its last 30 changes (the changed words, with a few words around them), its last 60 numbers for the chart, and when it was checked; until you delete the watch. A watch being added while you pick its part, and the tabs the picker is open in, are kept only in memory.
  - **Link preview**: its settings and the sites where it is off, with your other settings; the size and place you last gave a preview (and, with **Remember the size and place for each site**, those of the last 100 sites, by site name, not address), on this device. Which tab has a preview open, and of what, only in memory until it closes.
  - **Site CSS & JS**: your rules (name, where each applies, its CSS and JavaScript, when and where its script runs, on or off, their order) on this device, until you delete them; a copy of the rules’ CSS with where each applies, which the pages read as they load. The errors a script threw are kept only until the browser closes.
  - **Request rules**: your rules (name, what each does, where it applies, where it redirects, its mock body, its headers, on or off, their order, whether all are paused) on this device, until you delete them; a rule for only one tab until that tab closes. How often each rule applied, the browser’s errors and which tabs are throttled are kept only until the browser closes. Nothing is sent anywhere: the rules are handed to the browser, which applies them itself.
- **Archived tabs** are ordinary Chrome bookmarks, so they sync with your Chrome account if you have bookmark sync turned on.

| Permission | Why Windowful tabs needs it |
|---|---|
| `tabs` | List your tabs and their titles and addresses, and switch, close, move, sort, pin, mute, reload, duplicate and unload them, and open a workspace's tabs. |
| Host access to all sites (`<all_urls>`) | Take a screenshot of the visible tab for its preview, show the switcher as an overlay on the page, catch Alt+Q on web pages when Chrome's shortcut is unavailable, see what a page is playing for the media player, read the text a page shows for searching inside pages (kept in memory only), find and download a page's media for the media downloader, and take the screenshot the page tools' colour picker and QR scanner read. Notice the keys and clicks that open a link preview (it does nothing else until one does), and show the preview over the page. |
| `scripting` | Put the overlay, the Alt+Q listener, the "Windowful tabs is ready" card and the "Looking for a tab?" note into pages, press play, pause, previous or next in a page from the media player, look for a page's media (and ask its site from inside it) for the media downloader, and run the page tools (the colour picker, the inspector, measuring, the QR codes found) in a page when you ask, listen for your snippets' abbreviations in text fields and put a snippet in, show the JSON viewer in a page that is a JSON response, and put your [Site CSS & JS](#site-css--js) rules’ CSS in the pages they apply to as they load (only on those). |
| `storage` | Save previews, stars, notes, highlights, sticky notes, drawings, tab and window names, snoozed tabs, workspaces, snippets, settings and the closed-tabs log on this device. |
| `unlimitedStorage` | Lift Chrome's 10 MB storage limit so the sharp copies used by the big preview fit. Previews are still capped and expire. |
| `favicon` | Show each site's icon on its card and in search results. |
| `sessions` | List recently closed tabs and windows, and restore them with their history. |
| `alarms` | Wake up at the right time to start planned downloads and resume interrupted ones, to reopen snoozed tabs, to look for tabs to tidy (when Settings asks for it), to swap the right-click menu's "This evening" and "Tomorrow evening", to check watched pages, and, for Time on sites, to count the time every minute, reach a daily limit on time, and end a focus session or its break. |
| `idle` | Stop counting the time on a site while you are away from the computer (Time on sites). It only learns whether you are active, idle or locked. |
| `bookmarks` | Keep the "Tabs Archive" folder, search your bookmarks, and show, add, edit and delete them in the Bookmarks view when you ask. |
| `cookies` | Show, edit, delete and clear the cookies of the page's site in the page tools' **Site data**, only when you open it. |
| `search` | Search the selected text with the search engine you chose in your browser, when you click the selection's **Search the web**. |
| `history` | Search your browsing history from the search box, show it in the History view, and remove a page from it when you ask. |
| `tabGroups` | Show your tab groups (their names and colours) as tiles, make the groups you ask for (a site's tabs, links opened together), and keep a tab in its group when Undo reopens it. |
| `contextMenus` (Firefox: `menus`) | Add the Windowful tabs items to the right-click menus of pages, links and the toolbar button (and, in Firefox, of tabs). It asks for nothing more. |
| `downloads` | Save the files you choose in the media downloader to your Downloads folder, list, pause, resume, retry, cancel and erase every download in the download manager, and save them where its rules say. |
| `downloads.open` | Open a finished download from the download manager (Chrome asks for nothing more: it is part of `downloads`). |
| `downloads.ui` | Hide the browser's own download bubble when Settings → Downloads asks for it (Chrome; nothing more is asked). |
| `webRequest` | See which media files and streams a tab loads, so the media downloader can list what its players hide, and list a tab's requests in the network inspector while it is open. It only watches; it changes nothing. |
| `declarativeNetRequestWithHostAccess` | Send the page's address as the referrer when the media downloader asks a site or downloads a file that needs it, as the page itself would. For a **link preview**, let the page you chose show inside the preview although its site refuses to be shown in other pages: while that preview is open, and only for the frames Windowful tabs' own preview loads in that one tab, the site's `X-Frame-Options` header and its `Content-Security-Policy` header (the one that names `frame-ancestors`) are left out. Pages framing each other anywhere else are untouched, and the rule is gone when the preview closes. Apply your own [Request rules](#request-rules) (block, redirect, mock, change headers), only the ones you made. |
| `webRequestBlocking` (Firefox only) | Answer a request your own [Request rules](#request-rules) mock: Firefox's `declarativeNetRequest` won't send a request to the `data:` address holding a mock's answer, so there the request is sent to it as it starts. Windowful tabs listens for that only while one of your mocks is on, and changes no other request. |
| `offscreen` (Chrome only) | A hidden page the background uses for what its worker can't do: read the text of a watched page that was downloaded in the background (Chrome's background has no HTML reader of its own), play the download manager's completion sound when no page of the extension is open, and run turbo downloads (several connections at once, the file put together in the extension's storage). It shows nothing and adds no warning when you install. |
| `notifications` (optional) | Show a system notification when a watched page changes, or when a download (or all of them) finishes. Asked for only when you switch notifications on for a watch, or choose one in Settings → Downloads. |
| `clipboardRead` (optional) | Only asked for when you click **Allow reading the clipboard** in the Snippets settings: fills in the `{clipboard}` placeholder with what you last copied, at the moment a snippet goes in. Without it nothing reads your clipboard. |
| `userScripts` (optional) | Only asked for when you click **Allow scripts** in [Site CSS & JS](#site-css--js): runs your own rules’ JavaScript on the pages they apply to, and nothing else. Chrome runs them only once you also turn on **Allow User Scripts** for Windowful tabs in `chrome://extensions` (before Chrome 138: Developer mode). The rules’ CSS needs no permission of its own. |
| `debugger` (optional, Chrome only) | Only asked for the first time you throttle a tab in [Request rules](#request-rules) or the network inspector: slows that tab's network (and, if you choose, turns off its cache and slows its processor) through the browser's debugging protocol, and nothing else. Chrome shows a bar saying that Windowful tabs started debugging the browser while a tab is throttled; stopping, closing the bar or closing the tab detaches it. Firefox has no such permission, so it is left out there. |

---

## Development

The extension itself has no build step and no runtime dependencies. Load the folder unpacked (see [Installation](#installation)); after editing, click the reload button on Windowful tabs' card at `chrome://extensions`. Reload the extension after a change to `manifest.json` permissions; Chrome only grants new permissions then.

**Firefox** runs the same code from `dist/firefox/` (`npm run firefox`, `scripts/firefox.js`), whose only difference is its manifest: the background as a script (Firefox has no extension service workers), Firefox's own settings (`browser_specific_settings`), and nothing only Chrome knows. In the code:

- `utils/browser.js` says which browser it is and holds what differs (the extension's origin, the bookmark folders' ids, closing times in seconds or milliseconds).
- Firefox gives the switcher framed in a page only a content script's APIs (no tabs, windows, history, bookmarks, no `storage.session`) and lets no background broadcast reach it: `utils/api-bridge.js` puts the missing calls in place, made by the background through a port (`callBridged` in `background.js`, only those on its list). A call the switcher starts making must be added to `BRIDGED_CALLS`.
- Firefox can't tell a frame whether it is visible (IntersectionObserver v2): the page's overlay host checks it and tells the switcher (`FRAME_MESSAGE.VISIBLE`, with the launch token).
- Site icons come from `utils/favicons.js` (Chrome's are its `/_favicon/` page).
- The right-click menus (`utils/context-menus.js`) use Chrome's `contextMenus` and Firefox's `menus`, which Firefox's manifest asks for instead and which also reaches its tab strip.
- Firefox's `declarativeNetRequest` won't redirect to a `data:` address: a request rule's mock is registered there as an `allow` rule of its rank, and a blocking `webRequest` listener (Firefox's manifest adds `webRequestBlocking`) sends the request to the mock's `data:` address while a mock is on (`utils/request-rules-sync.js`, `MOCKS_FROM_WEB_REQUEST`).
- `{browser}` in a message is the browser's name, filled in by `translate()` itself.

### Layout

- The root holds `manifest.json`, the service worker (`background.js`), the content scripts (`hotkey.js`, `media-hook.js`, `media-relay.js`) and each page's script (`switcher.js`, `sweep.js`).
- `markup/`: the HTML pages (`switcher.html`, `sweep.html`).
- `styles/`: their stylesheets, in the manner of today's Material UI (neutral surfaces with thin borders and soft shadows, the accent for what is primary or selected, a translucent accent halo for the keyboard focus; menus and small cards drop down from what opened them, `switcher.js` dropFrom), and `styles/fonts/` with Roboto (bundled, SIL Open Font License: extension pages load nothing from the web).
- `utils/`: the shared modules (storage, translations, capture, media, workspaces, window names, the right-click menus…), imported by the scripts above. `utils/background-messages.js` (the background's texts) and `utils/changelog.js` (the release notes What's new shows) are generated, never edited by hand.
- `dictionaries/`: every string, one file per language; `_locales/` is generated from it.
- `native-host/`: the update helper ([The update helper](#the-update-helper)): the native messaging host for Windows (`host.ps1`, PowerShell) and for macOS and Linux (`host.py`, Python 3), with their install and uninstall scripts. Never packed into the extension (`npm run chrome`, `npm run firefox`).
- `icons/` (the PNGs Chrome shows, drawn from `icon.svg` by `npm run icons`: `scripts/icons.js`), `scripts/` (dev tooling), `tests/`.
- `store/`: what the Chrome Web Store and Firefox Add-ons are given (the privacy policy, the permissions’ reasons, the listings in every language, the screenshots), never packed into the extension; [store/README.md](store/README.md) says how to publish. `npm run chrome` and `npm run firefox` make the zips to upload.

### Tests

The tests use [Vitest](https://vitest.dev) with jsdom.

```sh
npm install                              # once
npm test                                 # run everything
npx vitest run tests/switcher/archive    # run part of it
npm run test:watch                       # re-run on change
npm run test:e2e                         # in real Chrome (Chrome for Testing)
npm run test:firefox                     # in real Firefox (the one installed; FIREFOX_PATH to choose another)
npx puppeteer browsers install firefox@stable   # once, on a machine without Firefox: test:firefox uses it then
```

- `tests/` mirrors the source: `tests/utils/<module>.test.js`, `tests/background*.test.js`, `tests/switcher/<area>.test.js`, `tests/scripts/<script>.test.js`, `tests/hotkey.test.js`, `tests/media-hook.test.js`, `tests/media-relay.test.js`, `tests/sweep-page.test.js`. Shared test code lives in `tests/helpers/` (and `tests/e2e/helpers/` for the real-browser tests).
- `tests/setup/chrome.js` is an in-memory fake of the `chrome.*` APIs, reset before every test. `tests/setup/dom.js` adds what jsdom lacks. `tests/helpers/switcher.js` (`bootSwitcher`) boots the real switcher page.
- `switcher.js` and `background.js` end with an `export { … }` list so tests can reach their functions. Add new top-level functions to it.
- **Tests find elements only by `data-testid`**, never by role, id, class or tag. Every element the extension creates carries one: in HTML as an attribute, in `switcher.js` through `makeElement(tag, className, text, testid)` (and `button(testid, label, className, action)` in dialogs), elsewhere via `element.dataset.testid`. Repeated elements share one test id per kind (`card-tab`, `card-closed`, `dropdown-row-mark`).
- Names are written out in full words, in the code, the CSS classes, the test ids and the dictionary keys: `button`, not `btn`; `message`, not `msg`; `event`, not `e`. The few short ones left are stored data (a note's `{ u, n, t }`, the storage keys) and browser API names, which can't change without a migration.
- The folder is `tests/`, not `__tests__`: Chrome refuses to load an unpacked extension that has a root entry starting with `_` (other than `_locales`).
- `tests/e2e/accessibility-self.e2e.js` runs axe-core (`utils/vendor/`) over the switcher's main surfaces in the dark, light and right-to-left looks, and fails on any moderate, serious or critical finding, naming the rule and the element. The few things left out on purpose are listed at its top. `tests/e2e/accessibility.e2e.js` runs the Accessibility check itself on a page made with a problem for each of its own checks (each must be found, with its success criterion and sources) and on one made right (nothing may be).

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

`_locales/` is generated from the dictionaries and only holds what Chrome itself shows (the extension's name, description, shortcut names and toolbar title). The background imports no JSON: it registers only the texts it shows, from `utils/background-messages.js`, which is generated from its `translate('…')` calls. After changing one of those, run:

```sh
npm run i18n   # _locales/, utils/background-messages.js, and utils/changelog.js (npm run changelog)
```

The tests fail if `_locales/` and the dictionaries disagree, if a language is missing a key, or if the code uses a key no dictionary has.

### Release workflow

See `CLAUDE.md` for the full rules. In short, every finished change is committed and pushed, and each commit:

1. Adds or updates tests, and the affected tests pass.
2. Bumps `"version"` in `manifest.json`: **major** for breaking changes (removed or renamed shortcuts, storage changes without migration, dropped permissions), **minor** for new features, **patch** for fixes, performance, styling, copy and refactors.
3. Adds an entry to [CHANGELOG.md](CHANGELOG.md), following [Keep a Changelog](https://keepachangelog.com), then runs `npm run changelog`, which writes the latest versions' notes into `utils/changelog.js` for What's new (the tests fail until it matches `CHANGELOG.md` and holds the version in `manifest.json`).
4. Uses the message format `<type>: <summary>`, then a blank line and `v<version> (<major|minor|patch>)`, where type is `feat`, `fix`, `perf`, `style`, `refactor`, `chore` or `i18n`. Then it is pushed to `origin master`.

## License

Windowful tabs is open source under the [MIT License](LICENSE): you may use, copy, change and share it, as long as the copyright and license notice stay with it. Copyright (c) 2026 MaxiiKK.

The bundled Roboto font (`styles/fonts/`) keeps its own license, the [SIL Open Font License 1.1](styles/fonts/OFL.txt).

The Accessibility check uses [axe-core](https://github.com/dequelabs/axe-core) by Deque Systems (`utils/vendor/axe.min.js`, unchanged), under the [Mozilla Public License 2.0](utils/vendor/axe.LICENSE); its source is on GitHub.

The Media studio writes GIFs with [gifenc](https://github.com/mattdesl/gifenc) by Matt DesLauriers (`utils/vendor/gifenc.js`, unchanged), under the [MIT License](utils/vendor/gifenc.LICENSE).

The media downloader traces pictures into SVG shapes with [imagetracerjs](https://github.com/jankovicsandras/imagetracerjs) 1.2.6 by András Jankovics (`utils/vendor/imagetracer.js`, unchanged), released into the public domain under [The Unlicense](utils/vendor/imagetracer.LICENSE).

The Site CSS & JS editor finds JavaScript’s syntax errors with [Acorn](https://github.com/acornjs/acorn) (`utils/vendor/acorn.js`, unchanged), under the [MIT License](utils/vendor/acorn.LICENSE).

The Form filler makes up its data with [Faker](https://github.com/faker-js/faker) (`utils/vendor/faker.js`, bundled with only the parts and languages it uses by `npm run vendor`), under the [MIT License](utils/vendor/faker.LICENSE).

The weather's pictures (`utils/vendor/weather-icons/`) are [Meteocons](https://github.com/basmilius/weather-icons) by Bas Milius, under the [MIT License](utils/vendor/weather-icons/LICENSE). The forecast is [Open-Meteo](https://open-meteo.com)'s (CC BY 4.0).
