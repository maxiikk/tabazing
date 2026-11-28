// The switcher's open menu as a user reads it (a card's ⋯, a right-click, the ticked tabs' More, a select's list): its
// items by their labels (an item's shortcut, digit or chevron is not part of its label), and its submenus, each a menu of
// its own beside the item it opens from. Not a test file itself. Elements are found by their data-testid only.
//
//   switcher.cardMenu(entry); menuLabels()                  -> the menu's labels
//   await openSubmenu(translate('menuCopy')); menuLabels() -> that submenu's
//   await chooseMenu(translate('actionMore'), translate('tabReload'))
import { waitFor } from './switcher.js';

const itemsOf = (menu) => [...menu.querySelectorAll('[data-testid="menu-item"]')];
/** The menus open now, outermost first: the menu, then each submenu open from it. */
export const openMenus = () => [...document.querySelectorAll('[data-testid="menu"], [data-testid="submenu"]')];
/** The innermost open menu (the submenu opened last), or null. */
export const topMenu = () => openMenus().at(-1) || null;
export const labelOf = (item) => item.querySelector('[data-testid="menu-item-label"]').textContent;
/** The labels of a menu's items: the innermost open one's unless given. */
export const menuLabels = (menu = topMenu()) => (menu ? itemsOf(menu).map(labelOf) : []);
/** The item with this label: looked for in the innermost menu first, then in those it opened from. */
export function menuItem(label) {
  for (const menu of openMenus().reverse()) {
    const item = itemsOf(menu).find((x) => labelOf(x) === label);
    if (item) return item;
  }
  return undefined;
}
/** Click the item with this label, which has a submenu; resolves to that submenu once it shows (its items may be read first). */
export async function openSubmenu(label) {
  const item = menuItem(label);
  if (!item) throw new Error(`no menu item "${label}" in ${JSON.stringify(openMenus().map((menu) => menuLabels(menu)))}`);
  item.click();
  return waitFor(() => { const menu = topMenu(); return menu && menu.dataset.testid === 'submenu' && menu.getAttribute('aria-label') === label && menu; });
}
/** Choose an item through the submenus on its way: chooseMenu('Copy', 'Copy link') opens Copy ▸, then clicks Copy link. */
export async function chooseMenu(...labels) {
  for (const label of labels.slice(0, -1)) await openSubmenu(label);
  const item = menuItem(labels.at(-1));
  if (!item) throw new Error(`no menu item "${labels.at(-1)}" in ${JSON.stringify(menuLabels())}`);
  item.click();
}
