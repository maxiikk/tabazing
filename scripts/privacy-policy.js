// Writes store/privacy-policy.html from store/privacy-policy.md (`npm run store:privacy`): one self-contained page (its
// styles inline, nothing loaded from elsewhere) to host on GitHub Pages and give the stores as the privacy policy's address.
// tests/scripts/store.test.js fails until the page matches the Markdown. Only what the policy uses is understood: headings,
// paragraphs, "- " lists, tables, **bold**, _italics_, `code`, [text](address) and <address>.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SOURCE = join(ROOT, 'store', 'privacy-policy.md');
export const PAGE = join(ROOT, 'store', 'privacy-policy.html');

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One line of Markdown text as HTML (code spans are left as they are written). */
export function inline(text) {
  return text.split(/(`[^`]+`)/).map((part) => {
    if (/^`[^`]+`$/.test(part)) return `<code>${escape(part.slice(1, -1))}</code>`;
    return escape(part)
      .replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, '<a href="$1">$1</a>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])_([^_]+)_(?=$|[\s).,:;])/g, '$1<em>$2</em>');
  }).join('');
}

/** The policy's Markdown as the HTML of its body. */
export function bodyOf(markdown) {
  const out = [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const heading = /^(#{1,3}) (.+)$/.exec(line);
    if (heading) { out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`); i++; continue; }
    if (line.startsWith('- ')) {
      const items = [];
      while (i < lines.length && lines[i].startsWith('- ')) items.push(`<li>${inline(lines[i++].slice(2))}</li>`);
      out.push(`<ul>\n${items.join('\n')}\n</ul>`);
      continue;
    }
    if (line.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      const cells = (row) => row.slice(1, -1).split('|').map((cell) => cell.trim());
      const head = cells(rows[0]).map((cell) => `<th scope="col">${inline(cell)}</th>`).join('');
      const body = rows.slice(2).map((row) => `<tr>${cells(row).map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`).join('\n');
      out.push(`<div class="table"><table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table></div>`);
      continue;
    }
    const paragraph = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3} |- |\|)/.test(lines[i])) paragraph.push(lines[i++]);
    out.push(`<p>${inline(paragraph.join(' '))}</p>`);
  }
  return out.join('\n');
}

const STYLE = `:root { color-scheme: light dark; --text: #1d2433; --muted: #5b6475; --line: #d9dee8; --accent: #2f6fe4; --code: #eef2f8; --back: #ffffff; }
@media (prefers-color-scheme: dark) { :root { --text: #e6e9ef; --muted: #a3acbd; --line: #2c3444; --accent: #7dd3fc; --code: #1c2330; --back: #0f141d; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--back); color: var(--text); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 860px; margin: 0 auto; padding: 48px 24px 64px; }
h1 { font-size: 2rem; line-height: 1.25; margin: 0 0 8px; }
h2 { font-size: 1.35rem; margin: 40px 0 12px; padding-top: 16px; border-top: 1px solid var(--line); }
p, li { margin: 8px 0; }
ul { padding-inline-start: 24px; }
a { color: var(--accent); }
em { color: var(--muted); }
code { background: var(--code); border-radius: 4px; padding: 1px 5px; font-size: .9em; font-family: ui-monospace, Consolas, monospace; }
.table { overflow-x: auto; margin: 16px 0; }
table { border-collapse: collapse; width: 100%; font-size: .95rem; }
th, td { border: 1px solid var(--line); padding: 8px 10px; text-align: start; vertical-align: top; }
th { background: var(--code); }`;

/** The whole page. */
export function pageOf(markdown) {
  const title = /^# (.+)$/m.exec(markdown)[1];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
${STYLE}
</style>
</head>
<body>
<main>
${bodyOf(markdown)}
</main>
</body>
</html>
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(PAGE, pageOf(readFileSync(SOURCE, 'utf8')));
  console.log('Wrote store/privacy-policy.html');
}
