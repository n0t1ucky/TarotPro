'use strict';

// 驗證 lib/result-view.js：結構化呈現 AI 回覆、純文字排版、載入／錯誤狀態，以及所有內容都以文字節點寫入。
const assert = require('assert');
const Core = require('./lib/tarot-core.js');
const View = require('./lib/result-view.js');

function makeEl(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    textContent: '',
    hidden: false,
    children: [],
    _classes: new Set(),
    get className() { return Array.from(this._classes).join(' '); },
    set className(value) { this._classes = new Set(String(value || '').split(/\s+/).filter(Boolean)); },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...children) { this.children = children.slice(); this.textContent = ''; }
  };
  el.classList = {
    add(...names) { names.forEach((n) => el._classes.add(n)); },
    remove(...names) { names.forEach((n) => el._classes.delete(n)); },
    contains(name) { return el._classes.has(name); },
    toggle(name, force) {
      const on = force === undefined ? !el._classes.has(name) : !!force;
      if (on) el._classes.add(name); else el._classes.delete(name);
      return on;
    }
  };
  return el;
}

global.document = { createElement: (tag) => makeEl(tag) };

function hasClass(el, name) {
  return el._classes.has(name);
}

function find(el, className, out) {
  const list = out || [];
  if (!el || !el._classes) return list;
  if (el._classes.has(className)) list.push(el);
  for (const child of el.children || []) find(child, className, list);
  return list;
}

function textOf(el) {
  let out = el.textContent || '';
  for (const child of el.children || []) out += '\n' + textOf(child);
  return out;
}

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log('  ✓ ' + name);
}

console.log('TarotCore / TarotView');

ok('JSON 解析可容忍 Markdown 程式碼區塊', () => {
  const parsed = Core.parseInterpretJson('以下是結果：\n```json\n{"逐張解釋":{"愚者（正）":"新的開始"}}\n```\n');
  assert.deepStrictEqual(parsed, { 逐張解釋: { '愚者（正）': '新的開始' } });
});

ok('牌名正規化可對應簡體與多餘標點', () => {
  const map = { '魔术师（正）': '魔術師的解析' };
  const text = Core.lookupPerCard(map, { label: '魔術師（正）' });
  assert.strictEqual(text, '魔術師的解析');
});

ok('初始解牌的 JSON 會被排成逐張卡片、整體脈絡與行動建議', () => {
  const parsed = {
    逐張解釋: { '愚者（正）': '帶著好奇出發。', '魔術師（逆）': '留意能量分散。' },
    整體脈絡: '先信任直覺，再聚焦行動。',
    行動建議: '今天只選一件最重要的事。',
    補充提醒: '保持彈性。'
  };
  const host = makeEl('div');
  View.render(host, JSON.stringify(parsed), parsed, 'interpret');
  assert.ok(host._classes.has('result-view'));
  assert.ok(host._classes.has('result-view--interpret'));
  assert.strictEqual(host.hidden, false);
  assert.strictEqual(find(host, 'result-card').length, 2);
  assert.strictEqual(find(host, 'result-section--advice').length, 1);
  const text = textOf(host);
  for (const expected of ['帶著好奇出發。', '留意能量分散。', '先信任直覺，再聚焦行動。', '今天只選一件最重要的事。', '保持彈性。']) {
    assert.ok(text.includes(expected), '應完整呈現：' + expected);
  }
  assert.ok(host.children[host.children.length - 1]._classes.has('result-section--advice'), '行動建議應排在最後');
});

ok('AI 文字中的 HTML 只會成為文字，不會被解析成元素', () => {
  const payload = '<img src=x onerror=alert(1)>';
  const parsed = { 逐張解釋: { '愚者（正）': payload }, 整體脈絡: '<script>bad()</script>' };
  const host = makeEl('div');
  View.render(host, JSON.stringify(parsed), parsed, 'interpret');
  assert.ok(textOf(host).includes(payload));
  assert.ok(textOf(host).includes('<script>bad()</script>'));
  assert.strictEqual(find(host, 'img').length, 0);
  assert.strictEqual(find(host, 'script').length, 0);
});

ok('深度解牌可辨識，並顯示逐點與整體深度解析', () => {
  const parsed = {
    逐點解牌: { '愚者（正）': '更深一層的信任。' },
    整體深度解牌: '整棵樹指向扎根。',
    行動建議: '把直覺寫下來。'
  };
  assert.strictEqual(View.detectKind(parsed), 'deep');
  const host = makeEl('div');
  View.render(host, JSON.stringify(parsed), parsed, 'deep');
  assert.ok(host._classes.has('result-view--deep'));
  assert.strictEqual(find(host, 'result-card').length, 1);
  assert.ok(textOf(host).includes('整棵樹指向扎根。'));
});

ok('逐張解釋純文字會拆成卡片清單', () => {
  const raw = Core.buildByCardText([
    { label: '愚者（正）', interp: '新的開始。' },
    { label: '月亮（逆）', interp: '迷霧正在散去。' }
  ]);
  const host = makeEl('div');
  View.render(host, raw, null, 'bycard');
  assert.ok(host._classes.has('result-view--bycard'));
  assert.strictEqual(find(host, 'result-card').length, 2);
  assert.ok(textOf(host).includes('迷霧正在散去。'));
});

ok('總結純文字會排成標題、段落與項目清單', () => {
  const raw = '1. 整體結論\n先穩住腳步，再往前。\n\n2. 發展脈絡\n- 第一層：混亂\n- 深層：釐清\n\n3. 行動指引\n**今天**先休息。';
  const host = makeEl('div');
  View.render(host, raw, null, 'summary');
  assert.ok(host._classes.has('result-view--summary'));
  assert.strictEqual(find(host, 'result-section-heading--minor').length, 3);
  assert.strictEqual(find(host, 'result-list-item').length, 2);
  const text = textOf(host);
  assert.ok(text.includes('今天先休息。'), 'Markdown 粗體標記應被清掉，只留文字');
  assert.ok(!text.includes('**'));
});

ok('無法辨識的 JSON 會完整退回原文，不遺失內容', () => {
  const raw = '{"mystery": 42}';
  const host = makeEl('div');
  View.render(host, raw, { mystery: 42 }, 'interpret');
  assert.ok(host._classes.has('result-view--raw'));
  assert.strictEqual(host.textContent, raw);
});

ok('載入中、錯誤與清除狀態會正確切換', () => {
  const host = makeEl('div');
  View.setLoading(host, '正在聆聽牌意…');
  assert.ok(hasClass(host, 'is-loading'));
  assert.strictEqual(host.hidden, false);
  assert.strictEqual(host.textContent, '正在聆聽牌意…');
  View.setError(host, '解牌失敗：HTTP 500');
  assert.ok(hasClass(host, 'is-error'));
  assert.ok(!hasClass(host, 'is-loading'));
  assert.strictEqual(host.textContent, '解牌失敗：HTTP 500');
  View.clearView(host);
  assert.strictEqual(host.hidden, true);
  assert.strictEqual(host.textContent, '');
  assert.strictEqual(host.children.length, 0);
});

console.log(`\nall ${passed} checks passed`);
