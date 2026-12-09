# Changelog

All notable changes to Windowful tabs (formerly Tabazing) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [6.61.0] - 2026-12-09

### Added

- **Download a whole gallery, page after page.** The media downloader’s **⋯** → **Download gallery…** collects the pictures (and, with **Videos too**, the videos) of a gallery or listing across its pages, or of numbered addresses, and lets you review them before downloading.
  - **Follow “Next” pages**: the next page is found by itself, from the page’s `rel="next"` links, a link or button labelled “Next”, “›”, “»”, “Older posts” and so on (in every language of the extension), the next number of a pagination block, or a page number in the address (`?page=2`, `/page/2/`). If it guesses wrong, **Point at the Next button…** and pick it on the page.
  - The pages are read in the background with the site’s cookies, never opened in tabs, the way the page scan reads a page: the largest picture of a `srcset`, lazy-loaded pictures, and the full-size picture a thumbnail links to instead of the thumbnail.
  - Limits you can set: how many pages (20 unless you say otherwise, up to 500), the pause between pages (1 second) and **Stay on this site**. A server asking to slow down is waited for; the crawl stops at a page already seen, a page with nothing new, or the last page.
  - **From a pattern**: one address with ranges, such as `img[001-120].jpg`: numbers (zero-padded as written), letters (`[a-z]`), steps (`[0-100:5]`) and lists (`{small,large}`), several at once, up to 5000 addresses. A preview shows how many and the first and last few; **Check first which exist** leaves out the missing ones.
  - **Review** the files as they come in, with their picture, size, dimensions and the page they were on; filter by width, height, type, size or text in the address; copies of one picture in other sizes are shown once, the largest. **Select all**, **Invert**, then **Download** (numbered by page and order, into a folder named after the site and the gallery) or **Download as ZIP**.
  - It goes on after Windowful tabs closes: the download manager shows its progress (pages, files, errors) with **Cancel**, and the page says when it is done, with **Review**.
- **Automatic download rules per site.** **Auto rules**, in the download manager page, download what you want from the sites you name by themselves, for example every new picture wider than 1500 px on one site.
  - A rule has a site (`*.example.com` takes its subdomains too) and optionally a path; what to collect (pictures, videos, sounds, archives, documents, or links matching a pattern); conditions (minimum width and height, minimum and maximum size, file types, text or a regular expression in the address); when (as the page loads, also what appears later, as in an endless feed, or only when you press **Run**); and a folder (`{site}`, `{rule}` and `{kind}` can be used).
  - **Try on the open page** shows what a rule would download now, without downloading. Each rule shows how many files it downloaded and when it last did, with an on/off switch.
  - In the media downloader’s **⋯**: **Always download files like these on this site…** makes a rule from the ticked files, **Automatic download rules on this site** turns the site’s rules off or on, and a rule that waits for its button can be run there. A tab whose site has rules running shows a small mark on its card.
  - Each file is downloaded once per rule, through the download manager’s queue, and the page tells you (“Auto rule ‘Photos’ downloaded 5 images”). A rule downloads at most 30 files a minute (you can change it) and 200 per visit; one that tries far more at once is paused, and you are told.
  - Rules run only on the sites they name, and in private windows only if the extension is allowed there and the rule’s **Also in private windows** is ticked. They are part of **Backup & Restore** and of **Settings** → **Storage**.

### Fixed

- A file its server says isn’t there (not found) is no longer asked for a second time to learn its size.

## [6.60.0] - 2026-12-09

### Added

- **Hidden elements stay hidden after a reload.** What you hide with **Hide elements** in the page tools (**Ctrl+Alt+H**) is now remembered, and hidden again every time the page loads, before it is shown, so it never flashes back. One the page adds later (a banner that comes in after a few seconds) is hidden as it comes.
  - Each element is remembered by a CSS selector worked out for it: its id, a test id, its label or name when they look stable, else its classes (leaving out the ones that look generated), else its place under the nearest stable part of the page. It is checked to match that element only.
  - **Keep them hidden on**, in the Hide panel: **This site** (the default: every page of the site) or **This page only** (its address without the `#part`).
  - **Undo** (**Ctrl+Z**) and **Show all again** forget what they bring back.
  - **Keep hidden after reload**, in the same panel, on by default: turn it off to hide only until the page reloads, as before. Your choice is remembered.
  - **Site CSS & JS** (**Ctrl+Alt+V**) lists them under **Hidden elements**: what each one was (its tag and a few words of its text), its selector and when you hid it. Turn one off for a while, **Edit selector**, **Remove** it, or **Remove all for this site**. One that matches nothing on the page you are on says **Not found on this page**; nothing else nags you about it.
  - The **{ }** mark on a tab’s card counts them with the page’s other rules, and they are part of **Backup & Restore** (as **Hidden elements**) and of **Settings** → **Storage**.
- **Every floating panel can be moved.** Drag it by its header or its grip (the six dots, named **Move**): the page tools’ toolbar and cards, the in-page **Switch environment**, **Accessibility check**, **Form filler**, **Site CSS & JS**, Draw’s style panel, the download notices, the update notice, the switcher’s dialogs (Switch environment, Bookmark, What’s new, the update’s progress…), and the dialogs of the Request rules, download manager and photo editor pages.
  - With the grip focused, the arrow keys move it (**Shift**: further); **Home** or a double-click on the grip puts it back.
  - It stays inside the window, also when the window gets smaller, and each kind of panel opens where you last put it (right to left too).
  - A modal dialog still keeps the keyboard and its backdrop; only its box moves.

### Changed

- **Switch environment opens on the page.** Its shortcut (**Ctrl+Alt+N**), the command palette and the right-click menu no longer open Windowful tabs just to show it: while Windowful tabs is closed, a small switcher shows in a corner of the page, listing the site’s addresses with the one you are on marked, each with **Open in a new tab**. **↑ ↓** move, **Enter** opens the page there (keeping its path, query and `#part`), **Esc** closes it. **Manage environments…** opens the full dialog in Windowful tabs; a site that is in no set says so, with the same link. While Windowful tabs is open, the dialog shows over it as before.
- The keys of **Hide elements** (**↑ ↓** to pick the element around or inside, **Enter** or **Delete** to hide, **Ctrl+Z** to undo) are now in the tooltip of the toolbar’s **Hide** button.

### Removed

- The hint under the page tools’ toolbar while hiding elements (its keys moved to the **Hide** button’s tooltip).
- The page tools’ toolbar no longer jumps between the top and the bottom of the page when the pointer comes near it: drag it where you want it instead.

## [6.59.0] - 2026-12-09

### Added

- **Updates, from inside Windowful tabs**: **Settings** → **Version** (a new category) shows the version you run, how it was installed and when it last looked for a newer one. It looks each time you open it, or on **Check for updates**.
  - When a newer version is out, it shows what is new in every release since yours, and **Update now** turns on.
  - **Update now** opens a dialog that shows each step as it happens: the check, a backup of your data (the same zip as **Backup & Restore**, saved to Downloads first), the download, writing the files, checking the new version and the reload. A step that fails says why in plain words, with **Retry** and **Copy details**. After the reload, Windowful tabs says it was updated and shows the new version’s notes.
  - Installed from the Chrome Web Store or Firefox Add-ons, it updates through the store: **Update now** asks the store for the newest version at once.
- **The update notice**: the first time you open the switcher after starting the browser, Windowful tabs looks for a newer version. If there is one, a small notice in the top corner says so, with **Update now**, **What’s new**, **Remind me later** (tomorrow) and **Skip this version**.
  - It never takes the keyboard from the search box: **Tab** reaches it, **Esc** closes it, and screen readers announce it politely.
  - While a newer version waits, the toolbar icon shows a dot after its tab count.
  - Turn the look off, or add a daily one in the background, in **Settings** → **Version** → **Automatic checks**.
- **The update helper**, for a copy loaded unpacked from a git clone: once set up, **Update now** runs `git pull --ff-only` in its folder for you (and builds the Firefox copy again).
  - Set it up from a terminal in the extension’s folder. **Settings** → **Version** → **Update helper** shows the command with your copy’s id filled in, and a **Copy** button: `powershell -NoProfile -ExecutionPolicy Bypass -File native-host\install.ps1 -ExtensionId <id>` on Windows (Chrome, Edge, Firefox), `sh native-host/install.sh <id>` on macOS and Linux (needs `python3`).
  - Then click **Allow talking to the helper**: the browser asks for the optional permission to talk to programs on your computer. **Test the helper** says whether it answers.
  - It updates only the folder it was installed from, answers only Windowful tabs, and runs nothing but `git` there. It stops and says why when the folder has changes of yours, its branch has commits of its own, or git or the network is missing.
  - Remove it with `native-host\uninstall.ps1` (Windows) or `native-host/uninstall.sh` (macOS, Linux).
- **Updating the folder itself** (Chrome, a copy loaded unpacked from a downloaded zip): choose the extension’s folder once in **Settings** → **Version** → **Folder to update**. **Update now** then downloads the newest version from GitHub and writes what changed into the folder, keeping a copy of every file it replaces and putting them all back if anything fails part-way.
- Without the helper or a folder, the dialog shows the steps to update by hand.

## [6.58.0] - 2026-12-09

### Added

- **Record live streams**: a live HLS or DASH stream in the media list is marked **Live**, and its **⋯** has **Record the live stream…**.
  - Start from now, or from as far back as the stream keeps (rewind).
  - Stop it yourself, or after a time (15 minutes to 4 hours) or at a size (500 MB to 8 GB), whichever comes first. Your defaults are in Settings → **Downloads** → **Streams and recordings**.
  - It records in the background, so it goes on after Windowful tabs and the page close. The download manager shows how long it has run, its size, its segments and its bitrate, with **Stop recording**, and the page says when it starts and when it is saved.
  - Each new piece of the stream is fetched once and in order, and written to disk as it comes, so recording for hours uses no more memory than a minute. A piece that keeps failing is skipped and counted as a gap; a break in the stream doesn’t stop the recording.
  - When it stops, the recording is saved as one MP4 (MKV when MP4 can’t hold its codecs) in Downloads, following your folder rules.
- **Choose quality and tracks…**: for an HLS or DASH stream (and a site video with separate qualities), a row’s **⋯** lists every picture (size, bitrate, codec, frame rate and the estimated file size), sound track (language, name, channels) and subtitle track.
  - Tick several sound tracks and subtitles: they are joined into one file. **MKV** holds them all, with their languages and names; **MP4** works when the codecs allow it, with its subtitles saved beside it as `.srt` files.
  - Your sound language, subtitle languages and largest picture are remembered and picked first next time (also in Settings → **Downloads**). The row’s download button still saves the best in one click.
- **Subtitles**: the media list now also finds the subtitles a video player shows as it plays (its text tracks and their lines), and those in HLS and DASH streams, besides subtitle files.
  - Each shows its language, its label and whether it was made automatically.
  - **Save as SRT or VTT…** converts it on your computer (WebVTT, SRT, TTML and DFXP in), merging overlapping lines, keeping or removing the styling, and shifting the timing by as many milliseconds as you like.
- **Why a stream can’t be downloaded**: a stream protected by DRM (Widevine, PlayReady or FairPlay, found in the stream itself or in the page) now shows a lock.
  - Its download and record buttons are off, saying why, and pressing them explains what DRM is, which system the site uses, and what can still be saved (unprotected subtitles and sound).
  - Windowful tabs never bypasses DRM: protected streams are never decrypted or saved.
- **AES-128 encrypted streams**, a common HLS encryption that isn’t DRM, are now decrypted as they download or record, so they save as files that play.

### Fixed

- **Download manager**: HLS and DASH streams downloaded through the download page no longer fail as they are saved.
## [6.57.3] - 2026-12-08

### Added

