// The Accessibility check's own checks, loaded as the background puts them in a page (the guidelines, the rules, then
// common.js first): they register themselves in globalThis.__tabazingAccessibilityChecks. jsdom lays nothing out: layOut()
// gives each element the box its data-box says ("left,top,width,height"), contextFor() the context a check runs in.
import { vi } from 'vitest';
import '../../utils/wcag.js';
import '../../utils/accessibility.js';
import '../../utils/accessibility-checks/common.js';
import '../../utils/accessibility-checks/keyboard.js';
import '../../utils/accessibility-checks/focus.js';
import '../../utils/accessibility-checks/dialogs.js';
import '../../utils/accessibility-checks/bypass.js';
import '../../utils/accessibility-checks/motion.js';
import '../../utils/accessibility-checks/colors.js';
import '../../utils/accessibility-checks/target-size.js';
import '../../utils/accessibility-checks/text-spacing.js';
import '../../utils/accessibility-checks/forms.js';

export const { modules, common } = globalThis.__tabazingAccessibilityChecks;

/** Each element's box from its data-box (none without one: not drawn). */
export function layOut() {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
    const [left, top, width, height] = (this.dataset?.box || '0,0,0,0').split(',').map(Number);
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
  });
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function () { return this.dataset?.box ? [this.getBoundingClientRect()] : []; });
}

/** The context a check runs in, over the page as it is now: no waiting, nothing cancelled. */
export const contextFor = (options = {}) => common.makeContext({ pause: async () => {}, wait: async () => {}, ...options });

/** A check's findings as [rule, element's id or tag, outcome, detail keys]. */
export const summarize = (result) => result.findings.map((finding) => [finding.rule, finding.element ? finding.element.id || finding.element.localName : null, finding.outcome, finding.details.map((item) => item.key)]);
