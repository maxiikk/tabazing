// What a page is on the sites people keep many tabs of while they work: Azure DevOps (pull requests, work items,
// builds, pipelines, releases, repositories, wikis, boards), GitHub, GitLab and Bitbucket (pull and merge requests,
// issues, CI runs, commits), Jira issues and Wrike tasks. Read from the address alone, nothing is fetched.
//
//   siteInfo('https://dev.azure.com/contoso/Shop/_git/web/pullrequest/42')
//     -> { service: 'azure', kind: 'pullRequest', id: '42', repository: 'web', scope: 'azure:contoso/shop', scopeName: 'Shop' }
//
// `kind` (or null on a page that is none of these): pullRequest, workItem, issue, task, build (one CI run), pipeline
// (its definition), release, repository, commit, wiki, board, folder. `scope` is the project a page belongs to (an
// Azure DevOps project, a repository, a Jira project, a Wrike account), else the site; `scopeName` is how it is shown.
// siteScope() gives that for any address: sorting by site and "this site's tabs" go by it.

// Remembered: the same addresses come up on every keystroke and every draw, the workspaces' kept tabs among them (40 x 300).
// Bounded (the oldest go first), above what a search goes through, so a search doesn't push out what it reads next.
export const SITE_ADDRESSES = 20000;
const memo = new Map(); // url -> info
const scopes = new Map(); // url -> siteScope(url)
function remember(map, url, value) {
  if (map.size >= SITE_ADDRESSES) map.delete(map.keys().next().value);
  map.set(url, value);
  return value;
}

const decode = (part) => { try { return decodeURIComponent(part); } catch { return part; } };
const number = (value) => (/^\d{1,12}$/.test(value || '') ? value : '');

function azure(parsed, segments) {
  const host = parsed.hostname;
  // dev.azure.com/{organization}/{project}/... or the older {organization}.visualstudio.com/{project}/...
  const organization = host === 'dev.azure.com' ? segments.shift() : host.split('.')[0];
  const [project, area = '', ...rest] = segments;
  if (!organization) return null;
  if (!project || project.startsWith('_')) return { service: 'azure', kind: null, id: '', scope: 'azure:' + organization.toLowerCase(), scopeName: organization };
  const info = { service: 'azure', kind: null, id: '', scope: 'azure:' + (organization + '/' + project).toLowerCase(), scopeName: project };
  const params = parsed.searchParams;
  if (area === '_git') {
    info.repository = rest[0] || '';
    if (rest[1] === 'pullrequest' && number(rest[2])) Object.assign(info, { kind: 'pullRequest', id: rest[2] });
    else if (rest[1] === 'commit' && rest[2]) Object.assign(info, { kind: 'commit', id: rest[2].slice(0, 8) });
    else if (info.repository) info.kind = 'repository';
  } else if (area === '_build') {
    if (number(params.get('buildId'))) Object.assign(info, { kind: 'build', id: params.get('buildId') });
    else Object.assign(info, { kind: 'pipeline', id: number(params.get('definitionId')) });
  } else if (area === '_release' || area === '_releaseProgress') {
    Object.assign(info, { kind: 'release', id: number(params.get('releaseId')) });
  } else if (area === '_workitems' && rest[0] === 'edit' && number(rest[1])) {
    Object.assign(info, { kind: 'workItem', id: rest[1] });
  } else if (area === '_wiki') info.kind = 'wiki';
  else if (['_boards', '_backlogs', '_sprints', '_queries', '_workitems'].includes(area)) info.kind = 'board';
  // A work item opened over a board or a query (?workitem=123) is that work item.
  if (number(params.get('workitem'))) Object.assign(info, { kind: 'workItem', id: params.get('workitem') });
  return info;
}

// github.com/{owner}/{repo}/pull/1, /issues/2, /actions/runs/3, /commit/abc, /wiki...
function github(segments) {
  const [owner, repository, area, ...rest] = segments;
  if (!owner || !repository) return null;
  const info = { service: 'github', kind: 'repository', id: '', repository, scope: 'github:' + (owner + '/' + repository).toLowerCase(), scopeName: owner + '/' + repository };
  if (area === 'pull' && number(rest[0])) Object.assign(info, { kind: 'pullRequest', id: rest[0] });
  else if (area === 'issues' && number(rest[0])) Object.assign(info, { kind: 'issue', id: rest[0] });
  else if (area === 'actions' && rest[0] === 'runs' && number(rest[1])) Object.assign(info, { kind: 'build', id: rest[1] });
  else if (area === 'commit' && rest[0]) Object.assign(info, { kind: 'commit', id: rest[0].slice(0, 8) });
  else if (area === 'wiki') info.kind = 'wiki';
  return info;
}

// gitlab.com/{group}/{project}/-/merge_requests/1, /-/issues/2, /-/pipelines/3, /-/jobs/4, /-/commit/abc
function gitlab(parsed, segments) {
  const dash = segments.indexOf('-');
  const path = dash > 0 ? segments.slice(0, dash) : segments;
  if (path.length < 2) return null;
  const [area, id] = dash > 0 ? segments.slice(dash + 1) : [];
  const name = path.join('/');
  const info = { service: 'gitlab', kind: 'repository', id: '', repository: path[path.length - 1], scope: 'gitlab:' + parsed.hostname + '/' + name.toLowerCase(), scopeName: name };
  if (area === 'merge_requests' && number(id)) Object.assign(info, { kind: 'pullRequest', id });
  else if (area === 'issues' && number(id)) Object.assign(info, { kind: 'issue', id });
  else if ((area === 'pipelines' || area === 'jobs') && number(id)) Object.assign(info, { kind: 'build', id });
  else if (area === 'commit' && id) Object.assign(info, { kind: 'commit', id: id.slice(0, 8) });
  else if (area === 'wikis') info.kind = 'wiki';
  return info;
}

