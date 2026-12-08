// utils/context-menus.js: what the browser's own right-click menus hold, what changes in them as you go, and making them
// (all again only when what they list changed).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MENU_PAGES, MENU_SNOOZES, MENU_PAGE_TOOLS, menuItems, menuStates, pageMember, menuChoice, menuSnoozeAt, applyMenus, forgetMenuStates, forgetMenus } from '../../utils/context-menus.js';
// The page tools' submenu: the switcher's tools, a line, then the ones for making pages.
const PAGE_TOOL_ITEMS = [...MENU_PAGE_TOOLS.slice(0, MENU_PAGE_TOOLS.indexOf('responsive')).map((tool) => 'page-tools:' + tool), 'page-tools:separator', 'page-tools:responsive', 'page-tools:live-reload', 'page-tools:environments', 'page-tools:layout', 'page-tools:site-data', 'page-tools:page-errors', 'page-tools:broken-links', 'page-tools:url-parameters', 'page-tools:accessibility', 'page-tools:form-filler', 'page-tools:site-code', 'page-tools:request-rules'];
import { cleanWorkspace } from '../../utils/workspaces.js';
import { KEY } from '../../utils/constants.js';

const TEXTS = {
  add: 'Add to workspace', addNew: 'New workspace with this page', switchTo: 'Switch to workspace', allTabs: 'All tabs', star: 'Star this page', snooze: 'Snooze',
  snoozes: { hour: 'In 1 hour', evening: 'This evening', tomorrow: 'Tomorrow morning', 'tomorrow-evening': 'Tomorrow evening', week: 'Next week' },
  archive: 'Archive this tab', copy: 'Copy title and link (Markdown)', site: 'Show this site’s tabs', addLink: 'Add link to workspace', openLink: 'Open link in workspace',
  workspaces: 'Workspaces', saveWindow: 'Save this window as a workspace', duplicates: 'Close duplicate tabs', settings: 'Settings', whatsNew: 'What’s new',
  media: 'Media downloader', mediaItems: { show: 'Show this page’s media…', video: 'Download the best video', audio: 'Download the best audio', image: 'Download all pictures (ZIP)' },
  mediaVideo: 'Download this video', mediaAudio: 'Download this audio', linkMedia: 'Find media at this link', network: 'Inspect network', preview: 'Preview link',
  highlight: 'Highlight', highlightNote: 'Highlight with note', highlightsPanel: 'Page highlights',
  pageTools: 'Page tools', pageToolItems: { qr: 'QR code', scan: 'Scan QR codes', color: 'Pick a colour', inspect: 'Inspect fonts & styles', measure: 'Measure', screenshot: 'Screenshot', hide: 'Hide elements', edit: 'Edit page text', outline: 'Page outline', 'sticky-notes': 'Sticky note', 'sticky-notes-hide': 'Hide or show sticky notes', draw: 'Draw', responsive: 'Responsive views', 'live-reload': 'Live reload', environments: 'Switch environment', layout: 'Layout debugger', 'site-data': 'Site data', 'page-errors': 'Page errors', 'broken-links': 'Broken links', 'url-parameters': 'URL parameters', accessibility: 'Accessibility check', 'form-filler': 'Form filler', 'site-code': 'Site CSS & JS', 'request-rules': 'Request rules' },
  editImage: 'Edit image', qrImage: 'Scan QR code', qrLink: 'QR code for this link', qrText: 'QR code for this text',
  usage: 'Time on sites', usageItems: { show: 'Show time on sites', focusStart: 'Start focus', focusEnd: 'End focus' }, more: 'More',
  watchPage: 'Watch this page for changes…', watchPart: 'Watch a part of this page…', watched: 'Watched pages',
  downloads: 'Downloads', downloadManager: 'Download manager',
  insertSnippet: 'Insert snippet', moreSnippets: 'More snippets…', saveSnippet: 'Save selection as a snippet', snippets: 'Snippets',
};
const workspace = (id, name, more = {}) => cleanWorkspace({ id, name, tabs: [], ...more });
const SHOP = workspace('shop', 'Shop', { icon: '🛒', key: 1, tabs: [{ id: 'cart', url: 'https://shop.example/cart', title: 'Cart' }] });
const DOCS = workspace('docs', 'R&D docs', { tabs: [{ id: 'spec', url: 'https://docs.example/spec' }] });
const ids = (items) => items.map((item) => item.id);
const byId = (items) => new Map(items.map((item) => [item.id, item]));
const at = (hour, minute = 0) => new Date(2026, 9, 14, hour, minute); // a Wednesday

