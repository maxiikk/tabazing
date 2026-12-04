// The Form filler in real Chrome: Ctrl+Alt+F opens its panel (form-filler.js, in a closed shadow root, read here through
// the DevTools protocol) and fills the page's checkout form with data that passes its own validation: names, an email,
// a card number, a number and a date in their ranges, a pattern, the same password twice, a country, a radio and the
// required checkbox. A controlled input that works the way React's does (it keeps its state only when an input event
// brings a value it didn't set itself) gets the value into its state; a field in an open shadow root is filled too, and
// a honeypot, a readonly and a disabled field are left alone. "Fill invalid values" makes the form fail its validation,
// Clear empties it. A set saved from the panel comes back after a reload with Ctrl+Alt+F and its digit.
// With FORM_FILLER_SHOTS set to a folder, the panel is also photographed there in light, dark and right to left.
import { it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import path from 'node:path';
import { startServers, launch } from './helpers/harness.js';
import { Scenario } from './helpers/scenario.js';

const FIXTURE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Form filler fixture</title></head>
<body style="font:15px system-ui;margin:0;padding:24px;background:#f6f7f9;color:#222">
<h1 style="margin:0 0 16px">Checkout</h1>
<form id="checkout" style="display:grid;grid-template-columns:repeat(2,minmax(0,260px));gap:10px 16px;align-items:end" onsubmit="return false">
<label>First name<br><input name="first_name" autocomplete="given-name" required></label>
<label>Last name<br><input name="last_name" autocomplete="family-name" required minlength="2"></label>
<label>Email<br><input type="email" name="email" required></label>
<label>Phone<br><input type="tel" name="phone"></label>
<label>Street<br><input name="street" autocomplete="street-address"></label>
<label>Voucher<br><input name="voucher" pattern="[A-Z]{3}-[0-9]{4}" required></label>
<label>Age<br><input type="number" name="age" min="18" max="99" step="1" required></label>
<label>Arrival<br><input type="date" name="arrival" min="2030-01-01" max="2030-12-31" required></label>
<label>Country<br><select name="country" required><option value="">Choose…</option><option value="GR">Greece</option><option value="DE">Germany</option></select></label>
<label>Card number<br><input name="cardnumber" autocomplete="cc-number" required></label>
<label>Password<br><input type="password" name="password" autocomplete="new-password" required minlength="8"></label>
<label>Confirm password<br><input type="password" name="password_confirm" autocomplete="new-password" required></label>
<label>Company<br><input id="controlled" name="company" autocomplete="organization"></label>
<output id="state"></output>
<fieldset><legend>Delivery</legend><label><input type="radio" name="delivery" value="standard" required> Standard</label> <label><input type="radio" name="delivery" value="express"> Express</label></fieldset>
<label>Notes<br><textarea name="notes"></textarea></label>
<label><input type="checkbox" name="terms" required> I accept the terms</label>
<label>Coupon<br><input name="coupon" readonly value="FIXED"></label>
<label>Referrer<br><input name="referrer" disabled></label>
<input name="website_hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px">
<div id="shadow-host"></div>
<button>Pay</button>
</form>
<script>
  const host = document.getElementById('shadow-host');
  host.attachShadow({ mode: 'open' }).innerHTML = '<label>Gift message<br><input name="gift_message"></label>';
  // A controlled input as React keeps one: the value set through the element is tracked, an input event that brings
  // another value updates the state, and every render puts the state back into the element.
  const input = document.getElementById('controlled');
  const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  let tracked = '', state = '';
  Object.defineProperty(input, 'value', { configurable: true, get() { return native.get.call(this); }, set(value) { tracked = String(value); native.set.call(this, value); } });
  const render = () => { input.value = state; document.getElementById('state').textContent = state; };
  input.addEventListener('input', () => { const now = native.get.call(input); if (now !== tracked) { tracked = now; state = now; } render(); });
</script>
</body></html>`;

let server, browser, extension, scenario;
const pages = [];
const poll = (check, timeout = 15000) => expect.poll(check, { timeout, interval: 150 });
beforeAll(async () => {
  server = await startServers();
  server.serve('/form', Buffer.from(FIXTURE), 'text/html; charset=utf-8');
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });
afterEach(async () => {
  while (pages.length) await pages.pop().close().catch(() => {});
  await extension.run(() => chrome.storage.local.remove(['formSets', 'prefs']));
});

async function openPage() {
  const page = await browser.newPage();
  pages.push(page);
  await page.setViewport({ width: 1280, height: 860 });
  await page.goto(server.main + '/form');
  return scenario.ready(page);
}
async function shortcut(page) {
  await page.mouse.click(1000, 820); // (the page has the keyboard)
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyF');
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
}
// `read` run on each of the tool's elements of that test id (inside its closed shadow root).
async function eachInTool(page, testid, read) {
  const session = await page.createCDPSession();
  try {
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    const found = [];
    const walk = (node) => {
      const attributes = node.attributes || [];
      for (let i = 0; i < attributes.length; i += 2) if (attributes[i] === 'data-testid' && attributes[i + 1] === testid) found.push(node.backendNodeId);
      for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) walk(child);
    };
    walk(root);
    const out = [];
    for (const backendNodeId of found) {
      const { object } = await session.send('DOM.resolveNode', { backendNodeId });
      const { result } = await session.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: read.toString(), returnByValue: true });
      out.push(result.value);
    }
    return out;
  } finally { await session.detach().catch(() => {}); }
}
const click = (page, testid) => eachInTool(page, testid, function () { this.click(); });
const toast = async (page) => (await eachInTool(page, 'form-filler-toast-text', function () { return this.textContent; }))[0] || '';
const panelShown = async (page) => (await eachInTool(page, 'form-filler-panel', function () { return !this.hidden; }))[0] === true;
const values = (page) => page.evaluate(() => {
  const form = document.getElementById('checkout');
  const out = {};
  for (const element of form.elements) {
    if (!element.name) continue;
    if (element.type === 'radio') { if (element.checked) out[element.name] = element.value; else if (!(element.name in out)) out[element.name] = ''; }
    else if (element.type === 'checkbox') out[element.name] = element.checked;
    else out[element.name] = element.value;
  }
  out.gift_message = document.getElementById('shadow-host').shadowRoot.querySelector('input').value;
  out.state = document.getElementById('state').textContent;
  out.valid = form.checkValidity();
  return out;
});
async function shoot(page, name) {
  if (!process.env.FORM_FILLER_SHOTS) return;
  await new Promise((resolve) => setTimeout(resolve, 400));
  await page.screenshot({ path: path.join(process.env.FORM_FILLER_SHOTS, `form-filler-${name}.png`) });
}

it('Ctrl+Alt+F fills the form with valid data a framework notices, leaves the honeypot, readonly and disabled fields; invalid values fail; Clear empties', async () => {
  const page = await openPage();
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await shortcut(page);
  await poll(() => panelShown(page)).toBe(true);
  await poll(() => toast(page)).toMatch(/^Filled 17 fields$/); // (the two radio buttons are one field)
  expect((await eachInTool(page, 'form-filler-scope-option', function () { return this.textContent; }))[0]).toMatch(/· 17 fields$/);
  const filled = await values(page);
  expect(filled.valid).toBe(true);
  expect(filled.first_name).toMatch(/^\p{Lu}\p{L}+/u);
  expect(filled.last_name.length).toBeGreaterThanOrEqual(2);
  expect(filled.email).toMatch(/^[^@\s]+@[^@\s]+\.[a-z]+$/);
  expect(filled.phone).toMatch(/\d{3}/);
  expect(filled.street).toMatch(/\d/);
  expect(filled.voucher).toMatch(/^[A-Z]{3}-[0-9]{4}$/);
  expect(Number(filled.age)).toBeGreaterThanOrEqual(18);
  expect(Number(filled.age)).toBeLessThanOrEqual(99);
  expect(filled.arrival).toMatch(/^2030-\d\d-\d\d$/);
  expect(['GR', 'DE']).toContain(filled.country);
  const digits = filled.cardnumber.replace(/\D/g, '');
  const luhn = [...digits].reverse().reduce((sum, digit, i) => { let value = Number(digit); if (i % 2) { value *= 2; if (value > 9) value -= 9; } return sum + value; }, 0);
  expect(luhn % 10).toBe(0);
  expect(filled.password.length).toBeGreaterThanOrEqual(8);
  expect(filled.password_confirm).toBe(filled.password);
  expect(filled.company).not.toBe('');
  expect(filled.state).toBe(filled.company); // (the controlled input's state has it: a plain `input.value = …` would be undone)
  expect(['standard', 'express']).toContain(filled.delivery);
  expect(filled.terms).toBe(true);
  expect(filled.notes.length).toBeGreaterThan(10);
  expect(filled.gift_message).not.toBe('');
  expect([filled.website_hp, filled.coupon, filled.referrer]).toEqual(['', 'FIXED', '']);
  expect((await eachInTool(page, 'form-filler-flash', () => 1)).length).toBeGreaterThan(10);
  await shoot(page, 'light');

  await click(page, 'form-filler-invalid');
  await click(page, 'form-filler-fill');
  await poll(() => toast(page)).toMatch(/invalid/i);
  const invalid = await values(page);
  expect(invalid.valid).toBe(false);
  expect(invalid.email).not.toMatch(/^[^@\s]+@[^@\s]+\.[a-z]+$/);
  expect([invalid.website_hp, invalid.coupon, invalid.referrer]).toEqual(['', 'FIXED', '']);
  await click(page, 'form-filler-invalid');

  await click(page, 'form-filler-clear');
  await poll(() => toast(page)).toMatch(/^Cleared/);
  const cleared = await values(page);
  expect([cleared.first_name, cleared.email, cleared.company, cleared.state, cleared.gift_message, cleared.terms, cleared.delivery]).toEqual(['', '', '', '', '', false, '']);
  expect(cleared.coupon).toBe('FIXED');

  await page.keyboard.press('Escape');
  await poll(() => panelShown(page)).toBe(false);
});

it('a set saved from the panel comes back after a reload with Ctrl+Alt+F and its digit (its passwords not kept unless asked)', async () => {
  const page = await openPage();
  await shortcut(page);
  await poll(() => toast(page)).toMatch(/^Filled/);
  const saved = await values(page);
  await click(page, 'form-filler-save-as');
  await poll(async () => (await eachInTool(page, 'form-filler-save-view', function () { return !this.hidden; }))[0]).toBe(true);
  await eachInTool(page, 'form-filler-save-name', function () { this.focus(); });
  await page.keyboard.type('Valid checkout');
  expect(await eachInTool(page, 'form-filler-save-digit', function () { return this.value; })).toEqual(['1']);
  await shoot(page, 'save');
  await click(page, 'form-filler-save-confirm');
  await poll(async () => eachInTool(page, 'form-filler-set-name', function () { return this.textContent; })).toEqual(['Valid checkout']);
  await shoot(page, 'sets');

  await page.reload();
  await scenario.ready(page);
  await shortcut(page);
  await poll(() => toast(page)).toMatch(/^Filled/);
  const other = await values(page);
  expect(other.first_name + other.email).not.toBe(saved.first_name + saved.email);
  await page.keyboard.press('Digit1');
  await poll(() => toast(page)).toMatch(/Valid checkout/);
  const replayed = await values(page);
  const { password, password_confirm: confirm, ...rest } = replayed;
  const { password: savedPassword, password_confirm: savedConfirm, ...expected } = saved;
  expect(rest).toEqual(expected);
  expect([password, confirm]).toEqual([other.password, other.password_confirm]); // (not in the set)
  expect(savedPassword).not.toBe(other.password);
  expect(savedConfirm).toBe(savedPassword);
});

it('right to left (Hebrew): the panel is at the start of the page, mirrored; the sets list in dark', async () => {
  const fields = (name, value) => [{ name, id: '', autocomplete: '', label: '', type: 'text', value }];
  await extension.run((origin, sets) => chrome.storage.local.set({ formSets: { sets } }), server.main, [
    { id: 'shot1', name: 'Valid checkout', origin: server.main, path: '*', digit: 1, passwords: false, fields: fields('email', 'ada@example.org'), created: 1, updated: 1 },
    { id: 'shot2', name: 'Long names', origin: server.main, path: '/form', digit: 2, passwords: false, fields: fields('first_name', 'Maximilian-Alexander'), created: 2, updated: 2 },
  ]);
  let page = await openPage();
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await shortcut(page);
  await poll(() => toast(page)).toMatch(/^Filled/);
  expect(await eachInTool(page, 'form-filler-set-name', function () { return this.textContent; })).toEqual(['Long names', 'Valid checkout']);
  await click(page, 'form-filler-options-toggle');
  await shoot(page, 'dark');
  await page.close();

  await extension.run(() => chrome.storage.local.set({ prefs: { lang: 'he' } }));
  page = await openPage();
  await shortcut(page);
  await poll(async () => (await eachInTool(page, 'form-filler-root', function () { return this.dir; }))[0]).toBe('rtl');
  const [box] = await eachInTool(page, 'form-filler-panel', function () { const bounds = this.getBoundingClientRect(); return { left: Math.round(bounds.left), right: Math.round(bounds.right) }; });
  expect(box.left).toBeLessThan(40);
  const [chevron] = await eachInTool(page, 'form-filler-options-toggle', function () { return getComputedStyle(this.querySelector('svg')).transform; });
  expect(chevron).toBe('matrix(-1, 0, 0, 1, 0, 0)'); // (pointing to the end of the line: left)
  const [[fill, clear]] = await eachInTool(page, 'form-filler-actions', function () { return [...this.querySelectorAll('button')].map((button) => Math.round(button.getBoundingClientRect().left)); });
  expect(fill).toBeGreaterThan(clear); // (Fill first, on the right)
  await shoot(page, 'rtl');
});
