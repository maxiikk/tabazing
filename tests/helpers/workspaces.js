// Shared by the switcher's workspace tests (tests/switcher/workspace*.test.js): tabs and workspaces to boot with, the
// messages the switcher sent the background, and the real background answering them (utils/workspace-tabs.js).
import { KEY, MESSAGE } from '../../utils/constants.js';

export const tab = (title, url, more = {}) => ({ title, url, ...more });
export const member = (id, url, title = '', more = {}) => ({ id, url, title, pinned: false, used: 0, ...more });
export const PR = 'https://dev.azure.com/contoso/Shop/_git/web/pullrequest/42';
export const BUILD = 'https://dev.azure.com/contoso/Shop/_build/results?buildId=9';
export const BOARD = 'https://board.example/shop';
export const WIKI = 'https://wiki.example/shop';
// Start, two tabs of Shop, one Wrike's rules take in, News.
export const TABS = () => [tab('Start', 'https://start.example/'), tab('Shop PR', PR), tab('Shop build', BUILD), tab('Task', 'https://www.wrike.com/open.htm?id=7'), tab('News', 'https://news.example/')];
// Shop: two of its tabs open (PR, build), two closed (Board, Wiki). Wrike: a rule, no tabs of its own. Docs: all closed.
export const SHOP = { id: 'shop', name: 'Shop', color: 'green', key: 1, icon: '🛒', tabs: [member('pr', PR, 'Shop PR'), member('build', BUILD, 'Shop build'), member('board', BOARD, 'Board'), member('wiki', WIKI, 'Shop wiki')] };
export const WRIKE = { id: 'wrike', name: 'Wrike', color: 'red', key: 2, sites: ['wrike.com'] };
export const DOCS = { id: 'docs', name: 'Docs', color: 'blue', key: 3, tabs: [member('start', 'https://docs.example/start', 'Docs start'), member('faq', 'https://docs.example/faq', 'FAQ')] };

/** A beforeImport that stores these workspaces (and which one is in use, and the one before). */
export const withWorkspaces = (current = null, list = [SHOP, WRIKE, DOCS], last = null) => () => chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current, last } });
/** The MESSAGE.WORKSPACE messages the switcher sent, without their type. */
export const workspaceMessages = () => chrome.runtime.sendMessage.mock.calls.map(([message]) => message).filter((message) => message && message.type === MESSAGE.WORKSPACE).map(({ type, ...rest }) => rest);
export const lastWorkspaceMessage = () => workspaceMessages().at(-1);
/** The background answers MESSAGE.WORKSPACE with `answer(message)` (an object, or a function of the message). */
export function answering(answer) {
  chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.WORKSPACE ? (typeof answer === 'function' ? answer(message) : answer) : undefined));
}
/** The real background answers them (utils/workspace-tabs.js, fresh for this test: the switcher's boot reset the modules). */
export async function realBackground(preferences = {}) {
  const { workspaceAction } = await import('../../utils/workspace-tabs.js');
  answering((message) => workspaceAction(message, preferences));
}