describe('menuItems', () => {
  it('with no workspace: on a page, only a new one to add it to, then the page’s own items; nothing on a link; the toolbar button’s six', () => {
    const items = menuItems({ list: [] }, TEXTS);
    expect(ids(items)).toEqual([
      'add', 'add-new', 'page-separator', 'star', 'snooze', ...MENU_SNOOZES.map((when) => 'snooze:' + when), 'archive', 'watch-page', 'watch-part', 'copy-separator', 'copy', 'site', 'network',
      'media-separator', 'media', 'media:show', 'media:separator', 'media:video', 'media:audio', 'media:image', 'media-video', 'media-audio', 'link-preview', 'link-media',
      'page-tools-separator', 'page-tools', ...PAGE_TOOL_ITEMS, 'edit-image', 'qr-image', 'qr-link', 'qr-text',
      'highlight', 'highlight-note', 'highlights-separator', 'highlights-panel', 'snippet-save',
      'save-window', 'duplicates', 'downloads', 'downloader', 'download-manager', 'usage', 'usage:show', 'usage:focus-start', 'usage:focus-end', 'watched', 'more', 'toolbar-network', 'snippets', 'settings', 'whats-new',
    ]);
    expect(items.map((item) => item.title).filter(Boolean)).toEqual([
      'Add to workspace', 'New workspace with this page', 'Star this page', 'Snooze', 'In 1 hour', 'This evening', 'Tomorrow morning', 'Tomorrow evening', 'Next week',
      'Archive this tab', 'Watch this page for changes…', 'Watch a part of this page…', 'Copy title and link (Markdown)', 'Show this site’s tabs', 'Inspect network',
      'Media downloader', 'Show this page’s media…', 'Download the best video', 'Download the best audio', 'Download all pictures (ZIP)', 'Download this video', 'Download this audio', 'Preview link', 'Find media at this link',
      'Page tools', 'QR code', 'Scan QR codes', 'Pick a colour', 'Inspect fonts && styles', 'Measure', 'Screenshot', 'Hide elements', 'Edit page text', 'Page outline', 'Sticky note', 'Hide or show sticky notes', 'Draw', 'Responsive views', 'Live reload', 'Switch environment', 'Layout debugger', 'Site data', 'Page errors', 'Broken links', 'URL parameters', 'Accessibility check', 'Form filler', 'Site CSS && JS', 'Request rules', 'Edit image', 'Scan QR code', 'QR code for this link', 'QR code for this text',
      'Highlight', 'Highlight with note', 'Page highlights', 'Save selection as a snippet',
      'Save this window as a workspace', 'Close duplicate tabs', 'Downloads', 'Media downloader', 'Download manager', 'Time on sites', 'Show time on sites', 'Start focus', 'End focus', 'Watched pages', 'More', 'Inspect network', 'Snippets', 'Settings', 'What’s new',
    ]);
  });

  it('on a video, picture in picture before its download, only where the browser has it', () => {
    expect(ids(menuItems({ list: [] }, TEXTS))).not.toContain('picture-in-picture');
    const items = menuItems({ list: [] }, { ...TEXTS, pictureInPicture: 'Picture in picture' }, { pictureInPicture: true });
    expect(ids(items).slice(ids(items).indexOf('picture-in-picture'), ids(items).indexOf('picture-in-picture') + 2)).toEqual(['picture-in-picture', 'media-video']);
    expect(byId(items).get('picture-in-picture')).toMatchObject({ title: 'Picture in picture', contexts: ['video'], documentUrlPatterns: MENU_PAGES });
    expect(ids(menuItems({ list: [] }, TEXTS, { pages: false, pictureInPicture: true }))).not.toContain('picture-in-picture');
  });

  it('with workspaces: a checkmark item each to add the page to, a radio group to switch (All tabs first), the same for links and the toolbar button', () => {
    const items = menuItems({ list: [SHOP, DOCS] }, TEXTS);
    expect(ids(items)).toEqual([
      'add', 'add:shop', 'add:docs', 'add-separator', 'add-new', 'switch', 'switch:all', 'switch:shop', 'switch:docs',
      'page-separator', 'star', 'snooze', ...MENU_SNOOZES.map((when) => 'snooze:' + when), 'archive', 'watch-page', 'watch-part', 'copy-separator', 'copy', 'site', 'network',
      'media-separator', 'media', 'media:show', 'media:separator', 'media:video', 'media:audio', 'media:image', 'media-video', 'media-audio', 'link-preview', 'link-media',
      'page-tools-separator', 'page-tools', ...PAGE_TOOL_ITEMS, 'edit-image', 'qr-image', 'qr-link', 'qr-text',
      'link-add', 'link-add:shop', 'link-add:docs', 'link-open', 'link-open:shop', 'link-open:docs',
      'highlight', 'highlight-note', 'highlights-separator', 'highlights-panel', 'snippet-save',
      'workspaces', 'workspaces:all', 'workspaces:shop', 'workspaces:docs', 'save-window', 'duplicates', 'downloads', 'downloader', 'download-manager', 'usage', 'usage:show', 'usage:focus-start', 'usage:focus-end', 'more', 'watched', 'toolbar-network', 'snippets', 'settings', 'whats-new',
    ]);
    const item = byId(items);
    expect(item.get('add:shop')).toMatchObject({ parentId: 'add', type: 'checkbox', title: '🛒 Shop' });
    expect(item.get('add:docs').title).toBe('R&&D docs'); // ("&" alone would underline the next letter)
    expect(item.get('add-separator')).toMatchObject({ parentId: 'add', type: 'separator' });
    expect(item.get('add-separator').title).toBeUndefined();
    for (const id of ['switch:all', 'switch:shop', 'workspaces:all', 'workspaces:docs']) expect(item.get(id).type, id).toBe('radio');
    expect(item.get('switch:all').title).toBe('All tabs');
    expect(item.get('link-open:docs')).toMatchObject({ parentId: 'link-open', type: 'normal', title: 'R&&D docs' });
    expect(item.get('star').type).toBe('checkbox');
    // more for the toolbar button than the browser shows: the last ones go under "More"
    expect(item.get('more')).toMatchObject({ title: 'More', contexts: ['action'] });
    for (const id of ['watched', 'toolbar-network', 'snippets', 'settings', 'whats-new']) expect(item.get(id).parentId, id).toBe('more');
    expect(item.get('usage').parentId).toBeUndefined();
  });

  it('where each shows: the page’s items on web pages and files (and their frames), the link’s on links to them, the rest on the toolbar button', () => {
    const items = menuItems({ list: [SHOP] }, TEXTS);
    const item = byId(items);
    for (const id of ['add', 'add:shop', 'add-new', 'switch:shop', 'star', 'snooze:week', 'archive', 'watch-page', 'watch-part', 'copy', 'site', 'network']) {
      expect(item.get(id).contexts, id).toEqual(['page', 'frame']);
      expect(item.get(id).documentUrlPatterns, id).toEqual(MENU_PAGES);
    }
    expect(item.get('link-add:shop')).toMatchObject({ contexts: ['link'], documentUrlPatterns: MENU_PAGES, targetUrlPatterns: MENU_PAGES });
    expect(item.get('link-media')).toMatchObject({ contexts: ['link'], documentUrlPatterns: MENU_PAGES, targetUrlPatterns: MENU_PAGES });
    expect(item.get('link-preview')).toMatchObject({ contexts: ['link'], documentUrlPatterns: MENU_PAGES, targetUrlPatterns: ['http://*/*', 'https://*/*'] }); // (not file: links)
    expect(item.get('media-video')).toMatchObject({ contexts: ['video'], documentUrlPatterns: MENU_PAGES });
    expect(item.get('media-audio')).toMatchObject({ contexts: ['audio'], documentUrlPatterns: MENU_PAGES });
    for (const id of ['media', 'media:show', 'media:image']) expect(item.get(id).contexts, id).toEqual(['page', 'frame']);
    expect(item.get('media:video').parentId).toBe('media');
    for (const id of ['page-tools', 'page-tools:qr', 'page-tools:measure']) expect(item.get(id).contexts, id).toEqual(['page', 'frame']);
    expect(item.get('page-tools:scan').parentId).toBe('page-tools');
    expect(item.get('edit-image')).toMatchObject({ contexts: ['image'], documentUrlPatterns: MENU_PAGES });
    expect(item.get('qr-image')).toMatchObject({ contexts: ['image'], documentUrlPatterns: MENU_PAGES });
    expect(item.get('qr-link')).toMatchObject({ contexts: ['link'], documentUrlPatterns: MENU_PAGES, targetUrlPatterns: MENU_PAGES });
    expect(item.get('qr-text')).toMatchObject({ contexts: ['selection'], documentUrlPatterns: MENU_PAGES });
    for (const id of ['workspaces', 'workspaces:shop', 'save-window', 'duplicates', 'downloads', 'downloader', 'download-manager', 'watched', 'settings', 'whats-new']) expect(item.get(id).contexts, id).toEqual(['action']);
    expect(MENU_PAGES).toEqual(['http://*/*', 'https://*/*', 'file:///*']);
  });

  it('the toolbar button has at most the browser’s limit of items at its top', () => {
    const list = Array.from({ length: 40 }, (_, i) => workspace('w' + i, 'Workspace ' + i));
    const top = menuItems({ list }, TEXTS).filter((item) => item.contexts.includes('action') && !item.parentId);
    expect(top.length).toBeLessThanOrEqual(chrome.contextMenus.ACTION_MENU_TOP_LEVEL_LIMIT);
  });

  it('past the limit, the toolbar button’s last items go under More, the last at its top', () => {
    const item = byId(menuItems({ list: [SHOP] }, TEXTS, { pages: false }));
    expect(ids(menuItems({ list: [SHOP] }, TEXTS, { pages: false }).filter((x) => !x.parentId))).toEqual(['workspaces', 'save-window', 'duplicates', 'downloads', 'usage', 'more']);
    expect(item.get('more')).toEqual({ id: 'more', title: 'More', contexts: ['action'] });
    for (const id of ['watched', 'toolbar-network', 'snippets', 'settings', 'whats-new']) expect(item.get(id).parentId, id).toBe('more');
    expect(item.get('usage:focus-end').parentId).toBe('usage');
    const plain = byId(menuItems({ list: [] }, TEXTS));
    expect(plain.get('watched').parentId).toBeUndefined();
    for (const id of ['toolbar-network', 'snippets', 'settings', 'whats-new']) expect(plain.get(id).parentId, id).toBe('more');
  });

  it('every id once, each parent before its items', () => {
    const items = menuItems({ list: [SHOP, DOCS] }, TEXTS, { tabStrip: true });
    expect(new Set(ids(items)).size).toBe(items.length);
    items.forEach((item, i) => { if (item.parentId) expect(ids(items.slice(0, i)), item.id).toContain(item.parentId); });
  });

  it('Settings -> Behaviour turned them off (pages: false): none on pages, links or tabs; the toolbar button keeps its own', () => {
    expect(ids(menuItems({ list: [SHOP] }, TEXTS, { tabStrip: true, pages: false }))).toEqual(['workspaces', 'workspaces:all', 'workspaces:shop', 'save-window', 'duplicates', 'downloads', 'downloader', 'download-manager', 'usage', 'usage:show', 'usage:focus-start', 'usage:focus-end', 'more', 'watched', 'toolbar-network', 'snippets', 'settings', 'whats-new']);
    expect(ids(menuItems({ list: [] }, TEXTS, { pages: false }))).toEqual(['save-window', 'duplicates', 'downloads', 'downloader', 'download-manager', 'usage', 'usage:show', 'usage:focus-start', 'usage:focus-end', 'watched', 'more', 'toolbar-network', 'snippets', 'settings', 'whats-new']);
  });

  it('in a field: the snippets given, then the picker of them all (none without snippets); on a selection: save it as one', () => {
    const items = menuItems({ list: [] }, TEXTS, { snippets: [{ id: 'a1', name: 'Address & phone', abbreviation: ';addr' }, { id: 'b2', name: 'Thanks', abbreviation: '' }] });
    const item = byId(items);
    expect(ids(items).filter((id) => id.startsWith('snippet'))).toEqual(['snippet', 'snippet:a1', 'snippet:b2', 'snippet-separator', 'snippet:more', 'snippet-save', 'snippets']);
    expect(item.get('snippet')).toMatchObject({ title: 'Insert snippet', contexts: ['editable'], documentUrlPatterns: MENU_PAGES });
    expect(item.get('snippet:a1')).toMatchObject({ title: 'Address && phone   ;addr', parentId: 'snippet', contexts: ['editable'] });
    expect(item.get('snippet:b2').title).toBe('Thanks');
    expect(item.get('snippet:more')).toMatchObject({ title: 'More snippets…', parentId: 'snippet' });
    expect(item.get('snippet-save')).toMatchObject({ title: 'Save selection as a snippet', contexts: ['selection'], documentUrlPatterns: MENU_PAGES });
    expect(item.get('snippets').contexts).toEqual(['action']);
    expect(ids(menuItems({ list: [] }, TEXTS, { pages: false, snippets: [{ id: 'a1', name: 'A', abbreviation: '' }] }))).not.toContain('snippet');
  });

  it('a tab strip with a menu (Firefox): the page’s items show on its tabs too, but copying (only the page can)', () => {
    const item = byId(menuItems({ list: [SHOP] }, TEXTS, { tabStrip: true }));
    for (const id of ['add', 'add:shop', 'switch:all', 'star', 'snooze:hour', 'archive', 'watch-page', 'site', 'network']) expect(item.get(id).contexts, id).toEqual(['page', 'frame', 'tab']);
    for (const id of ['copy', 'watch-part']) expect(item.get(id).contexts, id).toEqual(['page', 'frame']);
    expect(item.get('link-add').contexts).toEqual(['link']);
  });
});