- **Privacy policy**: Windowful tabs now has a full privacy policy, as given to the Chrome Web Store and Firefox Add-ons: what it keeps on your computer, the few times it contacts a website and why, and how to delete it all. Read it at [github.com/maxiikk/tabazing/blob/master/store/privacy-policy.md](https://github.com/maxiikk/tabazing/blob/master/store/privacy-policy.md).

### Changed

- **The extension’s description**, shown in your browser’s extensions list and in the stores, now says what it does in every language: Alt+Tab for your tabs with live previews, a command palette, page tools and a media downloader.

## [6.57.2] - 2026-12-08

### Changed

- **Faster switcher**: the switcher’s code now loads about 20% faster when it opens in a new page or window (121 ms → 97 ms, the median of our test runs). Its files are fetched all at once instead of one after another, and Backup & Restore and the address parameters tool load the first time you use them, not every time the switcher opens.
- **Lighter background**: the extension’s background uses about 29% less memory when it starts (2.6 MB → 1.9 MB), and about 21% less with a hundred tabs open (3.5 MB → 2.7 MB). It now keeps only English in memory, and reads the language you chose when it first needs it.

### Fixed

- **Sticky notes**, **Draw** and **highlights**: the counts on the tab cards now update while the switcher is open, as soon as a note, drawing or highlight is added or removed.

## [6.57.1] - 2026-12-08

### Fixed

- **Firefox**: the extension’s background now rests when it isn’t needed, as Firefox intends, instead of staying awake for good.
- **Downloads**: a download cancelled while it was still being prepared (a video’s streams being looked up) no longer goes on downloading.
- **Draw** and **sticky notes**: drawings and notes taken off a page by an update or a reload of the extension no longer come back when the page changes.
- **Highlights**: the toolbar now shows for text selected just as a page with highlights finishes loading.
- **Accessibility**: the notice the switcher shows above the cards (when screenshots fail, say) is now a region of its own that screen readers list, instead of text outside the page’s landmarks.

## [6.57.0] - 2026-12-08

### Added

- **Draw**: lines and arrows turn like everything else. Select one and drag the round handle beside its middle: it turns about its middle, with its angle shown beside the pointer, and **Shift** turns it in 15° steps.
  - **,** and **.** turn it by 15° (**Shift**: 1°), **Ctrl+Z** undoes it, and the turned line keeps snapping to other objects’ centres and edges.
  - The panel shows the way it points, and **Straighten** lays it level or upright, whichever is nearer.

### Changed

- **Drawings** (in the menu ☰): a page’s small picture now shows the pictures you inserted as they are, cropped, turned and see-through, instead of grey boxes.
  - Small copies of them are made once and kept, so the list stays quick; **Settings → Storage** counts them under caches and clears them with it, and backups leave them out.
  - The small pictures are drawn as you scroll to them, so a long list opens at once.

### Fixed

- **Drawings**: the details under each page (site, objects, when) are separated by dots again, not question marks.

## [6.56.0] - 2026-12-08

### Added

- **Settings → Storage**: see what Windowful tabs keeps on this computer, feature by feature, and free room where you need it:
  - How much each feature keeps: notes, sticky notes, drawings, Site CSS & JS, request rules, closed and snoozed tabs, downloads (with their unfinished turbo parts), the photo editor’s unsaved picture, caches and previews, time on sites and the rest, largest drawn as a bar.
  - How full each place with a limit is, with a warning past 80%. The warning also shows once a day as Windowful tabs opens, with **Open** to go straight there.
  - **Clean up** beside what can go: the closed tabs list, the photo editor’s unsaved picture, finished download records and leftover turbo parts (each asked first), pictures and pages no drawing uses any more, and the caches (they fill again as needed).
  - **Largest picture side** (1024, 2048 or 4096 px) for pictures put on a page with Draw.
  - Settings’ search finds it (“storage”, “space”, “quota”, “disk”…).
- **A preview before a restore**: Backup & Restore first shows when and by which version the backup was made, and how many of each kind it holds. Untick a kind to leave it out, or tick **Replace what’s here** to get exactly the backup’s (what you had is put back if that fails). **Cancel** changes nothing.
- **More in your backups**: the Switch environment addresses, watched pages, the download manager’s rules, planned downloads (they come back turned off) and settings, and the Responsive views’ sizes.

### Changed

- **Draw pictures stay light**: a large picture is made smaller to the largest side chosen in Settings → Storage (2048 px unless you change it), as WebP or JPEG, or PNG when it has see-through parts and that comes out smaller. A toast says how big it is now (“Picture reduced to 1.2 MB”).
- Backups now say which format they are in, so later versions can read them; backups made before keep restoring as they did.

### Fixed

- **A save that fails now says so** instead of failing silently, telling you when the storage is full: sticky notes, drawings, the photo editor’s work kept for later, settings and the download manager’s settings.
- A restore that runs out of room says so and leaves what you had as it was.
## [6.55.0] - 2026-12-08

### Added

- **Photo editor**: a full picture editor in a page of its own, like a compact Photopea, working entirely on your computer (nothing is uploaded):
  - **Open** a picture from a file, by dropping it, by pasting it (**Ctrl+V**) or from a link; with **Edit image** in a picture’s right-click menu on any page; with **Edit** in a picture’s, an SVG’s or an icon’s **⋯** in the media downloader (and in its **Convert…** dialog for one picture); or with **Edit** on a picture in the Image tools. A picture from another site is fetched by the extension, so it can always be edited and saved.
  - **The canvas**: zoom with **Ctrl + wheel** or a pinch, towards the pointer, **Fit** (**Ctrl+0**) and **100%** (**Ctrl+1**); move around with **Space** + drag or the middle button; a checkerboard shows what is transparent, and rulers (**Ctrl+R**) the pixels.
  - **Crop** with a shape (free, 1:1, 4:3, 16:9, 3:2, the original, each portrait too) and rule-of-thirds lines; **rotate** 90° and **flip**; **Straighten** by any angle, cropped to the largest rectangle with no empty corners; **Resize** (keeping the shape or not, smoothly resampled) and **Canvas size** with an anchor, filling the new space with the background colour or leaving it transparent.
  - **Adjust** the light, colour and detail, seen live and changing nothing until **Apply**: exposure, brightness, contrast, highlights, shadows, gamma, temperature, tint, saturation, vibrance, hue, sharpen, blur, grain and vignette; **Levels** and **Curves** (RGB or one channel) over a histogram, **Auto levels**; black and white, sepia, invert, threshold and posterize. Done on the graphics card, so large pictures stay smooth.
  - **Filters**: 13 ready-made looks (Vivid, Warm, Cool, Golden, Lush, Fade, Matte, Vintage, Crisp, Dramatic, Mono, Noir, Sepia), each previewed on your picture, with a strength.
  - **Tools**: brush, eraser, clone stamp (**Alt**+click where to copy from), fill, gradient (linear or radial), eyedropper; **Text** with font, size, weight, italic, colour, outline, shadow and alignment; **Shapes** (rectangle, ellipse, line, arrow); **Hide details**: pixelate, blur or cover names, numbers and faces in a screenshot.
  - **Layers**: add, duplicate, delete, reorder, rename, hide, opacity, blend modes, merge down and flatten. Text and shapes stay editable until rasterised.
  - **Selections**, rectangular or elliptical: crop to one, fill it or delete what is in it; the brush and the adjustments keep inside it.
  - **Undo and redo** (**Ctrl+Z**, **Ctrl+Y**, **Ctrl+Shift+Z**) with a **History** panel to go back to any step; it keeps as many steps as memory allows. **Compare** with the original: hold `\` or drag a before / after split.
  - **Save** as PNG, JPEG, WebP (with their quality), AVIF where the browser can write it, ICO (the sizes you tick) or SVG (the picture embedded), at any scale, with its size worked out as you choose; or **Copy** it to the clipboard. Saving leaves out the picture’s metadata (camera, place, date).
  - **Kept through a refresh**: the work is saved as you go, and offered back (**Continue** or **Discard**) when the editor opens again.
  - Every tool has its key (shown in its tooltip), **?** lists them all; the panels are reached with the arrow keys, and every slider’s value can be typed. It follows the extension’s theme and accent, and works right to left.
  - In Firefox too, with **Edit image** in its right-click menu.

## [6.54.0] - 2026-12-08

### Added

- **Turbo downloads: several connections at once** for the files the extension downloads (the media downloader, the download manager’s **Add download**, planned downloads), on by default in Settings → Downloads → **Turbo** or for one download:
  - The file is asked for in parts side by side, starting with a few connections and adding more while that is faster, up to 16; a connection that has finished takes half of what the slowest one has left, so none waits at the end.
  - A part that breaks is asked again from where it stopped; every part is checked against the same copy of the file, so one changed on the server starts over instead of mixing two versions.
  - The file is made at its full size up front in the extension’s own storage, each part written at its place, then saved to Downloads under its name and in its folder. Room is checked first.
  - The download page shows its speed, the time left, the connections and how far each part is, with **Pause**, **Resume** and **Cancel**; a speed limit is in Settings. It runs in the background and goes on after the browser restarts.
  - It helps only when the server sends files in parts and limits each connection’s speed; other files, small ones and those that need you signed in download as usual.
- **Plan downloads**: **Add download** on the download page (and **Start** in the media downloader’s **Options**) starts one now, **when the queue has room**, **at a set time**, **every day** or **every week** on the days you tick (the same file fetched again each time), optionally only while the computer isn’t in use:
  - The plan shows above the list with a countdown, **Start now**, **Pause**, **Edit** and **Remove**.
  - Settings → Downloads → **Queue and hours**: how many run at once, and the hours planned ones may start in (such as overnight).
  - Plans run while the browser is open; one missed while it was closed starts as it opens.
- **Downloads resume by themselves** after a network error, the computer sleeping or the browser closing: after a wait that grows with each try, at once when the connection is back, and after the browser restarts, up to the tries Settings allow. **Resume all** and **Retry failed** on the download page do it for all of them at once. Once Chrome has retried a download itself, it lets an extension resume it only from your click: auto-resume then starts it again from the beginning, while **Resume** on the page goes on from where it stopped.
- **Notes on the page about downloads**: a small note on the page you are on says when a download starts, finishes, fails, is interrupted, resumes or is planned (you choose which, for all downloads or only the extension’s own), a burst of them in one note (“5 downloads finished”), with **Open**, **Show in folder**, **Try again**, **Resume**, **Cancel** and **Start now**. It never takes the focus and is read out by screen readers.
- **Folders by type**: Settings → Downloads → **Folders** puts downloads into **Videos**, **Audio**, **Images**, **Documents**, **Archives**, **Programs** or **Code** inside Downloads, or by site, both, or by day; your rules come first. In Firefox, only for the downloads the extension starts itself.
- **When a download finishes**, also: show it in its folder, a system notification, copy its path, or close the tab it came from; **when all have finished**: a note on the page, a notification or a sound.
- The media downloader’s **Options** have **Turbo** and **Start** (now, when the queue has room, at a set time).
## [6.53.0] - 2026-12-08

### Added

- **The media downloader lists a page’s links, archives, SVGs and icons**, each a kind of its own beside Videos, Audio, Images and Subtitles, with its count, read from the page the first time you open one:
  - **Links**: every link on the page, each once, with its text, address, site and type (page, document, image, video, audio, archive, program, data), filtered by type and by this site or other sites. The header’s **⋯** copies them as plain text, a Markdown list or an HTML list, and opens them in tabs (asking first over 10).
  - **Archives**: the links to ZIP, RAR, 7z, TAR, GZ, ISO, DMG, APK and other archives and packages. **Check N links** asks the sites of links that don’t say what they are (only when you press it), adding the archives among them with their sizes.
  - **SVGs**: the drawings in the page (with the symbols and colours they borrow, so they look the same on their own), SVG pictures, CSS backgrounds and embedded SVG files, previewed; **Copy the SVG code** from a row’s **⋯**.
  - **Icons**: favicons, Apple touch icons, Safari’s mask icon, the web app manifest’s icons, Windows tiles and the pictures for sharing (`og:image`), with their sizes, the largest marked.
  - A page with thousands of links stays smooth: 200 rows at a time, with **Show more**.
- **Download as ZIP** (or **Ctrl+Shift+Enter**): the ticked files in one ZIP named after the site, the page and the day, each file fetched as its own download would be, under a unique name, and stored without packing it again. A file that can’t be fetched doesn’t stop the rest: the ZIP holds what came, with a **Not in this ZIP.txt** naming what is missing, which **Retry** in the download manager saves on its own.
- **Convert… pictures, icons and SVGs** right from the downloader, on your computer:
  - To **PNG**, **JPEG** and **WebP** with their quality, **AVIF** where the browser can write it (greyed out, saying why, where it can’t), **ICO** with the sizes you tick (16 to 256 pixels) and **SVG**, either the picture embedded exactly or **traced into shapes** that stay sharp at any size (choose the colours and detail; best for logos and icons).
  - **Resized** to the favicon set (16, 32, 48), the Apple touch icon (180), web app icons (192, 512) or sizes of your own; an SVG is drawn sharp at the size chosen, into a PNG, WebP or ICO.
  - A live preview with the format, size and weight; many pictures or sizes come in one ZIP, the ones that fail listed with **Try those again**; **Open in Image tools** for the rest.

## [6.52.0] - 2026-12-08

### Added

- **The Accessibility check (Ctrl+Alt+Y) says which guideline each finding comes from**, so you can look up the source, verify it and read how to fix it:
  - The WCAG success criterion with its number, official name, level and the WCAG versions that have it, for example **SC 2.4.11 Focus Not Obscured (Minimum) · AA · WCAG 2.2**. WCAG 2.0, 2.1 and 2.2 are all covered, at levels A, AA and AAA.
  - The other standards it maps to: **Section 508** (US), **EN 301 549** (EU), the US **Trusted Tester**, France’s **RGAA**, W3C’s **ACT rules**, **WAI-ARIA**, or **Best practice** and **Experimental** when no standard requires it.
  - Links to the W3C’s **Understanding** page, **How to meet** it, its **Techniques**, the **ACT rule**, the **APG pattern** (for widgets such as dialogs and carousels) and axe-core’s page about the rule.
- **A conformance target**: choose WCAG 2.0, 2.1 or 2.2 at A, AA or AAA (WCAG 2.2 AA by default). What it asks for is an error or a warning; what lies outside it (an AAA criterion, a best practice) is a notice marked **Outside the target**.
- **Needs review**: what the check can’t decide by itself (text over an image, a carousel, closing a dialog with Esc) is listed apart, with what to look at by hand.
- **More ways to read the results**: a line per WCAG principle (Perceivable, Operable, Understandable, Robust) with what failed, needs review and passed; filters by **standard** and **level**; **Group by** rule, success criterion or element; and a **Success criteria** list of the target’s criteria (failed, needs review, passed, or to test by hand).
- **Reports to copy or download** as Markdown, JSON or CSV, each finding with its criteria, standards and source links.
- **Checks of its own for what axe-core can’t test**, each a few seconds at most, leaving the page as it was:
  - **Keyboard**: what looks clickable but the Tab key can’t reach, and keyboard traps.
  - **Focus**: no visible focus indicator, one too faint (3:1) or too thin, and a focused element hidden behind a sticky header or footer.
  - **Dialogs**: an open modal dialog must have a name, take the focus, keep Tab inside it and make the page behind it inert.
  - **Moving content**: carousels, marquees, autoplaying video and endless animations without a pause button, carousels to skip, and animation that ignores reduced motion.
  - **Skip links**: missing, leading nowhere, or not showing when focused.
  - **Colours**: field and control borders too close to their background.
  - **Target size**: buttons and links smaller than 44 × 44 pixels (AAA).
  - **Text spacing**: text cut off when lines, words and letters are spaced wider.
  - **Autocomplete**: fields asking for personal data without saying so for the browser to fill them in.
- **Colour vision preview**: see the page as people with protanopia, deuteranopia, tritanopia or achromatopsia do, to spot what only colour tells apart.

### Changed

- **The Accessibility check runs all of axe-core’s rules**, AAA and experimental ones included, not only WCAG 2.2 A and AA. **Stop** ends a check under way, and **Limits of this check** says what was left out (frames, a very large page).


## [6.51.0] - 2026-12-08

### Added

- **The media downloader works with the arrow keys alone.** Press **↓** (or **Enter**) on its button to open it, in its search box:
  - **↓ ↑** go from part to part (the buttons at the top, the search, the kinds, the filters, the rows, the bar under them) and from row to row, staying on the same button of each row.
  - **← →** go along the kinds and along a row (its tick box, its name, its buttons), **Home** and **End** to the first and last; typing a letter jumps to the kind or the row whose name starts with it.
  - **Options…** goes the same way, choice by choice. **Esc** still closes it and goes back to its button.
- **The arrow keys now move through every group of buttons**, as they do in menus:
  - The bars around the cards, once you reach them with **Tab**: the windows, the workspaces, Sort and the filters, and the actions for the ticked tabs.
  - The chips, toggles and colours of the views and dialogs: a workspace’s emoji and colours, a tab group’s colours, the weather’s units, hours and days, and the filters of Usage, Focus, Watched pages, Highlights and Sticky notes.
  - The pages: the Network inspector’s kinds, the Download manager’s views, column heads and selection bar, Responsive views’ devices, the Request rules’ presets and choices, and the name parts in Image tools.
  - Page tools: their toolbar and panels, the selection toolbar and its **More** menu, a sticky note’s buttons and the Accessibility check’s severities.
  - In a grid they go to the item under or above as it shows at that width; in Arabic and Hebrew **← →** go the way they point. Greyed-out items are skipped.

### Changed

- **Each group of buttons is now one stop for Tab**, so **Tab** goes straight on to the next group, and coming back lands on the item you left.

### Fixed

- The arrow keys with **Alt**, **Ctrl** or **⌘** no longer change the Download manager’s view, a Request rule’s choice or the button chosen in the selection toolbar, and in right to left they go the way they point there too.
- In the selection toolbar’s **More** menu, typing a letter goes to the item that starts with it, as in other menus.
## [6.50.3] - 2026-12-07

### Fixed

- **Screen readers hear the switcher better.** Windowful tabs now checks itself with the same rules as its own **Accessibility check**, in the dark theme, the light one and right to left, and what it found is fixed:
  - The search’s list of results has a name, and the switcher has a main heading.
  - In **History**, each day is announced as a group of the pages visited that day.
  - Headings follow each other in order in Settings, the keyboard reference, Page tools, Weather and the media downloader.
  - The media downloader’s type chips are read as they are shown, and the hidden file pickers of Backup and Snippets are no longer read out.
  - A sticky note’s handle says when the note was written; Draw’s custom colour is no longer announced as a checked choice.
  - Page tools on a web page are a region of their own; the Network inspector has its main area and its filters as a search area, and the link preview its page’s title as a heading.
  - The Download manager’s empty list is no longer a stop for **Tab**.
- **Easier to read: text now meets the WCAG AA contrast** in both themes with the default accent:
  - A card’s address and capture button when it has no picture (only the picture is faded now).
  - The hints in red menu items, the snippets’ chips and abbreviations, the keys shown next to page tools, and grey text in the light theme.
  - Request rules’ **Block…** buttons, and the media studio’s **On this computer** badge in the light theme.

## [6.50.2] - 2026-12-07

### Changed

- **One look for every page tool.** Page tools, Sticky notes, Draw, the selection toolbar and its highlights panel, Accessibility check, Form filler, Site CSS & JS, the snippet picker, Live reload and the JSON viewer now look like parts of one product, and like the switcher:
  - They share the same colours, corners, shadows and type, and follow your **Theme** (light or dark, else your system’s) and your **Accent colour** from Settings.
  - Panels have the same header with the close button at its end, the same buttons, fields, switches, lists, empty states, keyboard hints, tooltips and toasts, and the same focus ring when you move with the keyboard.
  - Draw, the selection toolbar and Live reload’s pill, which were always dark, now follow the light or dark theme too.

## [6.50.1] - 2026-12-07

### Changed

- **The command palette opens straight over the page.** With **Alt+R**, nothing darkens the page behind the palette any more: you see the page as it is around it, and the **Glass** palette theme blurs it through.

### Fixed

- With the **Glass** palette theme and the light theme, the selected row and the selected filter (like **All**) were white on white: they now show in the glass’s own dark colours.

## [6.50.0] - 2026-12-07

### Added

- **A guided tour.** Right after you install Windowful tabs, a short tour shows you around: the switcher dims and a spotlight frames one thing at a time, with a card beside it saying what it does and how to reach it:
  - Switching like Alt+Tab (with your own shortcuts), searching, what each card can do, the views in the menu, the command palette, the page tools and their Ctrl+Alt shortcuts, the selection toolbar, sticky notes and Draw, the media downloader and Settings.
  - Its last step has quick switches for showing tabs from every window, Lite mode and Windowful tabs in the browser’s right-click menus.
  - Move through it with **Next** and **Back**, the arrow keys or **Enter**; **Esc** or **Skip** ends it. It never shows after an update (that’s What’s new), and **Take the tour** in Settings or in the command palette shows it again.
- **Search your settings.** A search box at the top of Settings (press **/** or **Ctrl+F**) finds any setting in every category at once:
  - By its name, its note and other words for it, in your language and in English: “dark” finds the theme, “hotkey” or “keybind” the shortcuts, “weather” or “city” the weather’s place. Capitals and accents don’t matter.
  - What matches is marked, under its category’s name; **↓** goes into the results and **↑** / **↓** through them; **Esc** empties the box, then closes Settings.
- **Settings in the command palette.** Type a setting’s name in the palette (“theme”, “lite”) and **Settings › Theme** opens Settings right on it, which flashes so you see it.

### Changed

- The first-run tour is new: up to nine short steps over the switcher itself, instead of a long series of dialogs. **Replay the tour** in Settings is now **Take the tour**.
## [6.49.0] - 2026-12-07

### Added

- **See which tabs your own rules change.** In Windowful tabs, the card of a tab whose page one of your [Site CSS & JS](#site-css--js) rules applies to now shows a small **{ }** mark with how many rules apply there, so a site that looks or behaves differently tells you why:
  - Its tooltip says what kinds: “Rules on this page: 2 CSS rules and 1 JS rule”.
  - Request rules limited to that site or to that tab count too (“…and 3 request rules”); rules for every site don’t, as they would mark every card.
  - When a rule’s script failed on the page, the mark turns red with a dot, and the tooltip names the rule, the line and the error.
  - Click it to open Site CSS & JS on that page, its tab brought to the front (Request rules for that tab, when only those apply).

## [6.48.0] - 2026-12-07

### Added

- **Rotate your drawings.** Select anything you drew (strokes, shapes, texts, pictures, or several at once) and drag the round handle above it to turn it, its angle shown beside the pointer as it turns:
  - Hold **Shift** to turn in 15° steps; **,** and **.** turn it by 15° (with **Shift**, by 1°).
  - The style panel shows its angle, with **Rotate left**, **Rotate right** and **Straighten** (back to 0°).
  - A turned drawing still resizes along its own sides, snaps into line with the others, and comes back at exactly that angle when you open the page again.
- **Crop pictures.** Double-click a picture you put on a page (or select it and press **Enter**, or **Crop** in the panel), drag its handles, and **Enter** or **Apply** keeps the part you chose; **Esc** cancels. The part cut away is dimmed meanwhile. Nothing is lost: crop it again to get any of it back, or **Reset crop** to show it whole. It works on turned and see-through pictures too.
- **Drawings in Windowful tabs.** **Drawings** in the menu (☰), or **Open drawings** in the command palette, lists every page you drew on, newest first:
  - Each with a small picture of its drawings, its title and site, how many objects it has and when you last drew there.
  - Search by title or address; **Enter** or a click opens the page (its tab, if open) with its drawings shown.
  - The bin (or **Delete**) deletes a page’s drawings, with **Undo** to bring them back.
  - Tab cards of pages you drew on show how many objects they have; a click on that mark opens the list.
## [6.47.1] - 2026-12-07

### Fixed

- **Mock responses in Request rules now work in Firefox.** Firefox refused a mock rule (it won’t send a request to the `data:` address holding the answer), so the rules page listed it as an error and requests reached the real server. A mock now answers there too, with its body and content type, and still ranks among your other rules as listed. For that, Windowful tabs in Firefox also asks for `webRequestBlocking`, used only while one of your mocks is on.

### Changed

- **Site CSS & JS and the Request rules’ block, redirect and header changes are now checked in a real Firefox** on every release, along with mocks: **Allow scripts**, scripts running in the isolated world and the page’s, a script’s errors with their line, and CSS in place before a page is first shown.

## [6.47.0] - 2026-12-05

### Added

- **Form filler fills every field of the big test forms** (like RoboForm’s “all fields” page), even where the form has no labels and only puts its words in a grid or a table beside each field:
  - New kinds of field: title (Mr, Dr…), middle initial, full name, job title, work phone and fax, sex, age, birthplace, income, social security or national identity number, driving licence, IBAN and BIC, card issuing bank and card type.
  - A date of birth or a card’s expiry split into day, month and year lists is filled in each (months by name or number), and a list of card types gets the brand of the card number filled beside it.
  - A number too long for its field (a phone, an IBAN) loses its spaces and dashes to fit, and a text box for a country gets the country’s name (a list or a two-letter box still its code).

### Changed

- **Form filler data is far more varied**: names, streets, cities, regions, postcodes, companies, job titles and colours now come from [Faker](https://fakerjs.dev), in each country’s own language and forms, so each fill is a different person. Their details still agree: the age with the birthday, the email with the name, the card type with the card.
  - Card numbers are now random numbers of a real brand (Visa, Mastercard, American Express, Discover, Diners Club, JCB) that pass the Luhn check, rather than the few well-known test numbers.
  - Identity numbers follow each country’s format with the right check digits, from ranges no one is given (a US SSN starting with 9, a British NI number starting QQ).
## [6.46.0] - 2026-12-04

### Added

- **Four new tools in the Media studio**, all on your computer like the rest of it (nothing is uploaded), each with its progress and **Cancel**, and all usable from the keyboard:
  - **Make a GIF**: turn the cut (cropped, resized, sped up or backwards as the other tools say) into an animated GIF. Choose 5 to 30 frames a second, a width (320, 480, 640 or your own), how many times it plays (forever, once, a few times) and 32 to 256 colours, with or without dithering. A quick preview plays as you change the settings, with the estimated size; **Make GIF** writes the real one and shows its real size. Long cuts (over 15 s) and GIFs likely over 20 MB are warned about. For a full-colour loop far smaller than a GIF, it offers a short silent WebM instead (browsers can’t write animated WebP).
  - **Save frames**: **Save this frame** (or press **S**) saves the frame at the playhead at full size as PNG, JPEG or WebP; **Copy** puts it on the clipboard. **Every (s)** saves a frame every few seconds of the cut, all in one ZIP. **Contact sheet** makes one picture of a grid of frames over the cut (choose the columns, rows and width), each with its time, under the file’s name, size and length.
  - **Join clips**: add more videos or sounds (choose them or drop them on the list) to play after this one, joined into one file. Each clip keeps its own start and end; drag them into order, or use **Alt + ↑ ↓**, **Move up** / **Move down**, and **Delete** to remove one. Clips of another size or frame rate are fitted to the first clip’s picture (or the largest), with bars or filling it; when they all match, they are copied without encoding them again, so it is fast and loses nothing. The tool says which it will do, and why.
  - **Music**: choose a sound file to **replace** the video’s sound or play **under it**, with a volume for each, looped to the video’s length or cut where it ends, and faded out at the end.
- **Image tools**: a new page for many pictures at once. **Convert** them (PNG, JPEG, WebP, or AVIF where the browser can write it), **resize** them (fit within a width and height, an exact size or a percentage, never making small ones larger unless you ask), set the **quality**, **remove their metadata** (the camera, the date and the GPS place; photos are turned upright first, so none ends up on its side) and **rename** them from a pattern (`{name}`, `{n}`, `{date}`, `{width}x{height}`, `{site}`) with the new names shown as you type. Save them as separate files or one ZIP. Each picture shows its size before → after; the arrow keys go between them and **Delete** removes one. Large batches stay smooth: a few pictures are made at a time, in the background.
  - **Open it** from the media downloader’s header **⋯ ▸ Edit pictures in Image tools…** (the ticked pictures, else all those shown: they download, then open there together), or by choosing or dropping pictures on the Media studio.

## [6.45.0] - 2026-12-04

### Added

- **Media studio**: an editor for one video or sound file, to cut it, make it fit a size, crop it, speed it up, turn it or make it louder, then save a copy. Everything happens on your computer, with the browser’s own encoders: the file is never uploaded anywhere.
  - **Open a file in it** from the media downloader (a row’s **⋯ ▸ Edit in Media studio…**, or under its Preview: it downloads, then opens), from the download manager (a finished video or sound’s **⋯ ▸ Edit in Media studio**), or by dropping any video or sound file on the studio’s page.
  - **Cut** on a timeline of the video’s frames (a sound’s waveform): drag the start and end handles, zoom in with **Ctrl + wheel**, or type exact times. **Space** plays, **I** and **O** set the start and end, **← →** step a frame (**Shift**: a second), **J K L** shuttle. **Fast** cuts copy the file without encoding it again (a video then starts at the nearest key frame before, and the studio says how far); **Exact** cuts start at the very frame.
  - **Compress to a size**: 8, 10, 25 (Discord), 50 or 100 MB, **WhatsApp** (16 MB, an MP4 of at most 720p), **Email** (20 MB) or your own. The bitrate is worked out from the length, the picture made smaller when it would look blurry, the size estimated before exporting, and the file encoded once more if it still comes out larger.
  - **Crop and resize**: 16:9, 9:16 (Shorts, Reels, TikTok), 1:1, 4:5, 4:3 or free, with a crop box to drag on the picture (rule-of-thirds lines, snaps to the centre, the arrows move it), and the output at 1080p, 720p, 480p or your own size.
  - **Speed and direction**: 0.25× to 4× with the sound keeping its pitch, play backwards (clips up to a minute), without sound, turn and mirror.
  - **Sound**: set the loudness to −14 LUFS (streaming), −16 LUFS (podcasts), −23 LUFS (broadcast) or a −1 dB peak, measured as streaming services do (ITU-R BS.1770) with a limiter so nothing clips; trim silence at the start and end (and in a sound file, long silences in the middle); fade in and out.
  - **Export** to the file’s own format or MP4, WebM, MKV, MOV, M4A, MP3, Opus or WAV, choosing the codecs this browser can encode and the quality, with a summary such as `1080p → 720p · 02:13 · ~24.6 MB`. It runs in the download manager like a download, with its progress and **Cancel**, and says the real size when it is done.
## [6.44.1] - 2026-12-04

### Fixed

- Texts that showed question marks instead of letters are readable again: the download errors “The server sent a web page instead of the file” and “The server refused the file” in French, Spanish, Greek, Romanian, Russian, Hebrew and Arabic, and the quotes and apostrophes of Time on sites in English.
- The notes of earlier versions in “What’s new” show their arrows, quotes and menu signs again.

## [6.44.0] - 2026-12-04

### Added

- **Request rules** (**Ctrl+Alt+X**, or right-click ▸ **Page tools ▸ Request rules**): change what pages ask for, as the browser asks for it. Block a script that breaks a page or an analytics call, swap a production file for your dev server’s, answer a request with your own JSON, or add the CORS headers an API forgot. Opened on a page, it shows that page’s rules, its recent requests (each with **Block…** to start a rule for it) and **Throttle this tab**.
  - **Block**, **Redirect** (with a regular expression, `\1`, `\2`… put in its groups, so `https://cdn.example.com/app.*.js` can go to `http://localhost:5173/app.js`), **Mock** (answer with your own body and content type; the dialog explains what a mock can’t do), **Headers** (set, append or remove request and response headers, with presets: **Allow CORS**, **Remove CSP**, **User-Agent**, **Cookie**, **Authorization**) and **Allow** (an exception to the rules below it).
  - **Which requests**: a URL filter (with its syntax explained) or a regular expression, the kinds of request (scripts, stylesheets, images, XHR & fetch, fonts, media, pages, frames, WebSockets, other), the methods, the sites that make them, and every tab or **only this tab**.
  - **Order**: the first rule in the list that applies wins; drag a rule, or **Move up** / **Move down**. Header rules above it all add their changes.
  - **See what they do**: each rule counts how often it applied, and **Test a URL** says which rule would apply to an address and what it would do.
  - **Checked before they apply**: a regular expression the browser can’t read, an address that would redirect again and again, or a header that can’t be changed is said next to its field, in words.
  - **Pause all** turns every rule off at once. Export the rules to a `.json` file and import them (they come in turned off). Rules are part of **Backup & Restore** (`request-rules.json`; restored rules come in turned off, so nothing surprising happens).
  - **All your rules on one page**: the menu ☰, **Request rules…** in the command palette, **Settings ▸ Behaviour** or the network inspector’s **Request rules** button. All from the keyboard, in light and dark, left to right and right to left.
- **Throttle a tab** (Chrome): **Offline**, **Slow 3G**, **Fast 3G**, **Slow 4G** or your own latency and speeds, with the cache turned off and a slower processor if you like, from Request rules or the network inspector’s new gauge.
  - Windowful tabs asks for the optional `debugger` permission the first time you throttle a tab. While a tab is throttled, Chrome shows a bar saying that Windowful tabs started debugging the browser; closing that bar, closing the tab or **Stop throttling** ends it.
  - A throttled tab’s card shows a gauge (click it to stop), as does the Request rules tile, and the command palette has **Stop throttling this tab**.
  - Firefox doesn’t let extensions throttle a tab, so it isn’t offered there.
## [6.43.0] - 2026-12-04

### Added

- **Site CSS & JS** (**Ctrl+Alt+V**, or right-click ▸ **Page tools ▸ Site CSS & JS**): your own styles and scripts for the sites you choose, applied every time their pages load. Hide a site’s distractions, give it a dark theme or a bigger font, or add the button it lacks. A panel beside the page lists the rules that apply there, each with its switch, and **New rule** starts one.
  - **Where a rule applies**: the site you are on (the default), that exact page, a match pattern like `https://*.example.com/app/*`, or a regular expression. It says at once whether it **matches this page**, and **Try a link** tests any other address.
  - **CSS without a flash**: it goes in as the page loads, before it is first shown, so the page never shows its old look first. **Live preview** restyles the page as you type, and **Discard** puts it back. Turning a rule off takes its CSS off the open pages at once, without a reload.
  - **JavaScript** runs before the page loads, when its content is ready, or once it has loaded, in an isolated world (safer) or in the page’s own. **Run now** runs it on the page straight away, without saving or reloading. If the script throws an error, the editor shows it with its line.
  - **A real code editor**: colours, line numbers, syntax errors marked as you type, **Tab** / **Shift+Tab** to indent, brackets that close themselves, **Ctrl+/** to comment, **Ctrl+F** to find, **Ctrl+S** to save. Code always reads left to right, in light and dark.
  - **All your rules on one page** (the menu ☰, the command palette, or **Settings ▸ Behaviour**): grouped by site, with a search, switches, edit, duplicate, delete with **Undo**, export and import a rule as a `.json` file, and drag or **Move up** / **Move down** to set the order they apply in. All from the keyboard.
  - **Scripts only when you allow them**: CSS needs no permission. For JavaScript, Windowful tabs asks to use user scripts (the optional `userScripts` permission) the first time you allow scripts. Chrome also asks you to turn on **Allow User Scripts** for Windowful tabs on its page in the extensions list: a button takes you there. Firefox asks for the permission only.
  - **Safe**: the editor reminds you that a script can see everything on the page. Imported and duplicated rules come in turned off, so no code runs until you turn it on. Rules stay on this device, are never synced, and are part of **Backup & Restore** (`site-code.json`; a restored rule with a script stays off until you turn it on).

## [6.42.0] - 2026-12-04

### Added

- **Form filler** (**Ctrl+Alt+F**, or right-click ▸ **Page tools ▸ Form filler**): fills the page’s forms with realistic made-up data in one go, to try out a sign-up, a checkout or a contact form without typing it all again every time. A panel opens beside the page and fills at once; each field flashes as it is filled and a note says how many (“Filled 12 fields”).
  - **The right data for each field**: it reads the field’s `autocomplete`, type, name, label and placeholder (in English, Greek, German, French, Spanish and Italian: `vorname`, `όνομα`, `prénom`, `código postal`…) and keeps to its `min`, `max`, `step`, `pattern` and length. Names, emails, phone numbers, addresses and postcodes, test card numbers (`4242 4242 4242 4242`, valid by the Luhn check), dates in range, the same password in both password fields, a real option in lists, a radio button in each group, the required checkboxes ticked, a sentence or two in text areas.
  - **Names and addresses from seven countries** (the US, the UK, Greece, Germany, France, Spain, Italy), following the page’s language unless you choose one; a **seed** fills the same values every time.
  - **Works with React, Vue, Angular and Svelte**: values are set the way typing sets them, so the page’s own code notices and validates them. Fields in shadow roots and same-site frames are filled too.
  - **Leaves alone** hidden, read-only and disabled fields, file and search fields, and the hidden honeypot fields sites use to catch bots.
  - **Invalid values** fills what each field refuses (too short, a broken email, out of range) to test the form’s error messages; **Clear** empties the form; fill the whole page or just one of its forms.
  - **Saved sets**: keep the values of a form under a name (“Valid checkout”, “Edge cases”) for that page or the whole site, and fill them again with a click, even after a reload. Give one a key: **Ctrl+Alt+F**, then **1**–**9** fills it. Rename, edit the values in a table, duplicate, or delete with **Undo**. Passwords are kept only if you ask. They are part of **Backup & Restore** (`form-sets.json`).
  - **In the command palette**: **Fill form**, **Fill form with invalid values**, **Clear form** and **Fill form with “…”** for each saved set of the page.
  - **All from the keyboard**, in light and dark, left to right and right to left.

## [6.41.0] - 2026-12-04

### Added

- **Accessibility check** (**Ctrl+Alt+Y**, or right-click ▸ **Page tools ▸ Accessibility check**): checks the page you are on against WCAG 2.2 (A and AA) and common best practices with axe-core, the engine behind most accessibility checkers, and lists what it finds in a panel beside the page. It checks the page as it is now (signed in, a menu open, a form half filled), on your computer.
  - **What it finds**: images without alternative text (decorative `alt=""` ones are left alone), buttons, links and fields without a name or label, text too low in contrast (with the ratio it has and the one it needs, 3:1 for large text), headings that skip a level or no `h1`, no page language or title, wrong ARIA roles and attributes, ids used twice, a positive `tabindex`, focusable elements hidden from screen readers, missing landmarks or skip link, zoom turned off, media that plays sound by itself, and many more.
  - **Every finding explained**: an **Error**, **Warning** or **Notice**, why it matters and how to fix it, and the WCAG success criterion with a link to the W3C’s **Understanding** page. The common rules are explained in your language.
  - **The panel**: a score and the count of each severity, filters by severity and rule, a search, and the findings grouped by rule. Open one to see its HTML and a CSS selector to copy; **Show on the page** scrolls to it and flashes it. **Re-run** after you change the page, **Copy report** (Markdown, for an issue or a pull request) and **Copy as JSON**.
  - **On the page**, each element found is outlined in its severity’s colour with a badge; pointing at a finding lights its element up.
  - **Tab order** numbers everything the keyboard reaches in the order **Tab** visits it, joined by a line, and flags where the order jumps around and what shows no focus indicator.
  - **All from the keyboard**: **↑ ↓** through the list, **→ ←** open and close, **Enter** shows on the page, **Esc** closes.
  - **Never slows the page**: the rules run a few at a time with their progress shown and stop when you close it; nothing is added to a page until you open it.

## [6.40.0] - 2026-12-04

### Added

- **JSON viewer**: a tab showing raw JSON (an API’s response, a `.json` file, `application/json` or a `+json` type, or plain text that is all one JSON object or array) opens as a tree you can fold, search and copy from, instead of a wall of text. Ordinary pages are only asked their type: nothing more is added to them.
  - **Tree**, **Raw** and **Pretty** views; the response’s size and how many keys or items it holds.
  - **The tree**: keys, strings, numbers, true/false and null in their own colours, in light and dark; indent guides; counts on objects and arrays (`{…} 12 keys`, `[…] 340 items`); links you can open, swatches for CSS colours, readable dates on hover for ISO times and epoch numbers, and long strings cut short with **Show all**. Numbers too big for JavaScript show exactly as written.
  - **Expand all**, **Collapse all** and **Expand to level** 1–6.
  - **Search** (**Ctrl+F**) finds keys and values, highlights them and counts them (“3 of 12”): **Enter** / **Shift+Enter** go from one to the next, **Show only matches** hides the rest, **Esc** clears it.
  - **Copy the path** of any value as JavaScript (`data.items[3].name`), JSONPath (`$.data.items[3].name`) or jq (`.data.items[3].name`), from the path bar at the bottom (which also shows where you are) or a row’s **⋮** menu, which copies its value and key too. **Copy** copies the whole JSON formatted, **Save** downloads it.
  - **All from the keyboard**: arrows move, fold and unfold, **\*** unfolds siblings, **Ctrl+C** copies the value, and typing a key’s first letters jumps to it.
  - **Fast with big responses**: a 20 MB array of 100,000 items opens in seconds, and scrolling and searching keep the page responsive.
  - **Invalid JSON** shows the text with the place it goes wrong marked and said (such as: Unexpected “nope” at line 3, column 8).
  - It replaces Chrome’s **Pretty-print** box. In Firefox, Firefox’s own JSON viewer keeps the responses it shows; this one takes JSON sent as plain text, or all of it when Firefox’s is turned off. **Settings ▸ Behaviour ▸ Show JSON responses in a viewer** turns it off.

## [6.39.0] - 2026-12-04

### Added

- **Draw on any page** (**Ctrl+Alt+A**, or right-click ▸ **Page tools ▸ Draw**): a toolbar opens at the top and the page becomes a sheet to draw on. **Done** or **Esc** stops drawing; the drawings stay on the page, out of the way of its clicks, and come back whenever you open it again, in any tab, after a restart too.
  - **Pens and shapes**, each with a key while you draw: **Pen** (**P**: smooth, following a pen’s pressure, or a pencil), **Highlighter** (**H**: see-through, the text reads through it, and it never darkens where a stroke crosses itself), **Line** (**L**), **Arrow** (**A**), **Rectangle** (**R**), **Ellipse** (**O**), **Text** (**T**), **Picture** (**I**: choose one, or paste or drop it) and **Eraser** (**E**). **Shift** draws straight lines, squares and circles.
  - **Style** beside the toolbar: ten colours or any other, a fill with a pattern (solid, hatched, cross-hatched or dotted), the size, solid, dashed or dotted lines, rounded corners, four fonts and the opacity of anything, pictures too.
  - **Select** (**V**) to move, resize, restyle, duplicate (**Ctrl+D**), copy and paste, bring forward or send back, or delete what you drew; click, **Shift**-click or drag a box around several, or **Tab** through them and move them with the arrows.
  - **Smart snapping**: moved or resized near another drawing, its edges, middles and corners line up with that one’s, or with the middle of the window, and pink guides show it. Hold **Alt** to place it freely.
  - **Undo** and **Redo** (**Ctrl+Z**, **Ctrl+Shift+Z**) for every change, **Clear page** (with **Undo**) and **Hide drawings**.
  - Drawings stay where you put them as the page changes or the window is resized, as sticky notes do, and never make the page wider. They aren’t printed, aren’t kept in private windows, and are part of **Backup & Restore** (`drawings.json`).

### Changed

- In a window too short for every **Page tools** tile with two lines, each says what it does in one (pointing at it shows all of it), so every tool still shows at once.

## [6.38.0] - 2026-12-04

### Added

- **Sticky notes in Windowful tabs**: **Sticky notes** in the menu (☰), the command palette’s **Open sticky notes**, or the note mark on a card (the cards of pages with notes show how many) opens all your notes, grouped by page, each on paper of its colour.
  - **Search** them by their text and pages, and show only some **colours**.
  - Click a page to open it (its tab if it is open), or a note to go to it on its page: it is scrolled into view and flashes. **↑ ↓** move between them, **Enter** opens one.
  - **Copy** a note’s text, or delete it with its bin (**Undo** brings it back).
- **Checkboxes and links in notes**: a line starting with `- [ ] ` or `- [x] ` shows as a checkbox you can tick, and web addresses are links you can click. The note stays plain text: click it to edit it as written.
- **Duplicate** a note (its button, or **Ctrl+D** on its top bar) and **Copy** its text (its button, or **Ctrl+C**).
- **Hide or show sticky notes** (**Ctrl+Alt+Shift+P**, or right-click ▸ **Page tools ▸ Hide or show sticky notes**) puts a page’s notes away, remembered for that page until you show them again.

### Changed

- **Sticky notes look new**: softer paper colours that read well on light and dark pages, a strip of tape, a gently curled corner, a shadow that lifts while you drag, and a top bar that shows when the note was last changed (**Today 12:30**, **Yesterday** or the date). They pop in and out gently (still, if your system asks for less motion).
- A note now grows with its text until you resize it by hand, and the one you click comes to the front of the others and stays there.
- A folded note’s bubble shows the note’s first words when you point at it.

## [6.37.0] - 2026-12-03

### Added

- **Sticky notes on pages**: the new **Sticky note** page tool (**Ctrl+Alt+P**, the Page tools card, or the page’s right-click menu **Page tools ▸ Sticky note**, which puts it where you clicked) sticks a note on the page, ready to write in. It is there again whenever you open the page, in any tab, after a restart too, and what you write is saved as you type.
  - Drag its top bar to move it and its corner to resize it, choose one of seven colours, fold it into a small bubble, or delete it (with **Undo**). Everything works from the keyboard too: the arrows move it, **Enter** writes, **Delete** deletes.
  - **It stays where you put it**: a note is stuck to the part of the page under it, so it moves with it when the page changes above it, and keeps its place as the window is resized. It never goes off the page, never makes the page longer or wider, and isn’t printed.
  - Up to 50 notes a page. They aren’t kept in private windows, and are part of **Backup & Restore**.

## [6.36.0] - 2026-12-03

### Added

- **The weather in the header**: a small button next to the focus timer shows the sky and the temperature where you choose, its picture gently moving. Click it for the forecast there:
  - the temperature now, the sky, what it feels like and today’s high and low, with tiles for the humidity, the wind (and an arrow the way it blows), the chance of rain, the UV index, sunrise and sunset;
  - the **next 24 hours**, hour by hour, and the **next 7 days**, each day’s low to high on a bar against the whole week’s, all in the place’s own time;
  - **°C / °F** at the top, **Refresh**, and **Change place**.
- **Search for any place** by its name, in any language: the places found show with their region and country, and the weather at each one shows as you move through them with **↑ ↓**, before you choose it with **Enter**. Before you type, it offers the city of your computer’s time zone.
- The forecast shows at once as Windowful tabs opens and is read again after 15 minutes; offline, the last one shows. It comes from [Open-Meteo](https://open-meteo.com) (free, no account), which is sent only the place’s name as you search and then its coordinates: nothing about you or your tabs.
- Settings → Appearance → **Weather**: show it or not, the units (**Automatic** goes by your browser’s language), and the place.

## [6.35.0] - 2026-12-03

### Added

- **The selection’s tools**: select text on a page and its toolbar now does much more than highlight:
  - **Translate** it in place, on your computer where the browser can (Chrome’s built-in translator), into the language of your choice; or open it in Google Translate. Copy the translation with a click.
  - **Ask Claude** about it: **Explain**, **Summarise**, **Fact-check**, or type your own question. Claude opens in a new tab next to the page with the text, the page’s title and its address. Prefer ChatGPT, Perplexity or Google AI Mode? Choose it in Settings.
  - **Search the web** for it with your browser’s search engine, in a tab next to the page.
  - **Read aloud**, each word highlighted as it is spoken, with pause, resume, stop and a speed of its own.
  - **More**: save it as a snippet, copy it as a Markdown quote with a link to that place on the page, search only this site, and count its words, characters and minutes to read.
- **What you select, worked out**: a line under the toolbar shows what the selection is worth, ready to copy with a click:
  - units in the other system (`5 mi` → 8.05 km, `72 °F` → 22.2 °C) and money in your currency at today’s rate;
  - dates and Unix timestamps in your time zone, and how long ago they were;
  - a JWT’s claims and when it expires; Base64, URL- and HTML-encoded text decoded; JSON formatted;
  - colours in their other notations, with a swatch; sums worked out (`12 * 4.5 + 3` → 57).
- Settings → Behaviour → **Selected text**: turn the line off, and choose the assistant to ask, the language to translate into and the currency to show money in.

### Fixed

- A panel of the selection’s toolbar that is itself the place to start (a token’s **Details**) now takes the keyboard’s focus when it opens.

## [6.34.0] - 2026-12-03

### Added

- **Four new page tools for developers**, in the wrench button’s **For developers** row, the command palette and the right-click menu’s **Page tools ▸**:
  - **Site data:** the cookies, local storage, session storage, IndexedDB databases, caches and service workers of the page’s site, without opening DevTools. Filter them, edit a value in place (**Ctrl+Enter** saves), delete one or add one, **Copy as JSON**, or **Clear site data** (it asks first).
  - **Page errors:** turn it on, and the errors of every tab gather in one place as they happen: script errors, unhandled promises, `console.error`, failed requests and what the Content Security Policy blocks. The same error again counts up instead of filling the list. Copy one, or all as JSON for a bug report.
  - **Broken links:** checks every link and image on the page, with its progress, and lists the broken ones first (404s, no answer, a missing `#part`, an image that didn’t load), then those that ask to sign in, those redirected and the working ones. Show one on the page, or outline every broken one at once; copy the list.
  - **URL parameters:** the address’s parameters a row each, to edit, switch off, add, sort or remove, the new address shown as you type. Apply it in this tab, open it in a new one, or set the change on **every tab of the site** at once (`debug=true` everywhere).
- **A shortcut for every page tool**: **Ctrl+Alt** with a letter (**⌃⌥** on a Mac) starts it straight away on the page you are on, without opening Windowful tabs, and also while it is open. For example **Ctrl+Alt+S** Screenshot, **Ctrl+Alt+C** Pick a colour, **Ctrl+Alt+I** Inspect, **Ctrl+Alt+N** Switch environment, **Ctrl+Alt+U** URL parameters. Each tile shows its shortcut; change them in Settings ▸ Shortcuts ▸ **Page tools**.

### Changed

- The **Page tools** grid is much wider, four tools a row in most windows, so every tool shows at once without scrolling. **↓** and **↑** go to the tile under or above.
- **The arrow keys move through every list** of the page tools and of Settings: the addresses of **Switch environment**, the rows of Site data, Page errors, Broken links and URL parameters, the QR codes found, the colours, the page tools’ shortcuts and more. **↓ ↑** go to the same button or field of the next row, **← →** between a row’s buttons, **Home** / **End** to the first or last.

### Fixed

- The page tools’ shortcuts now work on Windows with a keyboard layout that has an **AltGr** key (Greek, German, Polish…), where the browser reports Ctrl+Alt as AltGr. In a text field, an AltGr key that types a character there (€, @, ń) still types it.

## [6.33.1] - 2026-12-03

### Fixed

- **Choose a colour…** for a highlight now works: instead of the browser’s colour picker (which lost the selected text when it closed), it opens a picker in the toolbar itself. Drag in its shades and along its hues, or type a colour’s code and press **Enter**; your **recent colours** wait under it, to use again with a click.

## [6.33.0] - 2026-12-03

### Added

- **More highlight colours**: orange, red, cyan and grey join yellow, pink, purple, blue and green in the toolbar that shows as you select text, and in a highlight’s own menu.
- **A colour of your own** for highlights: the rainbow button (**Choose a colour…**) opens the browser’s colour picker. The colour you used last then waits beside the others, on every page, and the **Highlights** dialog has a rainbow chip that shows every highlight in a colour of your own.

### Fixed

- **Switch environment**: a long address (a preview’s host, a deep path) no longer stretches the list sideways. It ends in … inside its row, and its + stays in view.

## [6.32.0] - 2026-12-03

### Added

- **Page tools for developers**, a second row in the wrench button’s grid (**For developers**), also in the command palette and the right-click menu’s **Page tools ▸**:
  - **Responsive views:** the page at phone, tablet and desktop sizes side by side, in a tab of its own. Each view is as wide and tall as that screen, so the page’s media queries apply, and is drawn smaller to fit (or at the zoom you choose). Turn a view sideways, reload it, open it in a tab or remove it; add sizes from the list or type your own (they are kept). **Reload all** reloads every view; type another address at the top to see it instead.
  - **Live reload:** the page reloads by itself while you work on it. **When its files change** reads its page, style sheets and scripts every second: a changed style sheet is swapped in place (the scroll and what is typed stay), anything else reloads the page. **On a timer** reloads it every 2 seconds to 5 minutes. A small pill on the page says it is on, with its own **Stop**; the dialog lists every tab it is on.
  - **Switch environment:** open the page on local, staging or production, the rest of its address kept (`localhost:3000/cart?id=7` → `shop.example/cart?id=7`). Group a site’s addresses once (the open tabs of the same site elsewhere are suggested), then a click, or **1**–**9**, opens the page there; with **Shift**, or its **+**, in a new tab.
  - **Layout debugger:** every box on the page outlined by how deep it is, and what is wider than the screen marked in red with by how much (**N**: the next one). **G** lays a column grid over the page (columns, gutter and width, kept for next time); **O** turns the outlines off and on. The page can still be used meanwhile.
- **Screenshot** takes the whole page too, top to bottom: press **F**, or **Whole page** in its toolbar.
- **Page outline** checks what search engines and shared links see: the title and description (and their length), canonical link, language, viewport, robots directives and link preview image, each marked good, a warning or missing.

### Changed

- The page tools’ grid says in a line what each tool does, and the tools that need a web page say so when the page isn’t one.
- **Measure:** the arrow keys move the ruler by a pixel (**Shift**: 10); with **Ctrl** they make it bigger or smaller.
- **Inspect fonts & styles** draws the element’s box model (margin, border, padding and content, in pixels) as the browser’s developer tools do.

## [6.31.0] - 2026-12-02

### Added

- **Four new page tools**, in the wrench button’s grid (**7**, **8**, **9** and **0**), the command palette and the right-click menu’s **Page tools ▸**:
  - **Screenshot:** drag over an area, click an element or press **Enter** for the whole visible page. The preview offers **Download PNG** (**Ctrl+S**, into your downloads folder, named after the site and the time), **Copy image** (**Ctrl+C**) and **New screenshot**.
  - **Hide elements:** click away ads, cookie banners, pop-ups or anything else in the way. **↑** and **↓** pick the element around or inside the one you point at; **Undo** (**Ctrl+Z**) and **Show all again** bring them back. They stay hidden until the page reloads.
  - **Edit page text:** change any text on the page, to try out wording or tidy it before printing or a screenshot. **Esc** stops editing; a reload puts it back.
  - **Page outline:** the page’s word count, reading time, headings, links and images (and those without alt text), with its headings as a nested list that marks skipped levels. Click a heading to jump to it, or **Copy as Markdown**.

### Fixed

- Downloads from the media downloader and the download manager are saved under the name and in the folder you chose again: Chrome used its own name while download rules were watching.
## [6.30.0] - 2026-12-02

### Added

- **Private (Incognito) windows:** Windowful tabs can now run in them too. Turn on **Allow in Incognito** on its page in `chrome://extensions` (Settings → Behaviour → **Private windows** says whether it is on and takes you there), or in Firefox **Run in Private Windows** in its add-on page.
  - Opened in a private window, it lists only the private windows and their tabs; opened in any other, none of them, as the browser keeps the two apart.
  - Nothing of a private window is kept: no previews, closed tabs, time on sites, or what you typed in the command palette.
  - The switcher, the command palette, the media downloader, page tools, QR codes, snippets and the network inspector all work there. Stars, workspaces, highlights, snoozing, archiving and watching say they are not for private windows.
  - Chrome shows no extension page inside a private window, so the download manager and the network inspector open in a window of their own; Firefox keeps a private window’s downloads with its private downloads.
- **Highlights:** select text on any page to highlight it in one of five colours, with a note if you like. Highlights come back when you open the page again, even after it changed a little. **Alt+Shift+L** shows the page’s highlights at its side, and **Highlights** in the menu (☰) lists all of them, grouped by page, to search, copy or save as Markdown.
- **Picture in picture:** float the video of a page in a small window from the media player, a tab’s card, the command palette or the right-click menu. It can keep playing as you switch away from its tab with Windowful tabs, and gets 10-second skip buttons.
- **Page tools:** a **QR code** maker (for the page, any text, a Wi‑Fi network or a contact) that also reads the QR codes in a picture; a **colour picker** with a magnifier, your recent colours and the page’s own; **Inspect fonts & styles**; and a **ruler** to measure anything on the page.
- **Time on sites:** see how long you spend on each site today, yesterday, this week or this month, with charts. Set **daily limits** per site, and start **focus mode** (with breaks and rounds) to keep distracting sites away while it runs.
- **Network inspector:** the developer tools’ network list for any tab, easier to read: filter as in the developer tools, sort by any column, and see each request’s headers, payload, preview, response and timing. Tick headers to copy just those (as lines, JSON or a table), copy a request as `cURL` or `fetch`, and export or import HAR files.
- **Watched pages:** watch a page, or a part of it you pick, for any change, a text appearing or going, or a number crossing a value. Checks run in the background; a change shows on the toolbar button, as a note on the page and, if you like, as a system notification, with what changed.
- **Download manager:** every browser download in one place, as a list or a grid with pictures. Search, filter, sort and group them; pause, resume, retry, open or delete them, also many at once; and set rules for where each kind of file is saved and how it is named. The toolbar button can show how far running downloads are.
- **Snippets:** save texts you type often and insert them anywhere by typing an abbreviation (`;sig`), from a picker (**Alt+Shift+Space**), the right-click menu or the command palette. Snippets can fill in the date, the page, the selected text, the clipboard, and fields or choices you fill in as they go in.
- **Link preview:** **Shift+click** a link (or the gesture you choose in Settings) to peek at the page in a popup over the one you are on, without leaving it. Drag it, resize it, open it in a tab when you want to stay; pictures, videos and sounds open in a viewer of their own.

### Fixed

- A snippet edited and closed right away no longer loses the last thing typed.
- In a short window the menu (☰) scrolls, so **Settings** and **What’s new** at its end stay in reach.

## [6.29.2] - 2026-12-02

### Fixed

- **Pornhub and other Aylo sites:** downloads no longer fail with “File wasn’t available on site”. Their servers only hand a video to a request that names the page it plays on, which the browser’s own downloads can’t do, so these files are now fetched by the extension’s download manager, which does.
- A direct download a site’s server refuses is taken over by the download manager automatically, with the page as its referrer, instead of being left failed in the browser’s list.
- The media list no longer shows advertisements’ videos, player streams that only play inside the site’s own player, or the page itself listed as a video.
- An expired or refused link now says so (“HTTP 410”, with a hint to reload the page and try again), and a web page sent in place of the file fails clearly instead of being saved or converted as if it were media.
- Converting to MP3, M4A and the like no longer fails over the title, artist and cover tags: when those can’t be written, the file is converted without them.
## [6.29.1] - 2026-12-01

### Fixed

- Ticking one file in the media downloader no longer ticks every file whose size had already been looked up.
- The mouse wheel now scrolls every list and card in Windowful tabs that has a scroll bar, such as the keyboard and mouse shortcuts card. Before, some showed a scroll bar that the wheel couldn’t move. The page under Windowful tabs still never scrolls.

## [6.29.0] - 2026-12-01

### Added

- **The media downloader in the browser’s right-click menus:**
  - On a page, **Media downloader ▸** shows the page’s media, or at once, without opening the list, downloads **the best video**, **the best audio** or **all the pictures** in one ZIP.
  - On a video or a sound, **Download this video** / **Download this audio**. One the page streams opens the media downloader on its kind instead.
  - On a link, **Find media at this link** looks up what is at that address.
  - The toolbar button’s menu opens the media downloader too.
- **More sites and players in the media downloader:**
  - Twitch past broadcasts and live channels, Kick, Rumble, Odysee, BitChute, PeerTube, TED, Coub, 9GAG, Imgur, Pinterest, Bluesky and the Internet Archive.
  - Pornhub, YouPorn, RedTube, Tube8, XVideos, XNXX, xHamster, SpankBang, Eporner, YouJizz and sites built on the KVS player, in every quality.
  - Videos in JW Player (and its playlists), Video.js, Plyr, Vidstack, Mux, Cloudflare Stream, Bunny Stream, api.video, Bitmovin, THEOplayer, Shaka, Clappr, Flowplayer, ArtPlayer, DPlayer, MediaElement and others, and the addresses a page names in its own setup.
- **More filters**: a minimum **length**, the **site** a row comes from, **Only the best of each** (one video and one sound per video) and hiding what you already **downloaded**.
- **More in the list’s ⋯ menu**: **Select the ones not downloaded**, **Invert selection**, **Save as playlist (.m3u)** to play in VLC or mpv, **Save as table (.csv)** and **Show the hidden ones**.
- **More in a row’s ⋯ menu**, also opened with a right-click: **Copy title**, **Select every MP4** (or the row’s format) and **Hide from the list** (with Undo).
- **Drag a row out** of the list onto a folder or the desktop to save its file there.
- **More keys in the list**: **Ctrl+Enter** downloads the ticked rows, **Ctrl+I** turns the ticks round, **Delete** hides a row, **Shift+F10** or the Menu key opens its ⋯, **Ctrl+F** or **/** goes to the search, and **←** **→** **Home** **End** move between the kinds.

### Changed

- **The media downloader opens on All**, not on Videos (on a music site, still on Audio).
- Screen readers hear how many rows the list shows as it changes.

### Fixed

- Some of the media downloader’s Russian and Hebrew texts were garbled.
- **Ctrl+Enter** on a row’s box downloaded that row as well as the ticked ones.
- The Menu key opened a row’s menu and closed it again at once.
## [6.28.0] - 2026-12-01

### Added

- **Choose where the command palette looks.** Chips under its box pick **All**, **Actions**, **Tabs**, **Bookmarks**, **History** or the **Calculator**; or type a sign first: `>` actions, `@` your open tabs, `*` bookmarks, `^` history, `=` the calculator. `?` lists everything the palette understands, and Enter on a sign puts it in the box.
- **Search the web from the palette** with a keyword, as browsers do: `yt cats` searches YouTube. Also `g` Google, `ddg` DuckDuckGo, `w` Wikipedia, `gh` GitHub, `maps` Google Maps, `so` Stack Overflow and `r` Reddit.
- **Pin actions** to the top of the palette, and **give any action a shortcut of your own** (Ctrl or Alt with a letter, a digit or F1–F12) that runs it from anywhere in the palette. Both are in each row’s menu: its **⋯** button, **Shift+F10** or a right-click.
- **More keys in the palette:**
  - **Alt+1** to **Alt+9** run the numbered rows at once.
  - **Alt+↑** and **Alt+↓** bring back what you typed before.
  - **Ctrl+C** copies the highlighted row: an action’s name, a page’s link, an answer.
  - Each action’s shortcut shows beside it.
- **Open the media downloader** from the palette.
- **A Command palette category in Settings**:
  - Five themes (Glass, Nord, Solarized, Dracula, Terminal) besides Windowful tabs’ own.
  - Its place on the screen (top, middle or bottom), its width and its row height.
  - Whether rows show their icons, their second lines, numbers and shortcuts, and whether the keys show at the bottom.
  - Where it looks when it opens, headings for the actions, the recent ones, opening with the last search, and the web keywords.
  - Your shortcuts, each with × to remove it, and buttons to unpin everything, remove every shortcut or forget what you ran and typed.

### Changed

- With nothing typed, the palette lists its actions under headings: Pinned, Suggested, Recent, then this tab’s, the browser’s and Windowful tabs’ own.
- Screen readers hear how many results the palette has once you stop typing, and each row’s keys.

### Fixed

- The media downloader’s checkboxes were stretched sideways instead of square.
- The Markdown icon in the menus looked squashed.
- On small cards without a preview, the Capture preview button was squeezed smaller than the other buttons.

## [6.27.1] - 2026-12-01

### Changed

- Every kind in the media downloader (Videos, Audio, Images, Subtitles) can be picked, also when the page has none of it: the list then says so and offers to show every kind.

### Fixed

- In the overlay on a page, the media downloader’s list and its Options didn’t scroll with the mouse wheel or the touchpad, though they showed a scroll bar.

## [6.27.0] - 2026-12-01

### Added

- **Every quality of a YouTube video.** The media downloader now asks YouTube for the video itself, as yt-dlp does, instead of taking the one small file the page plays:
  - **Every height the video has**, from 144p up to 4K and 8K, 60 fps and HDR, each in its codecs (H.264, VP9, AV1) as a row of its own. Picture and sound come apart above 360p: they are downloaded together and joined into one MP4 or WebM.
  - **Its sound alone**, in each bitrate and, for a dubbed video, each language.
  - **Its captions**, the automatic ones marked, as subtitle rows and to save beside the video.
  - **A playlist’s videos**, each marked with its place (**#3 in the playlist**); Download picks the quality and fetches it then.
- **Music from streaming services.** YouTube Music, SoundCloud, Bandcamp and Yandex Music give the track itself. Spotify, Deezer, Apple Music and Qobuz lock theirs (DRM), so each song of the page (a track, an album, a playlist) is found by its title, artist and length on YouTube Music and saved from there, as spotDL does, marked **Found on YouTube Music**. On Tidal, Amazon Music and other music sites, the song playing is found the same way.
- **More video sites and players**: Vimeo, Dailymotion, Twitch clips, Rutube, Streamable, Loom, and the players other sites embed (JW Player, Brightcove, Wistia, Kaltura, Vidyard and others), with every quality they offer.
- **Social and Russian sites**: VK Video, OK.ru, Dzen, Yandex Video, Yandex Disk, Facebook, Instagram, X, TikTok, Reddit and Bilibili, with each quality, the sound and the subtitles. Some need you to be signed in to the site, as watching would.
- **Convert while downloading**, on your computer: a video to MP4, MOV, MKV or WebM (MOV to MP4, MP4 to MOV…), or just its sound to M4A, MP3, Opus or WAV. If a file can’t be converted, the original is saved and the download says so.
- **More download options**, now in three sections (**Saving**, **Format**, **Connection**):
  - **Save a part**: from one time to another (`1:30`, `90`), checked as you type.
  - **Subtitles**: pick a language to save beside the video.
  - **Tags**: write the title, artist and cover into the file.
  - **One ZIP**: save the ticked files together in one ZIP.
- **Preview** a file in the list before downloading it (its separate sound plays with it); Esc goes back to the row.
- **Copy as a command** for yt-dlp, ffmpeg or curl, ready to paste in a terminal, with the referrer the server wants.
- **Paste a link** into the downloader’s search box and press Enter to list the media at that address.
- **Downloaded** marks the files you already saved; **Forget what I downloaded** clears them. Rows also say **Automatic** (generated captions) and **No sound**.
- **Download the picture** of a video (its cover) from its ⋯ menu.
- **The download manager**: shows joining, converting and zipping as they go, sets how many downloads run at once, and opens from the downloader (**Open the download manager**).
- When a site’s streams are protected by DRM, the list says which site, instead of showing nothing.

### Changed

- A row’s ⋯ menu is in two groups: what to save (options, preview, quality, the picture) and its link (copy it, copy as a command, open it). Its Quality submenu lists each height with its codecs, and the sound only.
- The search box’s hint says it also takes a link.

### Fixed

- A YouTube video playing in 1080p offered only its 360p file.
- Screen readers heard the Filters button as both a toggle and a menu button.

## [6.26.0] - 2026-12-01

### Added

- **A media downloader beside the search box.** Its button lists every video, sound, image and subtitle the page uses, and its badge says how many videos it found before you open it. The list opens on the videos, the largest first:
  - **Each file shows a picture** (its poster or the image itself, or an icon of its kind when it has none), **its name, how long it plays, its size**, its format and its quality. Sizes and lengths the page doesn’t give are asked for while you look.
  - **Kinds**: Videos, Audio, Images, Subtitles or All, each with how many there are. **Filters** narrow them by format, minimum size, minimum quality and how they were found (the page’s requests, a scan of the page, a deep search).
  - **Search** by name, format or address. When nothing matches, it offers to look in every kind or to clear the search.
  - **Six orders**: largest or smallest first, name A to Z or Z to A, longest or shortest first. The order you pick is kept.
  - **What it finds**: files the page plays or loads, streams (HLS and DASH, with their qualities and separate sound), files named in the page, its players’ settings and embedded data (YouTube’s, Vimeo’s, Open Graph and Twitter cards and more), background images, `srcset` pictures and subtitles. Sites that cut a video into ranges (YouTube, Facebook, Instagram) show it as one whole file.
- **Download in one click, to Downloads**: a row’s download button saves the file at once, with its own name and extension. Its ⋯ menu has **Download with options…**, its qualities, **Copy link** and **Open in a new tab**. A video a player builds itself, with no link to it, is recorded instead.
- **Download many at once**: tick rows (Shift+click ticks a range, **Select all** ticks what is shown), then **Download** or **Options…**. **Copy links** copies the links of the ticked files.
- **Download options**, for one file or all the ticked ones, kept for next time (**Reset** puts them back):
  - **Folder inside Downloads**, a **file name** for one file, or **file names** from a pattern for many: `{name}`, `{title}`, `{site}`, `{quality}`, `{index}`, `{date}` and `{kind}`.
  - **Quality** of a stream (best, smallest file, or one you pick), and **Save the sound too** when it comes separately.
  - **When the name is taken**: add a number or replace the file. **Ask where to save each file** and **Show the file when it is done**.
  - **Connections per file** (up to 16, for faster downloads), a **speed limit**, **retries**, and the **referrer** to send for servers that ask for one.
- **A download page** for what needs more than the browser’s own downloads (streams, several connections, a speed limit): each download shows how much of how much, how fast and how long is left, and can be paused, resumed, cancelled, tried again or shown in its folder. A speed limit can be set for all of them at once, and **Clear finished** tidies the list.
- **Deep search and recording**, for media a page hides from its links: a deep search reloads the page with a finder that catches the streams its players fetch, and recording saves what plays when no link can be reached.
- **Made for the keyboard and screen readers**: ↓ ↑ Home End move between the files, Space ticks one, Enter downloads it, Ctrl+A ticks them all, and Esc empties the search, leaves Options, then closes the list. Every control is named, and what changes is announced.

## [6.25.0] - 2026-11-28

### Added

- **Workspaces keep their tabs.** A workspace is a set of tabs that belong together (a project’s pull requests, boards and documents, a client, a trip), and a tab you add stays in it when you close it:
  - **Switch to a workspace none of whose tabs is open, and all of them open again**, in their order, pinned ones pinned, in this window or in a window of its own (Settings → Workspaces). The tab you used last shows at once; the others load only when you go to them, so even a big workspace opens in a moment.
  - **While you are in a workspace** (one of its tabs is open), its closed tabs follow its open ones as greyed cards marked “Closed”. Click one to open it, or Ctrl+click or middle-click it to open it in the background; switching to the workspace again doesn’t reopen the rest. The bin on a closed card takes it out of the workspace (Undo and Ctrl+Z put it back).
  - **When its last tab closes, you are back in All tabs**, and Alt+Shift+` takes you back to it. “Close it” in its menu closes its tabs and keeps them in it (with Undo), and so does closing its window.
  - **New tabs go with you.** A tab you open from one of its tabs, in its window, or while you are in it, joins it until you close it (its tag says “Until closed”, and “Keep in …” keeps it for good); Settings can keep them all, or none. They are still in it after the browser restarts.
  - **The workspace follows you.** Go to a tab or a window of another workspace and that one is in use. When one of its tabs goes to another page, the workspace keeps the new page.
- **Add tabs to a workspace in one move**: Alt+A (a menu of your workspaces, whose digits pick one), a card’s menu → **Add to workspace ▸** (ticked where the tab already is: untick to take it out), **Move to ▸ Workspace ▸** to move a workspace’s tab to another one, dragging cards, tab groups, closed tabs or links onto a workspace’s button, **Alt+Shift+A** on any page, or the browser’s right-click menu.
- **Make a workspace in one step**: + makes one from the selected tabs, from this window’s tabs, from a tab group or empty, and a small card asks for its name, an emoji and a colour. The command palette can also “Save this window as a workspace”.
- **Workspace buttons that say where you stand**: each shows its colour, emoji, name and how many of its tabs are open (a closed workspace is dimmed); Ctrl+click a closed one to open it in a new window. Its menu (right-click it, or the ⋯ beside the one in use) opens or closes it, shows a closed workspace’s tabs without opening them, opens its closed tabs, puts its tabs to sleep, copies its links, renames, moves, duplicates or deletes it (asking first, with Undo and Ctrl+Z). With many workspaces the buttons get a row of their own, and **All workspaces ▾** lists them all.
- **Workspace keys**, inside Windowful tabs and on any web page: Alt+Shift+1…9 a workspace, Alt+Shift+0 all tabs, Alt+Shift+` the one you were in before, Alt+Shift+] and Alt+Shift+[ the next and the previous one. The toolbar button takes the colour of the workspace in use and names it in its tooltip.
- **Workspaces on cards and in the search**: a tab’s card shows which workspace it is in, and the search finds every workspace’s closed tabs (“In Shop”); `in:workspace`, or the **Closed in workspaces** filter, shows only those.
- **Windowful tabs in the browser’s own right-click menus** (Settings → Behaviour can turn them off):
  - On a page: **Add to workspace ▸** (ticked where the page already is, and New workspace with this page), **Switch to workspace ▸**, **Star this page**, **Snooze ▸**, **Archive this tab**, **Copy title and link (Markdown)** and **Show this site’s tabs**.
  - On a link: **Add link to workspace ▸** (kept, closed, until you open it) and **Open link in workspace ▸**.
  - On the toolbar button: **Workspaces ▸**, **Close duplicate tabs** (it shows the copies first, with Undo), **Save this window as a workspace**, **Settings** and **What’s new**.
  - In Firefox, right-click a tab in the tab strip for the page’s items, acting on that tab.
- **What’s new**: after an update, Windowful tabs shows what changed since you last looked, once, the next time you open it (never in the middle of a quick Alt+Q). Read it again from ☰ (a dot marks notes you haven’t read) or the command palette.
- **Jump letters (Alt+J)**: every card gets a letter or two; type them and you are on that tab. Alt+Shift+J on any page opens Windowful tabs with the letters already showing.
- **Rename a tab (F2)**: give a tab a name of your own (“Sprint board”); its card, the search, the big preview and copying it use that name, and the search finds the tab by both names. Names are kept by address, like notes, and are in your backups.
- **Close the tabs beside one**: a card’s menu → **Close multiple tabs ▸** closes the other tabs, those to the right or those to the left (never pinned ones; Undo brings them back). The command palette has them too.
- **Move to ▸**: another window (by its name), a new window, the start or the end of the window, or **Split the window here** (this tab and those after it into a new window). **Alt+Shift+← / →** moves the selected tab (or group) along the tab strip and **Alt+Shift+Home / End** to its start or end, with Undo.
- **Named windows**: give a window a name (double-click it in the window list, or its menu → Rename window…); it shows wherever that window is mentioned and comes back after a restart. Each window in the list has a menu: Go to this window, Rename window…, Merge into this window, Copy links, Sort its tabs ▸ and Close window (with Undo). The command palette has “Go to window: …”.
- **Sort a window’s real tabs** by site, by title or by last use (pinned tabs stay first, tab groups stay together, and Undo puts them back), and **put each site’s tabs in a tab group** in one go.
- **Copy the links of many tabs**: this window’s or every window’s, as a list or as Markdown, from the command palette or a window’s menu.
- **Open links…** in the command palette: paste any text (a mail, a chat message, a list) and every web address in it opens, in this window, a new window or a new tab group.
- **Put the other tabs to sleep** and **Mute the other tabs**, from a card’s menu or the command palette.
- **“New” on tabs you haven’t looked at yet**: a tab that opens behind the one you are on is tagged “New” until you visit it, with a **Not visited yet** filter and the search word “new”. Settings → Cards can turn it off.
- **Card style** in Settings → Cards: Rich (screenshots, buttons and tags, as before), Simple (each site’s icon and only ×) or Plain (just the titles). Whatever you choose, everything a card can do stays in its menu: right-click it, press Shift+F10 or the menu key, or touch and hold it.
- **Twelve new card settings**: buttons on cards (on hover, always, only ×, or none), the picture (a screenshot, the site’s icon, or none), its height, spacing, text size, the site’s name beside the title, site icons, tags on cards, the first line of a tab’s note, when each tab was last used, an edge in a tab group’s colour, and dimming sleeping tabs; and a Large card size.
- **Menus with submenus**: rest the pointer on an item with ▸, click it or press → to open its submenu; type a letter to jump to an item; and each item shows its shortcut (Star Alt+S, Rename F2, Close Del…). **Copy ▸** can also copy just a tab’s title, and a snoozed tab’s menu has **Open now**.

### Changed

- **A card’s menu opens short and tidy**: what you do most comes first (Star, Pin, Rename…, a note; Add to workspace ▸, Move to ▸, Copy ▸; Snooze ▸, Archive, Put to sleep), and the rest is under **More ▸** and **Close multiple tabs ▸**. Tab groups moved into Move to ▸. The menus of tab groups, recently closed tabs, a workspace’s closed tabs, ticked tabs, workspace buttons, windows, the History and the Bookmarks follow the same layout, and nothing that was in them is gone.
- **Settings → Workspaces is redesigned**: how workspaces behave comes first (where a closed workspace’s tabs open, what tabs opened from it do, what the tabs of the workspace you leave do: stay open, go to sleep, or close and stay in it; whether tabs load only when you go to them; whether a workspace keeps a tab’s new page; the tags). Below that, each workspace has a card: its name, emoji, colour and shortcut, its tabs in order (reorder, remove, add this window’s), its automatic rules under “Also include automatically”, and its actions.
- **Settings → Cards** is in parts (Size, What a card shows, Buttons and menus, Tabs, groups and windows); Card size and Title lines moved there from Appearance.
- A workspace’s “Pages to open” are now its tabs. **+** puts the selected tab in a new workspace instead of a whole site’s address, and “Add this site to a workspace…” became **Add to workspace ▸**. Address rules are still in Settings: the tabs they take in show with the workspace, but don’t make it count as open.
- Up to 40 workspaces (was 20), each with up to 300 tabs. Backups keep each workspace’s tabs and emoji, and restoring one into a workspace of the same name adds the tabs it lacks.
- When closing tabs also closes the page Windowful tabs was shown over, opening Windowful tabs again within a minute offers Undo for them.
- The tour teaches the newer keys (Alt+J, F2, Alt+A and the workspace keys) and the browser’s right-click menus, and describes the card buttons the way you have set them.
- Opening Windowful tabs and searching stay quick with many workspaces (40 of 300 tabs each), and the background writes less while you go through a workspace’s tabs.
- Lite mode no longer offers “Capture preview” or “Capture all”: it shows no screenshots.

### Fixed

- Alt+Q and Alt+W tapped right after a page has loaded switch tabs again, instead of leaving Windowful tabs open on that page waiting for Alt to be let go.
- The tour and the “How is Windowful tabs working for you?” question no longer pop up over something you opened right after opening Windowful tabs (the History, Bookmarks or Archive view, the menu, a card’s menu, the big preview).
- Moving tabs to another window while only this window’s tabs are shown names that window in its note (it was blank).
- Firefox: Windowful tabs left open for a while no longer shows tabs that have closed meanwhile, or misses what the tabs do from then on.

## [6.24.1] - 2026-11-27

### Changed

- Workspaces with addresses like `*wrike.com` no longer slow down drawing the switcher (up to tens of milliseconds per draw with several of them before); a workspace’s count follows the window shown.
- Searching inside pages no longer holds the background up after it was idle (it folded every page’s text at once, up to 0.7 s for Greek or Russian pages), its rows no longer vanish and come back on each keystroke, and the “In pages” filter waits for its answer instead of offering a web search.
- The page-text budget is counted in bytes (as the browser’s quota is), so many pages in Greek, Russian or Arabic can’t fill it.
- Notes on web pages stay up long enough to read, and screen readers read them.

### Fixed

- Shortcuts on web pages no longer act while you type in a field or an editor (on a Mac, Option+Shift types € or Ç there), and Alt+Shift with a digit is taken only when a workspace has that digit.
- Switching to the open tab instead of opening a page twice: a different `#…` is a different page (a mail in Gmail, a section), tabs opened behind are left alone, two links opened together no longer close each other, and Undo in Windowful tabs is no longer undone.
- Searching inside pages no longer reads what you type in editors, and forgets a tab’s text when it goes to another page.
- Tidying no longer counts time away (the computer asleep, the browser closed) as time a tab went unused.
- In a frame of another site, Alt+Shift+C no longer puts the page’s address into that frame.
- Workspace changes typed in two fields one right after the other are both saved; a shortcut another workspace has can’t be chosen in its list.
- Alt+L and Alt+B with the search’s results showing act on the highlighted result; on a Mac they no longer take Option+L (@) while typing; after a group or the related view, a new search starts with every kind of result.
- Accessibility: the search’s filter buttons keep the keyboard focus when pressed and are announced with the right count; quieter filter buttons keep a readable contrast; focus rings show in Windows’ high-contrast mode; Settings’ labels point at their controls; each workspace in Settings is named by its title; deleting a workspace leaves the focus in Settings, and editing one returns it to its button.

## [6.24.0] - 2026-11-27

### Added

- Five more themes: Midnight (true black), Ocean (deep blue), Forest (deep green), Paper (a warm light one) and High contrast; in Settings → Theme and the command palette (“Theme: Ocean”).
- Settings: Animations (off: nothing moves or fades), Show the media player, Show the numbers 1–9 on the first cards (Alt+1–9 work either way), Show the window list.
- The first-run tour has a step for the tools for many work tabs: workspaces, searching inside pages and its filter, related tabs.

## [6.23.0] - 2026-11-27

### Added

- Workspaces: sets of tabs that belong together (a project’s pull requests, pipelines and work items, Wrike, a client), made of addresses (“dev.azure.com/contoso/shop”, `*` for anything), tab group names and, if you like, the pinned tabs. Switch to one with its small button by “Open tabs”, with Alt+Shift+1…9 (inside Windowful tabs and on any web page; Alt+Shift+0: all tabs again) or from the command palette: only its tabs, recently closed and snoozed ones show, and Alt+Q / Alt+W go through them. + makes one of the selected card’s site; a card’s menu adds its site to one; Settings → Workspaces edits them (name, colour, shortcut, addresses, groups, pages to open when none of its tabs is open). They are in backups, and a restore adds the ones whose name isn’t there.
- Shortcuts on web pages: Alt+Shift+C copies the page’s title and link as Markdown, S stars it, Z goes back to the tab used before, F opens Windowful tabs on this site’s or project’s tabs, P pins, M mutes, D duplicates, 1…9 / 0 switch workspace; a short note on the page says what happened. Settings → Shortcuts can turn them off (the keys are then the pages’ own).

### Changed

- Backups include the workspaces and every newer setting; the ⓘ card and Settings → Shortcuts list the workspace and web-page keys.

## [6.22.0] - 2026-11-27

### Added

- The search learns what you choose: the result you picked for some words comes first the next time you type them, or their start (as Firefox’s address bar and Raycast do); each choice counts less as the weeks pass, and history pages you visit often or visited today come before others that match as well. On this computer only; Settings → Search can turn it off or forget it all.
- Related tabs (Alt+L, the card’s menu, the palette): a tab with the tabs that belong with it, each saying why: the tab it was opened from, what it opened, its siblings, another tab of the same pull request or work item, and the tabs whose pull request, work item or issue its text names (“Fixes AB#4567”), or that name its own. Put them in a group in one go. Alt+B selects the tab the selected one was opened from.
- “Updated”: a tab whose title or icon changes while you aren’t looking at it (a build finished, a comment arrived, a count went up) is tagged until you look at it, with a filter (⚡) and the search word “updated”. Settings → Cards can turn it off.
- Tidying up: the palette closes or archives the tabs not used for a week (with Undo), and Settings → Behaviour can put tabs to sleep after 1 hour to 7 days, or move them into the archive after 7, 14 or 30 days, by themselves (never the tab you are on, pinned, playing, grouped, starred or noted ones); you are told how many went into the archive, with a button to see them.
- A site’s tabs: a card’s menu and the palette group, or close, all the tabs of its site or project (an Azure DevOps project, a GitHub repository…), with Undo.
- Settings → Behaviour → Switch to the open tab instead of opening a page twice (off unless chosen): a link that opens a page already open shows that tab instead.
- “Copy title and link (Markdown)” in a card’s menu.

### Changed

- Archiving or snoozing many tabs at once redraws the switcher once instead of once per tab.

## [6.21.0] - 2026-11-27

### Added

- Search inside pages: the search also finds open tabs by the text they show (a word from a pull request, a work item, a build log, a document), with the words marked in a line of the page and an “In pages” tag. The text stays in memory on this computer, is forgotten when the tab or the browser closes, and Settings → Search → Search inside pages turns it off.
- A filter on top of the search’s results: how many tabs, tabs by their text, closed tabs, archived pages, bookmarks and history entries matched, as buttons; press one, or Alt+↓ / Alt+↑, to see only that kind (up to 60 of them).
- `in:` and `site:` in the search box: `in:pages`, `in:tabs`, `in:closed`, `in:archive`, `in:bookmarks` or `in:history` keep one kind of result, `site:dev.azure.com/contoso/shop` (or `site:wrike`) one site or project; `site:` alone lists everything of it.
- Azure DevOps, GitHub, GitLab, Bitbucket, Jira and Wrike pages are recognized from their address: cards and results say “PR 42”, “#4567”, “Build 901”, “Release 12”, “Task 123456”, “SHOP-7”, and the search finds them by these words and numbers, their repository and their project (“pr 42”, “build 901”, “shop”).
- Sort by site: a section per site or project (an Azure DevOps project, a GitHub repository, a Jira project…), most recently used first, the sites of a single tab together under “Other sites”.
- Settings → Search: Include the archive, Include recently closed tabs, and how many results the list shows (8, 14 or 24). Settings → Cards: the site tags can be turned off.

## [6.20.4] - 2026-11-27

### Changed

- Snappier with many tabs: closing a tab, sorting, filtering and every other change now redraw only the cards that changed, instead of building every card again (twice, after a close). With 200 tabs, closing one used to rebuild all 200 cards; now about ten.
- Snappier motion: the selected card, menus, the search's results, dialogs, the menu drawer and messages now animate in about two thirds of the time.

## [6.20.3] - 2026-11-27

### Changed

- Tabazing is now called Windowful tabs. Everything you had stays as it was: settings, shortcuts, stars, notes, snoozed tabs, the archive and your previews.
- Backups are now named `windowful-tabs-backup-<date>.zip`; backups made by Tabazing still restore.

## [6.20.2] - 2026-11-15

### Changed

- Opening over a page is close to instant, also while the computer is at full load. In tests with 60 tabs the cards were on screen about 55 ms after the key on an idle machine (it was about 480 ms), about 125 ms with every processor core busy (about 570 ms), and between 130 and 230 ms when Chrome had put Tabazing's background to sleep as well (about 400 ms). Tabazing's invisible copy in the page you are looking at is now also painted ahead, so a shortcut only has to put it on screen; the background tells it of the key press itself instead of through the page (a busy page no longer holds it up); and nothing is asked of the browser one thing after the other before it shows.
- The current page's preview is refreshed as Tabazing opens only when the browser can take the screenshot quickly (about a tenth of a second, counted from when Alt went down). On a computer too busy for that, Tabazing opens at once and the page keeps the preview it has, until the next time you look at that tab. Before, opening waited for the screenshot, up to 0.4 s.
- A switcher prepared in a page is brought up to date each time its tab is shown again, so it opens with the tabs as they are now more often, instead of redrawing a moment after it shows.

## [6.20.1] - 2026-10-27

### Changed

- Tabazing shows up faster: the screenshot of the page you are on is taken as soon as you press Alt, so when the letter (Q, W, E or R) follows, the switcher no longer waits for it.
- Tabazing handles shortcuts and switches more promptly right after taking a screenshot: the sharp copy for the big preview is now saved as JPEG, which takes a fraction of the time WebP did (it was holding everything else up for up to a quarter of a second), and on screens up to 1920 pixels wide the screenshot is kept as it was taken.

### Added

- Currency conversion in the command palette, with today’s exchange rates (`10 usd in eur`, `$10 to €`, `100 rub`): 160+ currencies from open.er-api.com, updated daily; Enter copies the amount.
- The weather in the command palette: `weather Athens` (or `Athens weather`, `Wetter Berlin`, `καιρός Αθήνα`…) shows the temperature and the sky now, what it feels like, the wind and the humidity, from Open-Meteo; °F for places in the United States.

### Changed

- Privacy: the command palette’s money and weather answers are the only things Tabazing fetches from the internet, and only when you ask for them (the place you typed is sent to Open-Meteo); nothing about your tabs is sent anywhere. The extension’s pages may connect to those services only.

## [6.19.0] - 2026-10-26

### Added

- Firefox support (Firefox 140 or later): the same Tabazing, over the page and in its own window, with every feature. `npm run firefox` builds the Firefox copy and the file for Firefox Add-ons.
- In Firefox, Tabazing keeps each site’s icon itself (Firefox gives extensions none), from the tabs you have open.

### Changed

- The texts name the browser you use (“Firefox”, “private window”, “Firefox Add-ons” in Firefox); the extension’s description no longer says “Chrome”.
- In Firefox the command palette offers only what Firefox lets an extension open (its shortcuts dialog); History and Bookmarks open Tabazing’s own views there.

## [6.18.2] - 2026-10-23

### Fixed

- A quick tap of Alt+Q / Alt+W with the keyboard in an embedded frame (an editor, a player) left Tabazing open instead of switching: it now switches.
- With Settings → “always in its own window” (and on pages Tabazing can’t open over), a quick tap left the window open with the search box hidden: it now switches.
- Letters typed right after opening are no longer lost: they all land in the search box.
- Opening soon after a page loads no longer waits for every preview and “Recently closed” to be read first.
- A second Alt+Q / Alt+W while Tabazing was still starting up could be dropped: it now counts.

## [6.18.1] - 2026-10-23

### Fixed

- Ctrl+H or Ctrl+Shift+O over Backup & Restore left two dialogs stacked, the visible one not responding: the history or bookmarks now come in its place.
- The archive opens with the keyboard on its list; Enter on its × closes it instead of opening (and un-archiving) a page.
- The shortcuts card (ⓘ) can be scrolled with the keyboard, so every shortcut can be read.
- In Arabic and Hebrew, the first-run card and the Alt+Q tip on pages are laid out right to left.
- Settings → Accent colour: screen readers now hear each colour’s name in your language instead of a colour code, and the arrow keys move between the colours (one Tab stop).
- The search box’s hint is no longer cut off in Greek and Arabic, and dialog subtitles cut short show their whole text on hover.
- Settings restored from a backup (Lite mode, the language) now apply at once.

## [6.18.0] - 2026-10-23

### Added

- Home and End select the first and the last card, PgUp and PgDn move about a screen up or down (listed in the shortcuts card ⓘ).

### Fixed

- Double-clicking a group tile no longer switches to whatever tab ends up under the pointer once the group opens.
- A quick Alt+W between two tabs of the same group switches back to the other tab, like Alt+Tab, instead of opening the group view.
- Changing the sort keeps the selected card in view.
- While ticking cards, the selected card no longer slides under the floating actions bar.
- Ctrl+Z after closing a tab selects the tab it brought back.

## [6.17.9] - 2026-10-23

### Fixed

- In the command palette, Esc and the arrow keys while typing with an input method (Japanese, Chinese…) went to the palette, and Esc could close Tabazing: they now go to the input method.
- Holding Esc or Backspace a moment too long went through several layers (leaving the palette, clearing the search, closing Tabazing): each press now steps back one layer.
- A long search without spaces (a token, a mangled address) no longer runs off the side of the results.
- The results list now puts tabs whose title matches before those that match only by their address, as intended.
- While searching, “Recently closed” no longer changes its heading to “Closed in the last 7 days” without showing more.
- A word typed with punctuation (“don't” with a plain apostrophe, “my_repo”) now finds its tab.
- On a Mac, characters typed with Option in the middle of a search (such as @ on some layouts) are no longer refused.
- The palette’s media actions now say so when the page doesn’t act on them, instead of closing silently.
- After a click elsewhere hid the search results, clicking in the search box or pressing ↓ shows them again.

## [6.17.8] - 2026-10-23

### Fixed

- Opening Tabazing from a tab outside a group you had entered in another tab showed that group’s view instead of all your tabs.
- Capturing a tab’s preview (Alt+P) inside a group view brought you back to all the tabs, without the quick filter that was on: you now come back where you were.
- A group tile’s menu acted only on the tabs a filter showed (Ungroup left the others grouped, Close group closed only some, Undo of Move group to new window left tabs behind): it now acts on the whole group, as the palette does.
- The duplicates view now shows every copy its button closes, also those in other windows; the palette no longer offers Duplicates inside a group view.
- Undo after leaving a group view no longer takes you back into it.
- In a group view the quick filters count only the group’s tabs, and a filter none of them match is no longer offered.
- Entering a group under a filter (or Starred only) that none of its tabs pass now shows its tabs instead of an empty group.
- Ctrl+← / → inside a group view no longer change the window scope out of sight.

## [6.17.7] - 2026-10-23

### Fixed

- Snoozing a tab with a very long address closed it for good while saying it was snoozed: such a tab now stays open, with “can’t snooze”.
- Undo of a close over a page (the overlay) closed Tabazing: the tab comes back and Tabazing stays open.
- Ctrl+Z now does what the note’s Undo does (a snooze, an archive, a page taken off Recently closed), instead of reopening an older close; with text in the search box it still undoes a close or snooze while its note shows.
- Undo of a snooze or an archive puts the tabs back in their place (not at the end of the window), keeps an unnamed group together, and brings them back with their history.
- Archiving, snoozing or closing one card, or putting one to sleep from its menu, no longer unticks the other ticked cards (or leaves them looking ticked while the actions did nothing).
- Duplicating the last tab of a group keeps the copy in the group, as Chrome’s own Duplicate does.
- Waking a snoozed tab from its card brings it back pinned or in its group, as when its time comes.
- Cancelling a snooze (×, Del, middle-click) now offers Undo.
- Shift+click and Shift+arrows tick the group tiles between the two cards too.

## [6.17.6] - 2026-10-23

### Fixed

- Opening a tab group with Alt+Q / Alt+W (letting go of Alt on its tile) selected its second tab instead of its first when you were on one of its tabs, or when the cards were not sorted by recent use. It now always selects the first.
- Pressing Alt+W twice very quickly and letting go could switch to the first tab instead of the second: a press made while Tabazing was still opening now always counts before letting go of Alt.

## [6.17.5] - 2026-10-23

### Fixed

- Alt+Q / Alt+W went to the wrong tab most of the time (since 6.17.4): Tabazing started from the order your tabs were in when it drew them ahead, not from the order they are in now. Alt+W goes to the tab you used just before again, and Alt+Q to the one used longest ago, however quickly you switch.

## [6.17.4] - 2026-10-22

### Changed

- Opening over a page is much faster, most of all on a busy computer: Tabazing now reads and draws your tabs ahead, invisibly, while you browse, so a shortcut only has to show it (then it checks for anything that changed meanwhile). In tests with 60 tabs it appeared in about 50 ms instead of 200–400 ms, and in about a quarter of a second on a heavily loaded machine instead of up to a second and a half.

## [6.17.3] - 2026-10-22

### Fixed

- Alt+Q / Alt+W / Alt+E / Alt+R could do nothing at all once Chrome had put Tabazing's background to sleep (after half a minute without use): it failed to start again, over and over, because it loaded the translations in a way Chrome can't restart. It now starts again at once, and loads only the few texts it shows itself.

### Changed

- Opening over a page no longer waits for the page's screenshot first (it is taken alongside), and the switcher appears at once instead of fading in.
- On a page too busy to show Tabazing (frozen), it opens in its own window after 0.8 s instead of 2.5 s.

## [6.17.2] - 2026-10-22

### Changed

- Opening over a page no longer blurs the whole page behind Tabazing: it is dimmed with a plain shade instead (the switcher covers it almost completely anyway). Lighter on the graphics card at every open, most on large and high-resolution screens.

## [6.17.1] - 2026-10-22

### Changed

- Previews are saved as WebP instead of JPEG: about a third smaller at the same quality, so about half again as many fit in the space Tabazing keeps for them. Previews saved before stay as they are and still show.
- Each Tabazing page reads only the language it shows, instead of all ten.

## [6.17.0] - 2026-10-22

### Added

- Settings → Cards → **Lite mode**: cards show their page's icon instead of a screenshot, no screenshots are taken, and nothing animates. For slow computers and windows with hundreds of tabs.

### Changed

- Faster to open with many tabs: cards off screen are no longer laid out or drawn until they scroll near (with 60 tabs, the first draw takes about half as long).
- With more than 48 open cards, the default card size uses slightly narrower cards (more fit on the screen, each costs less to draw).
- Dialogs, the menu and the big preview no longer blur the switcher behind them (the dimmed backdrop stays); the dimmed cards and pictures are cheaper to draw.

## [6.16.6] - 2026-10-22

### Changed

- Behind the scenes only: every name in the code, styles and translations is written out in full words. Nothing you see or do changes; the History's look and time range and the open bookmark folders are kept across the update.

## [6.16.5] - 2026-10-22

### Changed

- A tab group's tile: the pictures of its tabs no longer have a coloured frame of their own; the tile's border already shows the group's colour.

## [6.16.4] - 2026-10-22

### Removed

- Unused code and styles (nothing you could see or use changes).

## [6.16.3] - 2026-10-22

### Changed

- The license is the MIT License again: Tabazing is open source (see LICENSE).

## [6.16.2] - 2026-10-22

### Changed

- The license: Tabazing is no longer open source. All rights reserved: it may be installed, used and its code read, but not modified, copied or redistributed without permission (see LICENSE).

## [6.16.1] - 2026-10-22

### Added

- Tabazing is open source under the MIT License (the LICENSE file); the bundled Roboto font keeps its SIL Open Font License.

## [6.16.0] - 2026-10-22

### Changed

- Archive: a middle-click (or Ctrl+Enter) now opens the page in the background, and Tabazing stays open, as in the history and the bookmarks (it no longer takes the page out without opening it: its × still does); Undo puts it back in the archive.
- The history's and the bookmarks' search boxes start empty each time they open, and are emptied when they close; the last search no longer comes back.

## [6.15.0] - 2026-10-21

### Added

- Middle-click (press the mouse wheel on) a recently closed tab to take it off the list; Undo puts it back.
- Middle-click a snoozed tab to cancel its snooze, and a starred page that isn’t open to open it in the background.
- Middle-click a page in the Archive to take it out of the archive, as its × does.
- In the search results, middle-click a tab or a tab group to close it, a recently closed tab to take it off the list, and a bookmark or a visited page to open it in the background.

## [6.14.0] - 2026-10-21

### Added

- Drag a recently closed tab, a snoozed tab or a starred page onto the open tabs: it opens there in the background, and Tabazing stays open (By order, beside the card you drop it on). Onto a tab group's tile, it opens at the end of that group.
- Drag tabs, or a group's tile, onto a window in the list on the left to move them there (Undo moves them back); a page that isn't open opens in that window.
- Drop tabs on Snoozed to snooze them (its choices open), or on Recently closed to close them (Undo reopens them).
- Drop a link from another window or app on the open tabs, a group's tile or a window: it opens there in the background.
- While you drag, the places that take it are outlined.

### Changed

- A group's tile can be dragged in any sort (onto a window, or Recently closed); among the cards it still moves only By order.

## [6.13.1] - 2026-10-21

### Fixed

- Backup & Restore never doubles anything any more: two restores at once (two windows, or the dialog closed and opened again) waited for nothing and made every bookmark twice.
- Restore: bookmarks of addresses that differ only after "#" (such as `#inbox` and `#sent`) were taken for one; the second wasn't brought back, and its note could overwrite the other's.
- Restore: a page bookmarked in two folders came back in one of them only, with the other one's note.
- Restore: a folder you had moved came back empty in its old place.
- Restore: one bookmark Chrome refuses stopped the whole restore halfway; it is now left out and the rest restored. Bookmarks managed by an organization are no longer copied.
- Restore: notes kept the time they were restored instead of the time they were written; a setting with an invalid value reset that setting to its default.
- Restore: a folder holding several backups mixed them; a damaged or non-zip file said "Couldn't restore" instead of "That isn't a Tabazing backup"; broken entries and repeated notes were missing from the counts; bookmarks more than 40 folders deep were dropped.
- Arabic and Hebrew: English titles and addresses keep their punctuation where it belongs ("Hello, world!" showed as "!Hello, world"); dragging a card put it on the wrong side.
- The search, the palette and the bookmarks finder find words typed without their accents ("eglise" finds "Église", "καρτελα" "Καρτέλα").
- The highlighted search result no longer jumps to another row when history or bookmark results arrive late, so Enter opens the one you chose; in the history and bookmarks views, Enter right after typing opens what the text finds.
- Ctrl+H, Ctrl+Shift+O or Alt+R with Settings open opened a view or the palette that couldn't be used; Settings now closes first.
- Alt+R or Alt+E pressed while the switcher was still opening was ignored.
- Shift+→ on the last card wrapped round and replaced the ticked range; Shift+arrows on a group tile or closed card did nothing.
- Closing the selected group tile, or starring a page in the history or bookmarks view, sent the selection back to the first card; loading more history by scrolling moved the selection.
- History: a Shift+click after a new search ticked a range from the old list.
- A star or note on a very long address (over 2048 characters) was dropped without a word; Tabazing now says it can't keep one.
- A tab that went to the New Tab page (or another page Tabazing doesn't list) was logged as closing the page it had been on.
- A tab taken out of a group right after it changed could be remembered in the group (and reopen in it).
- Setting the computer's clock back made Alt+Q do nothing until the clock caught up.
- Capturing previews undid the "recent" order of a tab that Chrome replaced, or closed, meanwhile.
- A snoozed tab whose window closed just as it woke was lost; it now opens in another window, or waits for the next try.
- Quick answers: `cos(90)`, `0.3 - 0.1 - 0.2` and the like show 0, not a tiny leftover; `tan(90)` gives nothing; scientific notation (`2e10`, `1e-7`) is a number, not e; `10 mod -3` is 1; `0,001` is not a thousand; years before 100 and after 9999; dates in a sum, slashed dates (`12/25/2024`) and "Part 1 of 3" no longer give nonsense; `4k` is not −269 °C; `10 c in c` and `0xff in hex` give nothing; `mo` is a month; `15% + 15%` is 30%; `round(-2.5)` is −3; a copied number never has an exponent; "of" in every language (`15% von 80`, `15% от 80`), `Tokyo time?`, `UTC−5` with a real minus sign, and more Russian unit names.

## [6.13.0] - 2026-10-21

### Added

- Seven more languages: Greek, German, Italian, French, Arabic, Hebrew and Romanian, next to English, Spanish and Russian. Choose one in Settings → Appearance → Language, or leave it on Auto to follow Chrome.
- In Arabic and Hebrew, Tabazing runs right to left: the cards, the menu, Settings and every dialog are mirrored, and ← / → still go where they point (← is the next card).

### Changed

- In Hebrew and Arabic, a quick answer reads "1,234" as a thousand, as in English (these languages use a decimal point).

## [6.12.3] - 2026-10-21

### Changed

- MaxiiKK is named as Tabazing's author (in the extension's details and the README).

## [6.12.2] - 2026-10-21

### Changed

- The header's ⓘ (shortcuts) button comes first at the top right, the GitHub link last.

## [6.12.1] - 2026-10-21

### Changed

- History: the full date on a page's "last opened" tag shows only after the pointer stays on the tag for half a second.

## [6.12.0] - 2026-10-21

### Added

- Backup & Restore in the menu (☰): **Download backup** downloads `tabazing-backup-<date>.zip`, a `backup` folder with your notes, bookmark notes, stars, bookmarks, archive, snoozed tabs and settings as JSON files.
- Restore from the backup folder or the zip. A restore only adds: nothing you have is deleted, nothing is made twice, and the backup's notes go over the notes on the same pages and bookmarks. It says what was added, updated and skipped; settings only when you ask.

## [6.11.0] - 2026-10-21

### Added

- History: reaching the bottom of the list loads the next 50 pages by itself.

### Changed

- History: each page has a "last opened" tag saying how long ago ("5m ago", "3h ago", "1 year ago") instead of the time of day; hovering it shows the full date and time.

## [6.10.1] - 2026-10-21

### Changed

- A tab group's tile stands out: framed in the group's colour, its name on a chip of that colour with a tab-group icon, its picture in a frame of it. A tab's group tag is in the group's colour too.

### Fixed

- Dragging a tab onto a tab group's tile puts it in the group whatever the sort (it only worked when sorted By order); moving cards before or after others stays a By order thing.

## [6.10.0] - 2026-10-21

### Added

- A menu (☰) at the top left: a drawer from the left with History, Bookmarks, Archive and Settings, each with its icon and name.
- Every search that finds tabs also finds them by what they are: pinned, asleep, playing, muted, starred, with a note, in a group; and other pages by where they are: closed, archived, snoozed, bookmarked, history (in your language and in English).

### Changed

- History, Bookmarks and Archive open as dialogs, like Settings, over the dimmed switcher, with compact rows; a press beside one closes it.
- History, Bookmarks, Archive and Settings left the header for the menu, so the header keeps only the menu, New tab, the search box, GitHub and ⓘ.
- Tabs dropped on a tab group's tile join it at its end, in their order (a pinned tab is unpinned first), and so do tabs added with "Add to group".
- The switcher and the command palette show at once, with no opening animation.

## [6.9.1] - 2026-10-21

### Fixed

- Alt+Q / Alt+W no longer leave pinned tabs for the very end: they step through the cards in the order shown, so a pinned tab (shown first) is one Alt+Q away from the tab after it. Sorted by recently used, the first Alt+W still goes to the tab used just before, pinned or not.

## [6.9.0] - 2026-10-21

### Added

- History: a heading for each day, rows with previews (or cards, remembered), a time range (today, 7 or 30 days), and Clear browsing data….
- History: tick several pages (Shift+click for a range, Ctrl+A for all) to open, copy or remove them together; Undo after removing; "More from this site" and "Remove all from this site" (it asks first).
- Bookmarks: drag rows to move them, Ctrl+↑ ↓ to reorder, Move to… for ticked rows, and sort a folder by name or date added, all with Undo.
- Bookmarks: tick folders too, Shift+click for a range, Ctrl+A for all; the bar opens, moves, copies or deletes them.
- Bookmarks: Open all in a new window or in a new tab group; Duplicates shows the addresses bookmarked more than once; Bookmark your stars into a "Tabazing stars" folder.
- Bookmarks: the edit dialog has the note too and says where a page is bookmarked already; edits, new bookmarks and new folders have Undo.
- Ctrl+H (⌘Y) opens the History view and Ctrl+Shift+O (⌘⌥B) the Bookmarks view, from the switcher or from each other; the command palette has both too, and the ⓘ card, Settings → Shortcuts and the tour explain their keys.
- Both views: a middle-click or Ctrl+Enter opens a page behind Tabazing; Home, End, PgUp and PgDn move; matched words are marked; the big preview of a page without a picture shows what is known about it.
- Notes on bookmarks are found by the main search and the command palette.

### Changed

- Both views start with the focus in their search box, and bring back the last search (selected, so typing replaces it); the bookmarks also bring back the folders left open and the selected row.
- Esc in either view empties the search first, then unticks, then closes.
- History's count reads "50 shown" while there are more pages to load; searching says when it could only look through your newest 5000 visits.
- Opening more than 15 tabs at once, or deleting 10 bookmarks or more, asks first.
- On narrow windows the rows keep only their ⋯ menu.
- The Tabs Archive folder is marked as Tabazing's archive, with a way to its view.
- Big bookmark collections stay quick: the search waits for a pause in typing, far rows aren't laid out until needed, and previews load as rows come into view.

### Fixed

- A removed history page can be put back (Undo), also on Chrome versions that don't take a page's title and time.
- A note on a bookmark deleted elsewhere (in Chrome's bookmark manager) is dropped.

## [6.8.0] - 2026-10-21

### Added

- A Bookmarks button (after History) opens all your bookmarks as a tree with previews. Open, preview big, copy, star, snooze; add, edit (name, address, folder), delete one or several ticked at once, delete whole folders, all with Undo; search by name, site, address or note, typos forgiven.
- Notes on bookmarks: a bookmark's own note, kept with that bookmark even when its address changes, separate from the notes on tabs.
- A search box in the History view: pages by title, site, address or their note, typos forgiven.

### Changed

- The History button moved to the right of New tab, with the new Bookmarks button after it.

### Fixed

- A dialog opened from the History view (Bookmark…) no longer opens behind it.

## [6.7.0] - 2026-10-21

### Added

- A History button right of Settings opens your browsing history, newest first, 50 pages at a time with **Show 50 more** at the bottom. Each page shows its preview when Tabazing has one, otherwise its icon; open it, see it big, remove it from Chrome's history with its trash button (or Del), or use its ⋯ menu to open it in a new window or behind, copy, star, note, bookmark, snooze or archive it.
- Recently closed entries have a trash button that takes them off the list.

### Changed

- A recently closed tab's star moved into its ⋯ menu, to make room for the trash button.

## [6.6.3] - 2026-10-20

### Changed

- In the search results and the command palette, pointing at a row no longer moves the highlight: only ↑ / ↓ do, as with the cards. A click still opens or runs the row you click.

## [6.6.2] - 2026-10-20

### Changed

- A new icon in the switcher's modern look: four rounded tiles in blues on a dark rounded square, one of them lit, the tab you switch to.

## [6.6.1] - 2026-10-20

### Changed

- A card's buttons (star, ×, the quick actions, Capture preview) show only while the mouse is on the card, no longer on the selected card: the keyboard can't press them anyway (it has the card's menu, Shift+F10). A starred page's star and a note's button stay in view.

### Fixed

- While Alt is held (Alt+Q / Alt+W), Settings and New tab stay at the left end of the header and GitHub, ⓘ and Archive at the right, instead of bunching up together.

## [6.6.0] - 2026-10-20

### Added

- A GitHub button at the top right, left of the shortcuts button (ⓘ), opens Tabazing's repository in a new tab.

## [6.5.2] - 2026-10-20

### Fixed

- Clicking a card's buttons (×, the quick actions) no longer makes Chrome warn about a focused element hidden from screen readers: the focus stays in the search box, and a button that is given the focus back is no longer hidden while it has it.

## [6.5.1] - 2026-10-20

### Changed

- The look follows today's Material UI rather than the older Material style: quieter surfaces with thin borders and soft shadows, gently rounded corners, compact buttons, and no ripple on press.
- The keyboard focus is a soft halo in your accent colour; the selected card has an accent edge with that halo, and the highlighted search result and menu item are tinted with the accent instead of lifting and glowing.
- The open tab group sits on its own raised panel with a floating bar (the way back, the group's colour, name and tab count, Sort and filters) that stays at the top while you scroll.
- The capture-progress window and the cards Tabazing shows on web pages have the same look.

### Fixed

- Menus, select lists and small cards open right at what opened them and drop down from it (or up, when there is no room below), instead of growing in place; a long menu scrolls instead of running off the screen.
- A card's menu opened from the keyboard (Shift+F10, the menu key) drops from the card's ⋯ button instead of below the whole card.

## [6.5.0] - 2026-10-20

### Changed

- A new look in the manner of Material Design (as Material UI draws it): colours made from your accent colour for both themes, tonal surfaces with elevation shadows, rounded shapes, highlights on what you point at, and a ripple where you press.
- The header is a top app bar: a pill-shaped search bar, "New tab" as a floating action button, text buttons for Settings and Archive.
- Cards are elevated cards; filters, sorting and the setup actions are Material chips; the window list is a navigation drawer.
- Menus, dialogs, the command palette, the search results, the tooltip, the actions bar (a floating toolbar) and the note at the bottom (a snackbar) are drawn as Material draws them. Settings has switches and a navigation list, and its selects and text boxes are outlined fields.
- The archive opens as a full-screen dialog, the tour as a card on the accent's container colour.
- Roboto comes with the extension (Latin and Cyrillic), so the text looks the same everywhere.
- The capture-progress window and the first-run and "use Alt+Q" cards on web pages have the same look.

## [6.4.1] - 2026-10-20

### Changed

- Hovering a card no longer selects it: the selected card (lifted, what Enter opens) stays where the keyboard put it, and only a click switches to the tab. The same in the archive.

## [6.4.0] - 2026-10-19

### Added

- Tab groups from Tabazing: a tab's menu has "Add to group…" (the window's groups, or "New group…" with a name and one of Chrome's colours) and "Remove from group"; ticked tabs get "Add to group…" under More; the command palette can open, ungroup or close the current tab's group, and add the current tab to a group or take it out of one.
- A tile's menu has "Name and colour…", "Move group to new window", "Collapse / Expand in Chrome", and Put to sleep, Mute, Snooze and Archive for the whole group.
- A tile works like a card: Del, its × or a middle-click close the group (Undo brings it back), Ctrl+click, its tick box or Ctrl+Space tick all its tabs (some ticked shows a dash), Space or Shift+click show all its tabs' pictures big.
- A tile shows what its tabs are doing: "Current tab", how many play sound, sleep, have a note or a star, "Collapsed" in Chrome's tab strip, and its window when all windows are shown.
- Search finds tab groups by name (Enter opens one), and in a group lists that group's tabs first.
- "By order": drag a tile to move the whole group, or drop tabs on a tile to put them in that group.
- Settings → Cards → "Alt+Q / Alt+W go round inside a tab group" (off by default): they wrap at the group's ends instead of stepping out.
- A tour step about tab groups, and screen readers hear when you go into or out of a group.

### Changed

- Esc in a group goes back to all the tabs (one level back, as elsewhere); Esc again closes Tabazing. The "All tabs" button shows the key.
- Opening Tabazing in any way from a tab outside the group it was in leaves that group, as Alt+Q / Alt+W already did. Stepping out of a group with Alt+Q / Alt+W no longer forgets it until you actually go elsewhere.
- By recent use, the tab you used just before is always one Alt+W away, even when it is pinned (pinned tabs are still shown first).
- Sorted by name, a group's tile goes where its group's name does.
- Filters and the Starred filter keep groups as tiles, showing only the tabs they let through.
- An unnamed group is called by its colour ("Blue group"), as Chrome shows it.
- "Reopen in the background" on a closed tab Chrome remembers says it opens without its history.

### Fixed

- Merge windows broke up the other windows' tab groups; it now moves them as groups, and Undo puts them back in their groups.
- "Move to new window" took tabs out of their group; their group now goes along (Undo puts them back in it).
- "Select all" ticked tabs inside group tiles without showing it; a tile now shows its tabs' ticks.
- Undo after closing every tab of the group you were in brought the tabs back, but not the group view.
- Group changes made in Chrome while Tabazing was open (renamed, recoloured, tabs moved in or out) only showed after reopening it.
- The palette's "New tab" in a group didn't add the tab to the group, unlike the header's.
- A snoozed tab, or a closed tab reopened from Tabazing's own log, came back outside the group it was in.
- Close duplicates could close the copy inside a group and keep the loose one.

## [6.3.1] - 2026-10-19

### Changed

- Nothing you can see: a test now covers stepping inside a tab group by recent use (after going from one of its tabs to another, Alt+W goes back to the first).

## [6.3.0] - 2026-10-19

### Changed

- Alt+Q / Alt+W keep tab groups as tiles: a group is one step, and letting go of Alt on its tile opens the group instead of switching tabs. Inside a group they step through its tabs; before its first tab or after its last they step out of it, to the card before or after its tile (another group's tile opens only when you let go of Alt on it). This replaces 6.2.0's way, which showed every tab on its own while Alt was held.
- Alt+Q / Alt+W from a tab outside the group Tabazing was inside of (after going elsewhere in Chrome itself) leave the group and step among all the tabs.

## [6.2.1] - 2026-10-19

### Fixed

- A tab group with fewer than four tabs showed empty placeholders in its tile. Its picture now has one cell per tab: one fills it, two sit side by side, three are one big and two small.
- The thin "stacked card" edge under a group's tile, which looked like a stray line, is gone.

## [6.2.0] - 2026-10-19

### Added

- Settings → Cards → "Show tab groups as tiles" (on by default): off, every tab has its own card again, tagged with its group's name.

### Fixed

- Inside a tab group, Alt+Q / Alt+W couldn't reach the tabs outside it. While Alt is held they now step through every tab in the usual order, out of the group too; staying open brings the group view back.

## [6.1.0] - 2026-10-19

### Added

- Tab groups: each of Chrome's tab groups shows among the cards as one tile in the group's colour, its picture the group's first four tabs. Opening a tile shows only that group's tabs, and Tabazing stays inside the group every time it opens until you leave it ("‹ All tabs", Backspace in the empty search box, or the palette's "Leave the tab group"). Alt+Q steps through the group's tabs there, and "New tab" opens the tab in the group.
- A tile's menu: open the group, copy its links, bookmark it, ungroup it, or close it (Undo brings the tabs back in a group of the same name and colour).
- "Bookmark…" on every tab (its menu, a recently closed tab's, a group's, and More for ticked tabs): a dialog to choose the bookmarks folder (find one by name, or make a new one), starting on the folder used last, with Undo. The palette's "Bookmark this page" opens it too.
- Recently closed tabs have a note button and a menu: reopen, reopen in a new window, reopen in the background, copy link, star, note, bookmark, snooze, archive, and remove from the list (Del too, with Undo).
- Search results and the cards tag a tab with its group, outside the group view.

### Changed

- The highlighted result in the search list and the command palette lifts and glows like the selected card.
- The rows in the media player's list no longer light up or take the keyboard focus themselves: only their buttons do.

### Fixed

- A note is shown on a search result found by it whatever state its page is in: a recently closed, archived, bookmarked or visited page, not only an open tab. Those are now found by their notes too.
- A video playing muted or with its volume at 0 (a YouTube video with the sound off) was missing from the media player. The site's own player now shows there; muted autoplay in feeds and hover previews still doesn't.

## [6.0.1] - 2026-10-18

### Changed

- The source is organized into folders: the pages in `markup/`, the stylesheets in `styles/` and the shared modules in `utils/` (was `lib/`).

## [6.0.0] - 2026-10-18

### Removed

- Tabazing's own New Tab page. Chrome's New Tab page is back; Alt+Q there opens Tabazing in its own window, as on other `chrome://` pages. The "New tab" button and the palette's New Tab action still open a new tab.

## [5.2.0] - 2026-10-18

### Changed

- Clicking empty space anywhere in Tabazing (the backdrop, the header, between cards) no longer closes it; Esc does.
- Alt+R opens the command palette on its own, over the dimmed backdrop, without showing the switcher behind it. Opened from inside the switcher (> or Ctrl+K) it still shows over the dimmed switcher.

## [5.1.4] - 2026-10-18

### Changed

- Every action in a tab's menu (⋯, right-click, Shift+F10) has an icon before its name, the same as on the tab's buttons.

## [5.1.3] - 2026-10-18

### Fixed

- The command palette's list didn't scroll with the mouse wheel.

## [5.1.2] - 2026-10-18

### Fixed

- Opening the command palette shrank the whole switcher into a column as wide as the palette, which looked like the window resizing and broke the overlay. The palette now opens over the full switcher at the top of the screen.

## [5.1.1] - 2026-10-18

### Changed

- A tab's menu (⋯, right-click, Shift+F10), its buttons and its speaker say just what they do: "Reload", "Duplicate", "Pin", "Mute", "Archive", "Close" instead of "… this tab" (the command palette, which acts on the tab you came from, keeps "this tab").

### Fixed

- Opened from a small browser window (where Tabazing can't draw over the page), Tabazing's own window came out barely wider than the command palette; it is now at least 1000×680, centred on that window.

## [5.1.0] - 2026-10-18

### Added

- **Settings → Shortcuts**: the Chrome shortcuts that open Tabazing (previous card, next card, open and stay, command palette), each with the key Chrome has for it now or **Not set**, and a **Change** button that opens Chrome's shortcuts page; below them, the keys that work inside Tabazing.
- Settings opens on the category you used last.

### Changed

- **Settings is a dialog** in the middle of the screen, with a title, a **×**, its categories (Appearance, Cards, Search, Behaviour, Shortcuts) down the left and the chosen one's settings on the right; in a narrow window the categories are a row of tabs. The arrow keys, Home and End move between the categories; Esc, the × or a click outside closes it.
- "Change the Alt+Q shortcut" and "Keyboard and mouse shortcuts" left Settings: the Shortcuts category does both. The ⓘ card stays, and points to Settings → Shortcuts.

## [5.0.0] - 2026-10-18

### Changed

- **The command palette opens with Alt+R** (⌥R on a Mac) instead of Ctrl+Shift+Space, next to Tabazing's other keys; Alt+R inside Tabazing opens it too. Chrome keeps a shortcut it has already assigned when Tabazing updates: if yours still says Ctrl+Shift+Space, change it at `chrome://extensions/shortcuts`.
- "Show more" under Recently closed is a quiet text button that fills with the accent colour when you point at it.

## [4.1.2] - 2026-10-18

### Changed

- The **Merge windows** and **N duplicates** buttons moved to the **Open tabs** row too, before Sort and the filter chips; the toolbar above keeps only "Capture all previews".
- More room under the **Open tabs** row, so a hovered card no longer touches its buttons.

### Fixed

- Clicking an empty part of the header (around the search box or the media player) closed Tabazing.

## [4.1.1] - 2026-10-18

### Fixed

- This changelog: the 4.1.0 notes were released under "Unreleased".

## [4.1.0] - 2026-10-18

### Added

- **Command palette**: press **Ctrl+Shift+Space** (⌘⇧Space) on any page, or type **>** in the search box or press **Ctrl+K** (⌘K) in Tabazing. One box runs Chrome actions (new window, Incognito, reopen closed tab, Chrome's settings, extensions, history, downloads, passwords…), actions on the current tab (reload, duplicate, pin, mute, close, close others, move, zoom, full screen, copy link, bookmark) and Tabazing's own (close duplicates, merge windows, sleep tabs unused for a week, snooze, archive, theme, sort, capture previews, media…), and shows the same results as the search box.
- Quick answers in the palette: sums and percentages, unit conversions (length, weight, temperature, volume, area, speed, data, time), number bases, colours (with a swatch), time zones and date arithmetic. Enter copies the result; worked out on your computer. Currency isn't offered, as it would need the internet.
- The palette remembers the actions you ran recently, and finds actions by their English names in every language.
- The shortcuts card (ⓘ) and the tour cover the command palette.

### Changed

- Sort and the filter chips moved from the toolbar to the end of the **Open tabs** heading, which they apply to; the toolbar row takes no room when it has nothing to show.
- The Starred, Audio, Pinned, Asleep and Notes chips show only their icon and count; their name is in the tooltip and is what screen readers say, with the count.

## [4.0.0] - 2026-10-18

### Added

- **New Tab page**: Tabazing now provides Chrome's New Tab page (search box, your most visited sites, your starred pages, your shortcut), so the switcher opens as a real overlay there too instead of a separate window. Chrome asks once whether to keep it: choose "Keep it" ("Change it back" turns Tabazing off).
- An **ⓘ** button in the header lists every keyboard and mouse shortcut; the shortcut hint row is gone.
- A **⋯** button on each card, and right-click, open the card's full menu of actions.
- Selection: Ctrl/⌘+click ticks a card, Shift+click on a tick box ticks a range, Shift+arrows extend the selection and Ctrl+Space ticks the selected card.
- Undo for "Merge windows" and "Move to new window"; Undo after closing tabs brings them back with their back/forward history.
- Snooze: "Pick a time…" for any date and time, "Tomorrow evening" after 17:00, and a "Back from snooze" tag on tabs a snooze has just reopened.
- "Show more" in Recently closed.
- New settings: pinned tabs first, show Recently closed, show Snoozed, show "days ago" tags, title lines, search history / bookmarks, always open in its own window, replay the tour, keyboard shortcuts (grouped into Appearance, Cards, Search and Behaviour).
- The first-run tour also covers snooze, archive, windows and the media player.
- "Capture all previews" shows how long is left, and mutes each tab while it shows it.
- Media player: double-click a row in its list to play or pause it.

### Changed

- **Shift+click on a card opens the big preview** (it was Ctrl+click), and a plain click always switches to the tab, even while some are ticked.
- Alt+Q / Alt+W are described everywhere as they work: the previous / next card in the list, wrapping around; hold Alt and let go to switch.
- While you search, cards that don't match are dimmed, and the search box says what it searches (and leaves out history or bookmarks if you turn them off in Settings).
- Card headers are tidier: age, window and pinned tags sit on the preview, the star and × take no room until shown, and titles can use two lines. Cards show their most used buttons (pin, snooze, archive, note) and ⋯ for the rest.
- The header adapts to narrow windows: the search box is smaller, and the media player moves below it.
- No more "click again" confirmations: everything that asked for one now has Undo.
- The theme follows the system by default; in the light theme the selection and focus rings are darker so they stay visible.
- When Tabazing has to open in its own window (Chrome's own pages), the window covers your browser window.
- Toasts sit above the actions bar and stay while you point at them; the toolbar-icon tip shows at most 3 times; "Merge windows" moved into the windows list; "Capture all previews" is a compact button.
- Clicking between cards or on section headings no longer closes Tabazing; only clicking the backdrop does.
- Cards whose preview is still loading show a plain placeholder instead of "No preview yet".
- Clearer messages when an action fails, and consistent wording ("By recently used", sleep / asleep, close Tabazing).
- Media player detection matches Chrome's own media controls in more cases: video calls are left out, players moved within the page or inside web components are followed, streams of unknown length count after 5 s, the page's own playing / paused state is used, and the list is checked against the pages each time Tabazing opens (removed players, unloaded or crashed tabs drop out). Media in popup and app windows is listed too.

### Removed

- The shortcut hint row (see ⓘ).
- Ctrl+click for the big preview (now Shift+click) and Shift+click on a card for a range (now Shift+click on its tick box).
- Tabs that only make sound without media (games, calls) no longer appear in the media player, as in Chrome.

### Fixed

- Enter in the search box could open a hidden search result instead of the selected card.
- Media playing in a page that changes its own address (as YouTube does between videos) dropped out of the player.

## [3.1.2] - 2026-10-18

### Fixed

- A video stopped because you started one in another tab (as YouTube does) disappeared from the media player's list; like in Chrome's own media controls it now stays, paused.
- After Tabazing was updated or reloaded, media playing or paused in tabs that were already open was missing from the player until something changed there; those pages now report what they play right away, and a page that loads (or changes its own address) is asked again once loaded.

## [3.1.1] - 2026-10-18

### Fixed

- The media player listed tabs whose video or audio had never played. It now follows Chrome's own media controls exactly: media shows up only once it has played with sound (never muted autoplay, videos without sound or sounds under 5 seconds), stays while paused, muted or finished, and leaves when it is taken off the page, the page loads something else, its source is reset, or it has been paused for an hour.

## [3.1.0] - 2026-10-18

### Added

- A media player in the header, beside the search box: the preview and title of what a tab is playing, with Previous, Play / Pause and Next. Its ⌄ button lists everything playable in all your tabs, each with its own buttons and Go to tab.
- Previous and Next work on sites that offer them to the browser (YouTube, Spotify, SoundCloud and others); play / pause works on any page with audio or video. Tabs already open when Tabazing is installed or updated get the player right away.

## [3.0.3] - 2026-10-17

### Removed

- For developers: 122 strings nothing used any more (for a tab-groups panel, bookmark editing, Help / Pro links, old tour steps and the old dropdown sections) are gone from every dictionary, and a test now fails if a string goes unused. Nothing changes for people using the extension.

## [3.0.2] - 2026-10-17

### Changed

- For developers: the translation function is `t(key, params)` (it was `getTranslation`); a test makes sure no local variable named `t` hides it where it is called. Nothing changes for people using the extension.

## [3.0.1] - 2026-10-17

### Changed

- Translations use ICU MessageFormat: named placeholders (`{title}`) and one plural message per counted phrase, which picks the right form from the count with each language's own plural rules, instead of a separate string per form. Counts in messages are written the way your language writes numbers (1,500 in English, 1 500 in Russian).

## [3.0.0] - 2026-10-17

### Changed

- The switcher opens faster: before its first draw it reads only the previews of the first cards on screen (the rest follow at once), and its settings once instead of three times.
- Faster while open: ticking, starring, muting or putting a tab to sleep redraws only that card, a preview saved meanwhile updates only its card, moving the selection touches only two cards, resizing redraws once per frame, icons are parsed once, screenshots aren't decoded again on every redraw, and web addresses are parsed once.
- All translations live in one place, `dictionaries/<lang>.json` (English, Spanish, Russian). The text Chrome itself shows (the extension's name, description and shortcut names) is generated from them into `_locales/` with `npm run i18n`.

### Removed

- Support for Chrome 116–122: Tabazing now needs Chrome 123 or later (it loads its dictionaries as JSON modules).

## [2.0.0] - 2026-10-17

### Added

- Shift+F10 (or the Menu key) opens a menu of every action for the selected card: select, star, copy link, capture, reload, duplicate, sleep, mute, pin, snooze, archive, note, close. Every button on a card is now reachable from the keyboard.
- A visible focus ring on every control; controls that only show on hover (tick box, star, ×, window merge) also show when they get the keyboard focus.
- In the archive, Ctrl+Z (⌘Z) undoes removing a tab, like the Undo button.
- README with a guide to every feature.
- Unit tests for every module (Vitest + jsdom) in `tests/`, with an in-memory fake of the `chrome.*` APIs; run them with `npm test`. Every element carries a `data-testid`, which the tests select elements by.

### Changed

- Tab and Shift+Tab move the keyboard focus through Tabazing's buttons and fields, like on any page. They step through the cards only while Alt is still held after Alt+Q / Alt+W (like Alt+Tab).
- While the search box has the focus, number keys type into it, so a tab whose title starts with a number can be searched for. Jump to a numbered card with Alt+1–9 (⌥1–9 on a Mac).
- Enter and Space on a focused button press that button instead of opening the selected tab.
- Settings, dialogs, the archive and the big preview keep the keyboard focus inside them while open, and give it back to what opened them when they close.
- Screen readers: the search box announces the selected card and search result, ticked tabs are announced as checked, each card says its site, buttons on cards no longer break the list, toasts and alerts are announced reliably, and the switcher is named in your language.
- The faintest text is brighter, so it keeps at least 4.5:1 contrast in both themes and over any page; dimmed cards dim only their picture, not their text.
- Small buttons (tick box, small quick buttons, the speaker, window merge) take clicks across at least 24×24 px.
- With "reduce motion" turned on in the system, nothing in the switcher animates.
- The note tooltip stays while the pointer is on it, and Esc hides it.
- The "use Alt+Q" note and the first-run card on web pages are dialogs that Esc closes, and they no longer disappear while the pointer or the keyboard focus is on them; their × is easier to hit.
- The "Capture all previews" progress bar is named for screen readers.
- Faster: each screenshot is decoded once instead of twice, saving a preview reads the open tabs and the bookmarks once instead of twice, closing many tabs writes the closed-tab log once, "Capture all previews" reads one index instead of every preview, and Alt+Q prepares the switcher while it takes the current tab's screenshot.

### Removed

- Tab / Shift+Tab no longer step through the cards unless Alt is held (use the arrow keys).
- Plain 1–9 no longer switch tabs while the search box has the focus (use Alt+1–9).

### Fixed

- A snoozed tab also appeared under "Recently closed".
- The tick box's tooltip said Ctrl+click selects a card; Ctrl+click shows the big preview.
- One malformed stored value stopped Tabazing from remembering pages Chrome refuses to screenshot for the rest of the browser session.

## [1.15.2] - 2026-10-17

### Fixed

- Alt+E opened the switcher on the previously used tab instead of the current one.

## [1.15.1] - 2026-10-17

### Changed

- Search results that match equally well are ordered by status: open tabs, then recently closed, archived, bookmarks, history.

### Fixed

- Typing in the search box lagged with a large history (up to ~300 ms per keystroke): scores are now remembered and the work is done once per frame.

## [1.15.0] - 2026-10-17

### Changed

- The search dropdown shows one list ranked by how well each result matches, instead of separate sections; an icon at the end of each title row says where the result comes from.

## [1.14.4] - 2026-10-17

### Fixed

- The cards flickered as the switcher opened.

## [1.14.3] - 2026-10-17

### Changed

- The selected card lifts and glows in the accent colour instead of the outline ring; the other cards step back.

## [1.14.2] - 2026-10-17

### Fixed

- Clicking a dropdown's button while it was open closed it and opened it again at once.

## [1.14.1] - 2026-10-17

### Changed

- The archive overlay is opaque black (white in the light theme).

## [1.14.0] - 2026-10-17

### Added

- An × on each archived tab removes it from the archive without opening it (also Del), with Undo.

## [1.13.0] - 2026-10-17

### Added

- Archive: a button on every tab card moves the tab into a "Tabs Archive" bookmarks folder in "Other bookmarks".
- An Archive button in the header opens an overlay with every archived tab and its preview; clicking one opens it again and takes it out of the archive.
- Archived tabs show up in the search dropdown.

## [1.12.1] - 2026-10-17

- First version in this repository.

[6.61.0]: https://github.com/maxiikk/tabazing/compare/335fb6c...HEAD
[6.60.0]: https://github.com/maxiikk/tabazing/compare/19f3895...335fb6c
[6.59.0]: https://github.com/maxiikk/tabazing/compare/5f7169b...19f3895
[6.58.0]: https://github.com/maxiikk/tabazing/compare/ac74f0a...5f7169b
[6.57.3]: https://github.com/maxiikk/tabazing/compare/9ea0e4f...ac74f0a
[6.57.2]: https://github.com/maxiikk/tabazing/compare/e92adfa...9ea0e4f
[6.57.1]: https://github.com/maxiikk/tabazing/compare/0689aae...e92adfa
[6.57.0]: https://github.com/maxiikk/tabazing/compare/3910e8d...0689aae
[6.56.0]: https://github.com/maxiikk/tabazing/compare/8ccdc0f...3910e8d
[6.55.0]: https://github.com/maxiikk/tabazing/compare/ecbc105...8ccdc0f
[6.54.0]: https://github.com/maxiikk/tabazing/compare/ba4a47f...ecbc105
[6.53.0]: https://github.com/maxiikk/tabazing/compare/e62d105...ba4a47f
[6.52.0]: https://github.com/maxiikk/tabazing/compare/aa0bd94...e62d105
[6.51.0]: https://github.com/maxiikk/tabazing/compare/d3af0ab...aa0bd94
[6.50.3]: https://github.com/maxiikk/tabazing/compare/56b6c74...d3af0ab
[6.50.2]: https://github.com/maxiikk/tabazing/compare/be9d478...56b6c74
[6.50.1]: https://github.com/maxiikk/tabazing/compare/0777ac7...be9d478
[6.50.0]: https://github.com/maxiikk/tabazing/compare/7496a41...0777ac7
[6.49.0]: https://github.com/maxiikk/tabazing/compare/e4061a1...7496a41
[6.48.0]: https://github.com/maxiikk/tabazing/compare/9475c2a...e4061a1
[6.47.1]: https://github.com/maxiikk/tabazing/compare/24f7073...9475c2a
[6.47.0]: https://github.com/maxiikk/tabazing/compare/a50ef3a...24f7073
[6.46.0]: https://github.com/maxiikk/tabazing/compare/817ff40...a50ef3a
[6.45.0]: https://github.com/maxiikk/tabazing/compare/b31d52c...817ff40
[6.44.1]: https://github.com/maxiikk/tabazing/compare/7270ec8...b31d52c
[6.44.0]: https://github.com/maxiikk/tabazing/compare/89bac0a...7270ec8
[6.43.0]: https://github.com/maxiikk/tabazing/compare/2e79d08...89bac0a
[6.42.0]: https://github.com/maxiikk/tabazing/compare/fbbe420...2e79d08
[6.41.0]: https://github.com/maxiikk/tabazing/compare/8e9dd76...fbbe420
[6.40.0]: https://github.com/maxiikk/tabazing/compare/a8c6473...8e9dd76
[6.39.0]: https://github.com/maxiikk/tabazing/compare/9b246d0...a8c6473
[6.38.0]: https://github.com/maxiikk/tabazing/compare/30ae87c...9b246d0
[6.37.0]: https://github.com/maxiikk/tabazing/compare/f73a8e6...30ae87c
[6.36.0]: https://github.com/maxiikk/tabazing/compare/637f6a9...f73a8e6
[6.35.0]: https://github.com/maxiikk/tabazing/compare/6e32e90...637f6a9
[6.34.0]: https://github.com/maxiikk/tabazing/compare/083ad36...6e32e90
[6.33.1]: https://github.com/maxiikk/tabazing/compare/82ca4a5...083ad36
[6.33.0]: https://github.com/maxiikk/tabazing/compare/9633bd1...82ca4a5
[6.32.0]: https://github.com/maxiikk/tabazing/compare/8462587...9633bd1
[6.31.0]: https://github.com/maxiikk/tabazing/compare/5447799...8462587
[6.30.0]: https://github.com/maxiikk/tabazing/compare/8d3baed...5447799
[6.29.2]: https://github.com/maxiikk/tabazing/compare/1d10f9a...8d3baed
[6.29.1]: https://github.com/maxiikk/tabazing/compare/88bd8c2...1d10f9a
[6.29.0]: https://github.com/maxiikk/tabazing/compare/593fb8d...88bd8c2
[6.28.0]: https://github.com/maxiikk/tabazing/compare/8c92492...593fb8d
[6.27.1]: https://github.com/maxiikk/tabazing/compare/5de2341...8c92492
[6.27.0]: https://github.com/maxiikk/tabazing/compare/929944c...5de2341
[6.26.0]: https://github.com/maxiikk/tabazing/compare/f5cd03b...929944c
[6.25.0]: https://github.com/maxiikk/tabazing/compare/88bba05...f5cd03b
[6.24.1]: https://github.com/maxiikk/tabazing/compare/3ecda64...88bba05
[6.24.0]: https://github.com/maxiikk/tabazing/compare/167c68b...3ecda64
[6.23.0]: https://github.com/maxiikk/tabazing/compare/fea6f44...167c68b
[6.22.0]: https://github.com/maxiikk/tabazing/compare/e8f2dfc...fea6f44
[6.21.0]: https://github.com/maxiikk/tabazing/compare/e331702...e8f2dfc
[6.20.4]: https://github.com/maxiikk/tabazing/compare/e958c06...e331702
[6.20.3]: https://github.com/maxiikk/tabazing/compare/425fb43...e958c06
[6.20.2]: https://github.com/maxiikk/tabazing/compare/28df31c...425fb43
[6.20.1]: https://github.com/maxiikk/tabazing/compare/58444ce...28df31c
[6.20.0]: https://github.com/maxiikk/tabazing/compare/5874644...58444ce
[6.19.0]: https://github.com/maxiikk/tabazing/compare/50a3861...5874644
[6.18.2]: https://github.com/maxiikk/tabazing/compare/f099e17...50a3861
[6.18.1]: https://github.com/maxiikk/tabazing/compare/ceb1587...f099e17
[6.18.0]: https://github.com/maxiikk/tabazing/compare/5372ff1...ceb1587
[6.17.9]: https://github.com/maxiikk/tabazing/compare/7568459...5372ff1
[6.17.8]: https://github.com/maxiikk/tabazing/compare/ad49393...7568459
[6.17.7]: https://github.com/maxiikk/tabazing/compare/49bc61b...ad49393
[6.17.6]: https://github.com/maxiikk/tabazing/compare/49d059d...49bc61b
[6.17.5]: https://github.com/maxiikk/tabazing/compare/48c4298...49d059d
[6.17.4]: https://github.com/maxiikk/tabazing/compare/a984f93...48c4298
[6.17.3]: https://github.com/maxiikk/tabazing/compare/2879214...a984f93
[6.17.2]: https://github.com/maxiikk/tabazing/compare/0876167...2879214
[6.17.1]: https://github.com/maxiikk/tabazing/compare/64d77a9...0876167
[6.17.0]: https://github.com/maxiikk/tabazing/compare/7380a96...64d77a9
[6.16.6]: https://github.com/maxiikk/tabazing/compare/e5622db...7380a96
[6.16.5]: https://github.com/maxiikk/tabazing/compare/e090620...e5622db
[6.16.4]: https://github.com/maxiikk/tabazing/compare/4ee72f1...e090620
[6.16.3]: https://github.com/maxiikk/tabazing/compare/f7f0038...4ee72f1
[6.16.2]: https://github.com/maxiikk/tabazing/compare/1bf7dbf...f7f0038
[6.16.1]: https://github.com/maxiikk/tabazing/compare/1009dfe...1bf7dbf
[6.16.0]: https://github.com/maxiikk/tabazing/compare/bdd206e...1009dfe
[6.15.0]: https://github.com/maxiikk/tabazing/compare/1f3e285...bdd206e
[6.14.0]: https://github.com/maxiikk/tabazing/compare/19f50c5...1f3e285
[6.13.1]: https://github.com/maxiikk/tabazing/compare/e092117...19f50c5
[6.13.0]: https://github.com/maxiikk/tabazing/compare/ff28464...e092117
[6.12.3]: https://github.com/maxiikk/tabazing/compare/2315e98...ff28464
[6.12.2]: https://github.com/maxiikk/tabazing/compare/e93bf5c...2315e98
[6.12.1]: https://github.com/maxiikk/tabazing/compare/7b1c4c2...e93bf5c
[6.12.0]: https://github.com/maxiikk/tabazing/compare/be73ae8...7b1c4c2
[6.11.0]: https://github.com/maxiikk/tabazing/compare/e8b898b...be73ae8
[6.10.1]: https://github.com/maxiikk/tabazing/compare/14a2776...e8b898b
[6.10.0]: https://github.com/maxiikk/tabazing/compare/4e66da4...14a2776
[6.9.1]: https://github.com/maxiikk/tabazing/compare/b54e1f5...4e66da4
[6.9.0]: https://github.com/maxiikk/tabazing/compare/fcbc898...b54e1f5
[6.8.0]: https://github.com/maxiikk/tabazing/compare/55dba83...fcbc898
[6.7.0]: https://github.com/maxiikk/tabazing/compare/7e24214...55dba83
[6.6.3]: https://github.com/maxiikk/tabazing/compare/b995760...7e24214
[6.6.2]: https://github.com/maxiikk/tabazing/compare/4185787...b995760
[6.6.1]: https://github.com/maxiikk/tabazing/compare/d99194d...4185787
[6.6.0]: https://github.com/maxiikk/tabazing/compare/61fca4a...d99194d
[6.5.2]: https://github.com/maxiikk/tabazing/compare/d2ef9c3...61fca4a
[6.5.1]: https://github.com/maxiikk/tabazing/compare/2c4f60a...d2ef9c3
[6.5.0]: https://github.com/maxiikk/tabazing/compare/ed09220...2c4f60a
[6.4.1]: https://github.com/maxiikk/tabazing/compare/fbb6a27...ed09220
[6.4.0]: https://github.com/maxiikk/tabazing/compare/0c7ba85...fbb6a27
[6.3.1]: https://github.com/maxiikk/tabazing/compare/ad37a0b...0c7ba85
[6.3.0]: https://github.com/maxiikk/tabazing/compare/7e4fde2...ad37a0b
[6.2.1]: https://github.com/maxiikk/tabazing/compare/8a7846c...7e4fde2
[6.2.0]: https://github.com/maxiikk/tabazing/compare/f8a4757...8a7846c
[6.1.0]: https://github.com/maxiikk/tabazing/compare/ecbee9a...f8a4757
[6.0.1]: https://github.com/maxiikk/tabazing/compare/cce6e44...ecbee9a
[6.0.0]: https://github.com/maxiikk/tabazing/compare/5045321...cce6e44
[5.2.0]: https://github.com/maxiikk/tabazing/compare/9c671ea...5045321
[5.1.4]: https://github.com/maxiikk/tabazing/compare/ad37917...9c671ea
[5.1.3]: https://github.com/maxiikk/tabazing/compare/d593384...ad37917
[5.1.2]: https://github.com/maxiikk/tabazing/compare/6279c3f...d593384
[5.1.1]: https://github.com/maxiikk/tabazing/compare/bea73aa...6279c3f
[5.1.0]: https://github.com/maxiikk/tabazing/compare/b7f4bda...bea73aa
[5.0.0]: https://github.com/maxiikk/tabazing/compare/dcf07fc...b7f4bda
[4.1.2]: https://github.com/maxiikk/tabazing/compare/341c5d8...dcf07fc
[4.1.1]: https://github.com/maxiikk/tabazing/compare/e6117fd...341c5d8
[4.1.0]: https://github.com/maxiikk/tabazing/compare/9e8692c...e6117fd
[4.0.0]: https://github.com/maxiikk/tabazing/compare/81d1eae...9e8692c
[3.1.2]: https://github.com/maxiikk/tabazing/compare/6223238...81d1eae
[3.1.1]: https://github.com/maxiikk/tabazing/compare/b6177be...6223238
[3.1.0]: https://github.com/maxiikk/tabazing/compare/9e19aa0...b6177be
[3.0.3]: https://github.com/maxiikk/tabazing/compare/868f87a...9e19aa0
[3.0.2]: https://github.com/maxiikk/tabazing/compare/6d950ea...868f87a
[3.0.1]: https://github.com/maxiikk/tabazing/compare/ef9a3f9...6d950ea
[3.0.0]: https://github.com/maxiikk/tabazing/compare/84ab029...ef9a3f9
[2.0.0]: https://github.com/maxiikk/tabazing/compare/5516898...84ab029
[1.15.2]: https://github.com/maxiikk/tabazing/compare/590bb83...5516898
[1.15.1]: https://github.com/maxiikk/tabazing/compare/f68d9b4...590bb83
[1.15.0]: https://github.com/maxiikk/tabazing/compare/4459890...f68d9b4
[1.14.4]: https://github.com/maxiikk/tabazing/compare/818eeb5...4459890
[1.14.3]: https://github.com/maxiikk/tabazing/compare/80b79c6...818eeb5
[1.14.2]: https://github.com/maxiikk/tabazing/compare/8396d86...80b79c6
[1.14.1]: https://github.com/maxiikk/tabazing/compare/e1690b3...8396d86
[1.14.0]: https://github.com/maxiikk/tabazing/compare/5ed4e6d...e1690b3
[1.13.0]: https://github.com/maxiikk/tabazing/compare/9dd9bb5...5ed4e6d
[1.12.1]: https://github.com/maxiikk/tabazing/commit/4052951
