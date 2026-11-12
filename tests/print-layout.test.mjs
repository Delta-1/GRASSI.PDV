import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
const source = readFileSync(new URL('../print-layout.js', import.meta.url), 'utf8');
function setup(format = 'letter') {
  const classes = new Set([`format-${format}`]), handlers = {}, events = {}, stored = new Map(), styles = new Map();
  const sheet = { classList: { contains: x => classes.has(x), add: x => classes.add(x), remove: (...xs) => xs.forEach(x => classes.delete(x)) } };
  const document = {
    body: { classList: { contains: x => x === 'printing-cash-closing' } },
    querySelector: selector => selector.startsWith('#cashClosingPrint') ? sheet : null,
    getElementById: id => styles.get(id),
    createElement: () => ({ remove() { styles.delete(this.id); } }),
    head: { append: el => styles.set(el.id, el) },
    addEventListener: (name, handler) => handlers[name] = handler
  };
  const window = { addEventListener: (name, handler) => events[name] = handler };
  vm.runInNewContext(source, { window, document, localStorage: { getItem: x => stored.get(x), setItem: (x, y) => stored.set(x, y) } });
  return { api: window.GrassiPrint, sheet, classes, stored, styles, events, handlers };
}
test('selected paper reaches @page and is removed after printing', () => {
  for (const format of ['letter', 'letter-landscape', 'a4', 'landscape', 'legal', 'legal-landscape', 'thermal80', 'thermal58', 'label']) {
    const ctx = setup(format);
    ctx.events.beforeprint();
    assert.equal(ctx.styles.get('grassi-print-page').textContent, `@page { size: ${ctx.api.papers[format].size}; margin: ${ctx.api.papers[format].margin ?? 8}mm; }`);
    ctx.events.afterprint();
    assert.equal(ctx.styles.size, 0);
  }
});
test('cash paper preference survives reopening and updates both receipt previews', () => {
  const ctx = setup();
  assert.equal(ctx.api.preference('cash-closing'), 'letter');
  const select = { value: 'legal-landscape', dataset: { printFormat: 'cash-closing' }, closest: () => ({ querySelectorAll: () => [ctx.sheet, ctx.sheet] }) };
  ctx.handlers.change({ target: { closest: () => select } });
  assert.equal(ctx.api.preference('cash-closing'), 'legal-landscape');
  assert.deepEqual([...ctx.classes], ['format-legal-landscape']);
  ctx.events.beforeprint();
  assert.match(ctx.styles.get('grassi-print-page').textContent, /Legal landscape/);
  ctx.stored.set('grassi.paper.cash-closing', 'invalid; margin:0');
  assert.equal(ctx.api.preference('cash-closing'), 'letter');
});