describe('pageMember', () => {
  it('the member the tab is bound to, else the one at its address (no #…, no trailing slash); a joined tab is none', () => {
    expect(pageMember(SHOP, { id: 1, url: 'https://shop.example/cart/#top' })).toMatchObject({ id: 'cart' });
    expect(pageMember(SHOP, { id: 1, url: 'https://elsewhere.example/' }, { 1: { shop: 'cart' } })).toMatchObject({ id: 'cart' });
    expect(pageMember(SHOP, { id: 1, url: 'https://elsewhere.example/' }, { 1: { shop: '' } })).toBe(null);
    expect(pageMember(SHOP, { id: 1, url: 'https://shop.example/cart' }, { 1: { shop: 'gone' } })).toMatchObject({ id: 'cart' }); // (bound to one taken out: its address)
    expect(pageMember(SHOP, { id: 1, pendingUrl: 'https://shop.example/cart' })).toMatchObject({ id: 'cart' });
    expect(pageMember(DOCS, { id: 1, url: 'https://shop.example/cart' })).toBe(null);
  });
});

describe('menuStates', () => {
  const state = { list: [SHOP, DOCS], current: 'docs' };
  it('the workspace in use checked in both switch groups; All tabs when none is', () => {
    const states = menuStates(state, null, { now: at(10) });
    expect(states).toMatchObject({ 'switch:all': { checked: false }, 'switch:shop': { checked: false }, 'switch:docs': { checked: true }, 'workspaces:docs': { checked: true }, 'workspaces:all': { checked: false } });
    expect(menuStates({ ...state, current: null }, null, { now: at(10) })).toMatchObject({ 'switch:all': { checked: true }, 'workspaces:all': { checked: true }, 'switch:docs': { checked: false } });
  });
  it('for the page shown: its star, and a checkmark by each workspace it is one of the tabs of', () => {
    const tab = { id: 7, url: 'https://shop.example/cart' };
    expect(menuStates(state, tab, { starred: true, now: at(10) })).toMatchObject({ star: { checked: true }, 'add:shop': { checked: true }, 'add:docs': { checked: false } });
    expect(menuStates(state, tab, { bindings: { 7: { docs: 'spec' } }, now: at(10) })).toMatchObject({ star: { checked: false }, 'add:shop': { checked: true }, 'add:docs': { checked: true } });
  });
  it('no page known (another kind of window in front): its states are left as they are', () => {
    const states = menuStates(state, null, { now: at(10) });
    expect(states.star).toBeUndefined();
    expect(states['add:shop']).toBeUndefined();
  });
  it('no workspace: no switch states', () => {
    expect(Object.keys(menuStates({ list: [], current: null }, { id: 1, url: 'https://a.example/' }, { now: at(10) })).sort()).toEqual(['snooze:evening', 'snooze:tomorrow-evening', 'star', 'usage:focus-end', 'usage:focus-start']);
  });
  it('Start focus, or End focus while a focus session runs', () => {
    expect(menuStates(state, null, { now: at(10) })).toMatchObject({ 'usage:focus-start': { visible: true }, 'usage:focus-end': { visible: false } });
    expect(menuStates(state, null, { now: at(10), focusing: true })).toMatchObject({ 'usage:focus-start': { visible: false }, 'usage:focus-end': { visible: true } });
  });
  it('this evening until 17:00, tomorrow evening from then (as the switcher offers them)', () => {
    expect(menuStates(state, null, { now: at(16, 59) })).toMatchObject({ 'snooze:evening': { visible: true }, 'snooze:tomorrow-evening': { visible: false } });
    expect(menuStates(state, null, { now: at(17) })).toMatchObject({ 'snooze:evening': { visible: false }, 'snooze:tomorrow-evening': { visible: true } });
  });
});