// bitbucket.org/{workspace}/{repo}/pull-requests/1, /issues/2, /commits/abc, /pipelines/results/3
function bitbucket(segments) {
  const [workspace, repository, area, ...rest] = segments;
  if (!workspace || !repository) return null;
  const info = { service: 'bitbucket', kind: 'repository', id: '', repository, scope: 'bitbucket:' + (workspace + '/' + repository).toLowerCase(), scopeName: workspace + '/' + repository };
  if (area === 'pull-requests' && number(rest[0])) Object.assign(info, { kind: 'pullRequest', id: rest[0] });
  else if (area === 'issues' && number(rest[0])) Object.assign(info, { kind: 'issue', id: rest[0] });
  else if (area === 'commits' && rest[0]) Object.assign(info, { kind: 'commit', id: rest[0].slice(0, 8) });
  else if (area === 'pipelines' && rest[0] === 'results' && number(rest[1])) Object.assign(info, { kind: 'build', id: rest[1] });
  return info;
}

// {site}.atlassian.net/browse/ABC-12, or a board with ?selectedIssue=ABC-12. The project is the key's letters.
function jira(parsed, segments) {
  const key = segments[0] === 'browse' && segments[1] ? segments[1] : parsed.searchParams.get('selectedIssue') || '';
  const match = /^([A-Z][A-Z0-9_]{0,19})-(\d{1,9})$/i.exec(key);
  if (!match) return { service: 'jira', kind: null, id: '', scope: 'jira:' + parsed.hostname, scopeName: parsed.hostname.split('.')[0] };
  const project = match[1].toUpperCase();
  return { service: 'jira', kind: 'issue', id: project + '-' + match[2], scope: 'jira:' + parsed.hostname + '/' + project.toLowerCase(), scopeName: project };
}

// www.wrike.com/open.htm?id=123, or inside the app: #/task-view?id=123, #path=...&t=123, /task/123, /folder/123
function wrike(parsed) {
  const info = { service: 'wrike', kind: null, id: '', scope: 'wrike', scopeName: 'Wrike' };
  const hash = decode(parsed.hash || '');
  const task = number(parsed.searchParams.get('id')) && /open\.htm$/.test(parsed.pathname) ? parsed.searchParams.get('id')
    : (/(?:task-view\?id=|\/task\/|[?&]t=)(\d{1,12})/.exec(hash) || [])[1] || '';
  if (task) return Object.assign(info, { kind: 'task', id: task });
  const folder = (/(?:\/folder\/|\/project\/|[?&]id=)(\d{1,12})/.exec(hash) || [])[1] || '';
  if (folder) Object.assign(info, { kind: 'folder', id: folder });
  return info;
}

/** What `url` is on one of the sites above, or null (another site, or not an address). */
export function siteInfo(url) {
  if (typeof url !== 'string' || !url) return null;
  if (memo.has(url)) return memo.get(url);
  let info = null;
  try {
    const parsed = new URL(url);
    if (/^https?:$/.test(parsed.protocol)) {
      const host = parsed.hostname.toLowerCase();
      const segments = parsed.pathname.split('/').filter(Boolean).map(decode);
      if (host === 'dev.azure.com' || host.endsWith('.visualstudio.com')) info = azure(parsed, segments);
      else if (host === 'github.com') info = github(segments);
      else if (host === 'gitlab.com' || host.startsWith('gitlab.')) info = gitlab(parsed, segments);
      else if (host === 'bitbucket.org') info = bitbucket(segments);
      else if (host.endsWith('.atlassian.net')) info = jira(parsed, segments);
      else if (host === 'wrike.com' || host.endsWith('.wrike.com')) info = wrike(parsed);
    }
  } catch { info = null; }
  return remember(memo, url, info);
}

/**
 * The project or site `url` belongs to: { key, name, prefix }. `prefix`: the start every address of it has, without
 * the scheme and "www." (what a search's "site:" takes): "dev.azure.com/contoso/shop", "github.com/acme/api",
 * "example.com". An address that isn't one: its text.
 */
export function siteScope(url) {
  if (typeof url !== 'string') return scopeOf(url);
  return scopes.get(url) || remember(scopes, url, Object.freeze(scopeOf(url)));
}
function scopeOf(url) {
  const info = siteInfo(url);
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (!info) { const name = host || parsed.protocol.replace(':', ''); return { key: name, name, prefix: host }; }
    // How many of the path's parts name the project: those of its scope after the service (and the host, in GitLab's
    // and Jira's; the organization, in an old visualstudio.com address, is in the host itself).
    const parts = info.scope.slice(info.scope.indexOf(':') + 1).split('/').length;
    const depth = info.service === 'jira' || info.service === 'wrike' ? 0 : info.service === 'gitlab' ? parts - 1
      : info.service === 'azure' && host !== 'dev.azure.com' ? parts - 1 : parts;
    const path = parsed.pathname.split('/').filter(Boolean).slice(0, depth).join('/').toLowerCase();
    return { key: info.scope, name: info.scopeName, prefix: host + (path ? '/' + path : '') };
  } catch { return { key: String(url || ''), name: String(url || ''), prefix: '' }; }
}
