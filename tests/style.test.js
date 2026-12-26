'use strict';
// Wrider family standing style (Fred, 2026-12-26): Clip Wrider white + Wrider Red wordmark,
// Phone Wrider muted crimson primary/active buttons with crisp white text, no text-shadow.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('popup and dashboard wordmarks use the Clip Wrider white + Wrider Red style', () => {
  for (const f of ['popup.html', 'dashboard.html']) {
    assert.ok(read(f).includes('<h1 class="brand">Deal <span>Wrider</span></h1>'), f + ' wordmark markup');
  }
  for (const f of ['popup.css', 'dashboard.css']) {
    const css = read(f);
    assert.ok(css.includes('header h1.brand { font-family: system-ui, sans-serif; font-size: 19px; font-weight: 700; letter-spacing: .3px; color: #f5f5f5; }'), f);
    assert.ok(css.includes('header h1.brand span { color: #ff3131; font-style: italic; }'), f);
  }
});

test('primary and active buttons use the muted crimson with white text', () => {
  const popup = read('popup.css');
  for (const sel of ['.buttons .primary {', '.template-row button.primary {', '.tabs button.active {']) {
    const block = popup.slice(popup.indexOf(sel), popup.indexOf('}', popup.indexOf(sel)));
    assert.ok(block.includes('#9e1b22') && block.includes('#f5f5f5'), sel + ' ' + block);
    assert.ok(!block.includes('#ff3131'), sel + ' still bright red');
  }
  const dash = read('dashboard.css');
  const active = dash.slice(dash.indexOf('.toolbar button.active {'), dash.indexOf('}', dash.indexOf('.toolbar button.active {')));
  assert.ok(active.includes('#9e1b22') && active.includes('#f5f5f5'), active);
  for (const f of ['popup.css', 'dashboard.css']) {
    const css = read(f);
    assert.ok(css.includes('#b8252d') && css.includes('#c2353b'), f + ' hover/border crimson');
  }
  assert.ok(popup.includes('#87161c'), 'pressed crimson');
});