describe('menuChoice and menuSnoozeAt', () => {
  it('an item’s id: what it is, and the workspace or time it names', () => {
    expect(menuChoice('switch:abc')).toEqual({ item: 'switch', detail: 'abc' });
    expect(menuChoice('snooze:tomorrow-evening')).toEqual({ item: 'snooze', detail: 'tomorrow-evening' });
    expect(menuChoice('star')).toEqual({ item: 'star', detail: '' });
    expect(menuChoice('add-new')).toEqual({ item: 'add-new', detail: '' });
    expect(menuChoice(12)).toEqual({ item: '12', detail: '' });
  });
  it('each snooze item’s time; this evening once it is too late for it (a menu made earlier) is tomorrow evening; an unknown one none', () => {
    const morning = at(10);
    expect(MENU_SNOOZES.map((when) => menuSnoozeAt(when, morning))).toEqual([morning.getTime() + 3600e3, at(18).getTime(), new Date(2026, 9, 15, 9).getTime(), new Date(2026, 9, 15, 18).getTime(), new Date(2026, 9, 19, 9).getTime()]);
    expect(menuSnoozeAt('evening', at(17, 30))).toBe(new Date(2026, 9, 15, 18).getTime());
    expect(menuSnoozeAt('fortnight', morning)).toBe(null);
    expect(menuSnoozeAt('', morning)).toBe(null);
  });
});

