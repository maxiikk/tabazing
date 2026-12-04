// The settings' controls the Media studio (studio.js) and the batch image tools (images.js) draw: each one redrawn from
// what it shows by the page's `syncs` (a list of functions the page runs after every change).
import { isRtl } from './i18n.js';

export const makeElement = (tag, className, text, testid) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  if (testid) element.dataset.testid = testid;
  return element;
};

/** A 16×16 line icon of one path. */
export function lineIcon(path, size = 16) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.setAttribute('d', path);
  line.setAttribute('fill', 'none');
  line.setAttribute('stroke', 'currentColor');
  line.setAttribute('stroke-width', '1.4');
  line.setAttribute('stroke-linecap', 'round');
  line.setAttribute('stroke-linejoin', 'round');
  svg.append(line);
  return svg;
}

export function formControls(syncs) {
  /** Radio buttons in a row: ← / → (↑ / ↓) move and choose, as a radio group does. */
  function choice(testid, label, options, get, set, className = '') {
    const group = makeElement('div', `segmented ${className}`.trim(), '', testid);
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', label);
    group.addEventListener('keydown', (event) => {
      const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight', backward = isRtl() ? 'ArrowRight' : 'ArrowLeft';
      const delta = event.key === forward || event.key === 'ArrowDown' ? 1 : event.key === backward || event.key === 'ArrowUp' ? -1 : 0;
      const buttons = [...group.querySelectorAll('[role="radio"]:not(:disabled)')];
      if (!buttons.length) return;
      let next = null;
      if (delta) next = buttons[(buttons.indexOf(document.activeElement) + delta + buttons.length) % buttons.length];
      else if (event.key === 'Home') next = buttons[0];
      else if (event.key === 'End') next = buttons[buttons.length - 1];
      if (!next) return;
      event.preventDefault();
      next.focus();
      next.click();
    });
    const sync = () => {
      const list = options();
      const signature = list.map((option) => `${option.value}:${option.label}:${!!option.disabled}`).join('|');
      if (group.dataset.signature !== signature) {
        group.replaceChildren(...list.map((option) => {
          const button = makeElement('button', 'segment', option.label, `${testid}-option`);
          button.type = 'button';
          button.setAttribute('role', 'radio');
          button.dataset.value = String(option.value);
          button.disabled = !!option.disabled;
          if (option.title) button.title = option.title;
          button.addEventListener('click', () => set(option.value));
          return button;
        }));
        group.dataset.signature = signature;
      }
      const value = String(get());
      const buttons = [...group.children];
      const chosen = buttons.find((button) => button.dataset.value === value);
      for (const button of buttons) {
        button.setAttribute('aria-checked', String(button === chosen));
        button.tabIndex = button === chosen || (!chosen && button === buttons.find((each) => !each.disabled)) ? 0 : -1;
      }
    };
    syncs.push(sync);
    return group;
  }
  function toggle(testid, label, get, set, disabled = () => false) {
    const wrap = makeElement('label', 'check', '', `${testid}-label`);
    const input = makeElement('input', 'switch', '', testid);
    input.type = 'checkbox';
    input.addEventListener('change', () => set(input.checked));
    wrap.append(input, makeElement('span', '', label, `${testid}-text`));
    syncs.push(() => { input.checked = !!get(); input.disabled = !!disabled(); wrap.classList.toggle('disabled', input.disabled); });
    return wrap;
  }
  function numberField(testid, label, { min = 0, max = 1e6, step = 1 } = {}, get, set, disabled = () => false) {
    const wrap = makeElement('label', 'field small', '', `${testid}-field`);
    const input = makeElement('input', '', '', testid);
    Object.assign(input, { type: 'number', min: String(min), max: String(max), step: String(step), inputMode: 'decimal' });
    input.addEventListener('change', () => {
      const value = Number(input.value);
      const valid = input.value !== '' && Number.isFinite(value) && value >= min && value <= max;
      input.setAttribute('aria-invalid', String(!valid));
      if (valid) set(value);
    });
    wrap.append(makeElement('span', '', label, `${testid}-text`), input);
    syncs.push(() => {
      input.disabled = !!disabled();
      if (document.activeElement !== input) { input.value = String(Math.round(get() * 1000) / 1000); input.setAttribute('aria-invalid', 'false'); }
    });
    return wrap;
  }
  function selectField(testid, label, options, get, set, hidden = () => false) {
    const wrap = makeElement('label', 'field', '', `${testid}-field`);
    const select = makeElement('select', '', '', testid);
    select.addEventListener('change', () => set(select.value));
    wrap.append(makeElement('span', '', label, `${testid}-text`), select);
    syncs.push(() => {
      wrap.hidden = !!hidden();
      const list = options();
      const signature = list.map((option) => `${option.value}:${option.label}:${!!option.disabled}`).join('|');
      if (select.dataset.signature !== signature) {
        select.replaceChildren(...list.map((option) => {
          const element = makeElement('option', '', option.label, `${testid}-option`);
          element.value = option.value;
          element.disabled = !!option.disabled;
          return element;
        }));
        select.dataset.signature = signature;
      }
      select.value = String(get());
      select.disabled = list.length < 2;
    });
    return wrap;
  }
  function note(testid, text, className = 'hint') {
    const element = makeElement('p', className, '', testid);
    syncs.push(() => {
      const value = text() || '';
      if (element.textContent !== value) element.textContent = value;
      element.hidden = !value;
    });
    return element;
  }
  const row = (testid, ...children) => {
    const element = makeElement('div', 'field-row', '', testid);
    element.append(...children.filter(Boolean));
    return element;
  };
  const caption = (testid, text) => makeElement('span', 'caption', text, testid);
  return { choice, toggle, numberField, selectField, note, row, caption };
}
