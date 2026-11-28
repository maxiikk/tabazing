// What the search box understands besides words: `in:` keeps the results of one kind (in:tabs, in:pages, in:closed,
// in:workspace: the workspaces' closed tabs, in:archive, in:bookmarks, in:history) and `site:` those of one site or
// project ("site:dev.azure.com/contoso/Shop", "site:wrike"), as many search boxes do. They are taken out of the words
// searched for, and work with no words at all ("site:github.com" lists everything of GitHub).

/** Where the search's results come from, as its filter buttons offer them (the first: everything). */
export const SEARCH_SOURCES = Object.freeze(['all', 'tabs', 'pages', 'closed', 'workspace', 'archive', 'bookmarks', 'history']);
const IN = {
  tab: 'tabs', tabs: 'tabs', open: 'tabs', page: 'pages', pages: 'pages', text: 'pages', closed: 'closed', workspace: 'workspace', workspaces: 'workspace', archive: 'archive', archived: 'archive',
  bookmark: 'bookmarks', bookmarks: 'bookmarks', history: 'history', visited: 'history',
};

/** `text` -> { text: the words to search for, source: one of SEARCH_SOURCES or null, site: '' or what the address must hold }. */
export function parseQuery(input) {
  let source = null, site = '';
  const words = [];
  for (const word of String(input || '').trim().split(/\s+/)) {
    const operator = /^(in|site):(.*)$/i.exec(word);
    if (operator && operator[1].toLowerCase() === 'in' && IN[operator[2].toLowerCase()]) { source = IN[operator[2].toLowerCase()]; continue; }
    if (operator && operator[1].toLowerCase() === 'site') { if (operator[2]) site = bare(operator[2]); continue; } // ("site:" alone, still being typed: nothing yet)
    if (word) words.push(word);
  }
  return { text: words.join(' '), source, site };
}
// An address without its scheme and "www.", in lower case: what `site:` is compared with.
const bare = (url) => String(url || '').toLowerCase().replace(/^[a-z][\w+.-]*:\/\/(www\.)?/, '');
/** Is `url` on `site` (parseQuery's)? Every address is when there is none. */
export const onSite = (url, site) => !site || bare(url).includes(site);