describe('applyMenus', () => {
  const api = () => chrome.contextMenus;
  const made = () => [...chrome._data.menus.values()];
  beforeEach(() => forgetMenus());

  it('the first time: every item made afresh, each with its state', async () => {
    chrome._data.menus.set('old', { id: 'old' }); // (left from before: kept by the browser)
    const items = menuItems({ list: [SHOP] }, TEXTS);
    expect(await applyMenus(api(), items, { 'add:shop': { checked: true }, star: { checked: false } })).toBe(true);
    expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(1);
    expect(made().map((item) => item.id)).toEqual(ids(items));
    expect(chrome._data.menus.get('add:shop').checked).toBe(true);
    expect(chrome._data.menus.get('star').checked).toBe(false);
    expect(chrome._data.menus.has('old')).toBe(false);
  });

  it('the same items again: only the states that changed are given, nothing made again', async () => {
    const items = menuItems({ list: [SHOP, DOCS] }, TEXTS);
    await applyMenus(api(), items, { 'add:shop': { checked: true }, 'add:docs': { checked: false }, star: { checked: false } });
    vi.clearAllMocks();
    expect(await applyMenus(api(), menuItems({ list: [SHOP, DOCS] }, TEXTS), { 'add:shop': { checked: true }, 'add:docs': { checked: true }, star: { checked: false } })).toBe(true);
    expect(chrome.contextMenus.removeAll).not.toHaveBeenCalled();
    expect(chrome.contextMenus.create).not.toHaveBeenCalled();
    expect(chrome.contextMenus.update.mock.calls).toEqual([['add:docs', { checked: true }]]);
    vi.clearAllMocks();
    expect(await applyMenus(api(), items, { 'add:shop': { checked: true }, 'add:docs': { checked: true }, star: { checked: false } })).toBe(false);
    expect(chrome.contextMenus.update).not.toHaveBeenCalled();
  });

  it('a state for an item it hasn’t (a workspace gone meanwhile) is left out', async () => {
    await applyMenus(api(), menuItems({ list: [SHOP] }, TEXTS), {});
    vi.clearAllMocks();
    expect(await applyMenus(api(), menuItems({ list: [SHOP] }, TEXTS), { 'add:gone': { checked: true } })).toBe(false);
    expect(chrome.contextMenus.update).not.toHaveBeenCalled();
  });

  it('other items (a workspace renamed, added; another language): all made again', async () => {
    await applyMenus(api(), menuItems({ list: [SHOP] }, TEXTS), {});
    vi.clearAllMocks();
    await applyMenus(api(), menuItems({ list: [{ ...SHOP, name: 'Shopping' }] }, TEXTS), {});
    expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(1);
    expect(chrome._data.menus.get('add:shop').title).toBe('🛒 Shopping');
    await applyMenus(api(), menuItems({ list: [{ ...SHOP, name: 'Shopping' }] }, { ...TEXTS, star: 'Mit Stern markieren' }), {});
    expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(2);
    expect(chrome._data.menus.get('star').title).toBe('Mit Stern markieren');
  });

  it('after a click (the browser moved a checkmark itself) every state is given again; forgetMenus makes them all again', async () => {
    const items = menuItems({ list: [SHOP] }, TEXTS);
    const states = { 'add:shop': { checked: false }, star: { checked: true }, 'switch:all': { checked: true } };
    await applyMenus(api(), items, states);
    await forgetMenuStates();
    vi.clearAllMocks();
    await applyMenus(api(), items, states);
    expect(chrome.contextMenus.update.mock.calls.map(([id]) => id).sort()).toEqual(['add:shop', 'star', 'switch:all']);
    forgetMenus();
    vi.clearAllMocks();
    await applyMenus(api(), items, states);
    expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(1);
  });

  it('one item the browser refuses doesn’t keep the others out; a failed update is no error', async () => {
    chrome.contextMenus.create.mockImplementation((properties, callback) => {
      if (properties.id === 'star') throw new Error('Invalid value for argument 1');
      chrome._data.menus.set(properties.id, properties);
      callback();
    });
    const items = menuItems({ list: [SHOP] }, TEXTS);
    await applyMenus(api(), items, {});
    expect(chrome._data.menus.size).toBe(items.length - 1);
    expect(chrome._data.menus.has('star')).toBe(false);
    chrome._data.menus.clear(); // (dropped behind its back)
    await expect(applyMenus(api(), items, { star: { checked: true } })).resolves.toBe(true);
  });

  it('each is made with a callback: an error the browser answers (an id made twice) is read there, not reported as unchecked', async () => {
    await applyMenus(api(), menuItems({ list: [SHOP] }, TEXTS), {});
    expect(chrome.contextMenus.create.mock.calls.every(([, callback]) => typeof callback === 'function')).toBe(true);
  });
});

describe('what is made, kept for the worker’s next start (storage.session)', () => {
  const api = () => chrome.contextMenus;
  const kept = () => chrome.storage.session._data.get(KEY.MENUS);
  // The module as a worker started again has it (what it knew in memory is gone).
  const restarted = async () => { vi.resetModules(); return import('../../utils/context-menus.js'); };
  const items = menuItems({ list: [SHOP, DOCS] }, TEXTS);

  it('the items made (as a short fingerprint) and each state as given: a worker started again makes nothing again, and gives only what changed', async () => {
    const first = await restarted();
    expect(await first.menusKnown()).toBe(false);
    await first.applyMenus(api(), items, { 'add:shop': { checked: false }, star: { checked: true } });
    expect(kept()).toEqual({ signature: expect.any(String), states: expect.objectContaining({ 'add:shop': '{"checked":false}', star: '{"checked":true}' }) });
    expect(kept().signature.length).toBeLessThan(30);
    const again = await restarted();
    expect(await again.menusKnown()).toBe(true);
    vi.clearAllMocks();
    expect(await again.applyMenus(api(), menuItems({ list: [SHOP, DOCS] }, TEXTS), { 'add:shop': { checked: true }, star: { checked: true } })).toBe(true);
    expect(chrome.contextMenus.removeAll).not.toHaveBeenCalled();
    expect(chrome.contextMenus.create).not.toHaveBeenCalled();
    expect(chrome.contextMenus.update.mock.calls).toEqual([['add:shop', { checked: true }]]);
    expect(kept().states['add:shop']).toBe('{"checked":true}');
    vi.clearAllMocks();
    await (await restarted()).applyMenus(api(), menuItems({ list: [SHOP] }, TEXTS), {}); // (other items)
    expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(1);
  });

  it('nothing kept (the browser has started again, the extension was updated): all made again', async () => {
    await (await restarted()).applyMenus(api(), items, {});
    chrome.storage.session._data.clear();
    const again = await restarted();
    expect(await again.menusKnown()).toBe(false);
    vi.clearAllMocks();
    await again.applyMenus(api(), items, {});
    expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(1);
  });

  it('nothing kept while they are being made: a worker stopped halfway has them all made again by the next', async () => {
    const first = await restarted();
    await first.applyMenus(api(), items, {});
    let carryOn = null;
    chrome.contextMenus.removeAll.mockImplementationOnce(() => new Promise((resolve) => { carryOn = resolve; }));
    const making = first.applyMenus(api(), menuItems({ list: [DOCS] }, TEXTS), {});
    await vi.waitFor(() => expect(carryOn).toBeTypeOf('function'));
    expect(kept()).toBeUndefined();
    expect(await (await restarted()).menusKnown()).toBe(false);
    carryOn();
    await making;
    expect(kept()).toBeDefined();
  });

  it('a click’s every state given again, and forgetMenus, are kept too: a worker started next gives them all, or makes them all', async () => {
    const first = await restarted();
    await first.applyMenus(api(), items, { star: { checked: true } });
    await first.forgetMenuStates();
    expect(kept().states.star).toBe('');
    vi.clearAllMocks();
    await (await restarted()).applyMenus(api(), items, { star: { checked: true } });
    expect(chrome.contextMenus.update.mock.calls).toEqual([['star', { checked: true }]]);
    first.forgetMenus();
    await vi.waitFor(() => expect(kept()).toBeUndefined());
  });
});
