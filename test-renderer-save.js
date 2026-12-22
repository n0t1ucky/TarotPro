'use strict';

// 以 DOM stub 載入 renderer.js，驗證「保存」流程的行為：
//   * 按【保存】之後，較早排隊的自動保存不會再把完整結果蓋掉
//   * 自動保存失敗會重試，最後一次保存一定成功
//   * 保存按鈕會回報真正的最終結果
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

// ---- DOM stub ----
function makeEl(id) {
  const el = {
    id,
    tagName: String(id).toUpperCase(),
    value: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    disabled: false,
    readOnly: false,
    scrollLeft: 0,
    scrollTop: 0,
    clientWidth: 800,
    clientHeight: 600,
    children: [],
    attributes: {},
    style: {
      transform: '',
      zoom: '',
      left: '',
      top: '',
      setProperty() {},
      removeProperty() {}
    },
    dataset: {},
    classList: {
      _set: new Set(),
      add(...c) { c.forEach((x) => this._set.add(x)); },
      remove(...c) { c.forEach((x) => this._set.delete(x)); },
      toggle(c, force) {
        const on = force === undefined ? !this._set.has(c) : !!force;
        if (on) this._set.add(c); else this._set.delete(c);
        return on;
      },
      contains(c) { return this._set.has(c); }
    },
    addEventListener() {},
    removeEventListener() {},
    appendChild(child) { this.children.push(child); return child; },
    removeChild(child) { this.children = this.children.filter((c) => c !== child); return child; },
    replaceChildren(...nodes) { this.children = nodes.slice(); this.textContent = ''; },
    remove() {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; },
    querySelector() { return makeEl('child'); },
    querySelectorAll() { return []; },
    closest() { return null; },
    focus() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; },
    click() {}
  };
  return el;
}

const elements = new Map();
const getEl = (id) => {
  if (!elements.has(id)) elements.set(id, makeEl(id));
  return elements.get(id);
};

const documentStub = {
  getElementById: (id) => getEl(id),
  createElement: (tag) => makeEl(tag),
  createElementNS: (_ns, tag) => makeEl(tag),
  createDocumentFragment: () => makeEl('fragment'),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  body: makeEl('body'),
  documentElement: makeEl('html')
};

const localStorageStub = {
  _data: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._data, k) ? this._data[k] : null; },
  setItem(k, v) { this._data[k] = String(v); },
  removeItem(k) { delete this._data[k]; }
};

// ---- 假的 API：可控制失敗次數與保存內容 ----
const api = {
  saved: [],
  failNext: 0,
  failAlways: false,
  themeRefreshHandler: null,
  onThemeRefresh(cb) { this.themeRefreshHandler = cb; },
  openPopup() { return Promise.resolve(true); },
  minimizeWindow() {},
  showToast() {},
  interpretLogAdd() { return Promise.resolve(true); },
  historyGetAll() { return Promise.resolve([]); },
  historySave(payload) {
    if (this.failAlways) return Promise.reject(new Error('磁碟寫入失敗'));
    if (this.failNext > 0) {
      this.failNext--;
      return Promise.reject(new Error('磁碟寫入失敗'));
    }
    this.saved.push(JSON.parse(JSON.stringify(payload)));
    return Promise.resolve({ ok: true, record: payload });
  }
};

const sandbox = {
  document: documentStub,
  localStorage: localStorageStub,
  window: {
    api,
    innerWidth: 800,
    innerHeight: 600,
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    location: { reload() {} }
  },
  navigator: { userAgent: 'node' },
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  requestAnimationFrame: (cb) => setTimeout(cb, 0),
  cancelAnimationFrame: clearTimeout,
  fetch: () => Promise.reject(new Error('no network in test')),
  console,
  Promise,
  JSON,
  Math,
  Date,
  Number,
  String,
  Object,
  Array,
  Set,
  Map,
  Error,
  RegExp,
  Boolean,
  isNaN,
  parseInt,
  parseFloat
};
sandbox.globalThis = sandbox;
sandbox.self = sandbox;

const source = fs.readFileSync(path.join(__dirname, 'lib', 'tarot-core.js'), 'utf8') + '\n'
  + fs.readFileSync(path.join(__dirname, 'lib', 'result-view.js'), 'utf8') + '\n'
  + fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8')
  + '\n;globalThis.__test = { saveSpread, buildSavePayload, startNewRound, insertNode, onSave, applyStoredInterpretations, loadRecord, renderTree, removeNode, lookupPerCard, perCardObject, nodes, roots, cardEls, lineEls, '
  + 'normalizeCardName, '
  + 'setInterpret: (raw, json) => { lastInterpretRaw = raw; lastInterpretJson = json; lastInterpretedAt = new Date().toISOString(); }, '
  + 'state: () => ({ roundId, lastInterpretRaw, lastDeepRaw, lastSavedSignature, lastSaveOk }) };\n';

vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: 'renderer.js' });
const T = sandbox.__test;

async function main() {
  let passed = 0;
  const ok = async (name, fn) => { await fn(); passed++; console.log('  ✓ ' + name); };
  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 5));

  ok('renderer.js 可在 stub 環境下載入並初始化', () => {
    assert.ok(T, '測試掛勾應存在');
    assert.ok(T.state().roundId, '應已開始一輪');
  });

  await ok('保存會送出完整快照（牌陣＋問題＋祈求對象）', async () => {
    api.saved.length = 0;
    getEl('question-input').value = '我的問題';
    getEl('deity-input').value = '祈求對象';
    T.insertNode({ idx: 1, token: '1-魔術師+', label: '魔術師（正）' }, null, '已抽出');
    await T.saveSpread(true);
    const last = api.saved[api.saved.length - 1];
    assert.strictEqual(last.question, '我的問題');
    assert.strictEqual(last.deityName, '祈求對象');
    assert.strictEqual(last.spread.nodes.length >= 1, true);
  });

  await ok('按【保存】後，較早的自動保存不會蓋掉完整解牌結果', async () => {
    api.saved.length = 0;
    // 模擬：解牌完成（有解牌原文）→ 自動保存 → 立刻按【保存】
    T.insertNode({ idx: 2, token: '2-女祭司+', label: '女祭司（正）' }, null, '已抽出');
    T.nodes[0].interp = '第一張的解釋';
    // 手動塞入解牌狀態（模擬 interpret() 完成後的狀態）
    T.setInterpret('完整解牌原文', { 逐張解釋: { '魔術師（正）': '第一張的解釋' } });
    const auto = T.saveSpread(false);
    const manual = T.saveSpread(true);
    await Promise.all([auto, manual]);
    await tick(10);
    // 最後寫入磁碟的內容必須含有解牌結果
    const last = api.saved.slice().pop();
    assert.ok(last.interpretation, '最後一次寫入必須包含解牌原文');
    assert.strictEqual(last.interpretation, '完整解牌原文');
    const rec = api.saved[api.saved.length - 1];
    assert.strictEqual(rec.spread.nodes.some((n) => n.interp === '第一張的解釋'), true, '逐張解析必須一起寫入');
  });

  await ok('自動保存失敗後會自動重試並成功', async () => {
    api.saved.length = 0;
    api.failNext = 2; // 前兩次（含重試）失敗
    T.insertNode({ idx: 3, token: '3-皇后+', label: '皇后（正）' }, null, '已抽出');
    const res = await T.saveSpread(false);
    assert.strictEqual(res.ok, true, '自動重試後應成功');
    assert.ok(api.saved.length >= 1);
  });

  await ok('保存失敗時手動保存會回報失敗', async () => {
    api.failAlways = true;
    const res = await T.saveSpread(true);
    api.failAlways = false;
    assert.strictEqual(res.ok, false);
    assert.ok(res.error, '應帶回錯誤訊息');
  });

  await ok('失敗後下一次保存會重試並補寫完整內容', async () => {
    api.saved.length = 0;
    api.failNext = 1;
    T.insertNode({ idx: 4, token: '4-皇帝+', label: '皇帝（正）' }, null, '已抽出');
    const first = T.saveSpread(false);
    const second = T.saveSpread(true);
    const [r1, r2] = await Promise.all([first, second]);
    assert.strictEqual(r2.ok, true, '第二次保存必須成功');
    const last = api.saved[api.saved.length - 1];
    assert.strictEqual(last.spread.nodes.length, T.nodes.length, '寫入的牌陣是最新且完整的');
  });

  await ok('沒有任何變更時重複保存不會重複寫入', async () => {
    await T.saveSpread(true);
    const before = api.saved.length;
    await T.saveSpread(false);
    await T.saveSpread(false);
    assert.strictEqual(api.saved.length, before, '內容未變時自動保存會略過');
  });

  await ok('重繪牌桌會重用卡片 DOM 與連線 path，只更新有變動的座標', async () => {
    const parent = T.nodes[0];
    const card = { idx: 5, token: '5-教皇+', label: '教皇（正）' };
    T.insertNode(card, parent.id, '已抽出');
    const child = T.nodes[T.nodes.length - 1];
    const parentEl = T.cardEls.get(parent.id);
    const childEl = T.cardEls.get(child.id);
    const line = T.lineEls.get(child.id);
    assert.ok(parentEl && childEl, '卡片應建立 DOM');
    assert.ok(line, '子節點應建立連線 path');
    const dBefore = line.getAttribute('d');
    const countBefore = T.cardEls.size;
    T.nodes[0].x += 7;
    T.renderTree();
    T.renderTree();
    assert.strictEqual(T.cardEls.size, countBefore, '重繪不應增加卡片元素');
    assert.strictEqual(T.cardEls.get(parent.id), parentEl, '父卡片 DOM 應被重用');
    assert.strictEqual(T.cardEls.get(child.id), childEl, '子卡片 DOM 應被重用');
    assert.strictEqual(T.lineEls.get(child.id), line, '連線 path 應被重用');
    assert.notStrictEqual(line.getAttribute('d'), dBefore, '父節點移動後連線 d 應更新');
    await T.saveSpread(true);
  });

  await ok('載入歷史時可從完整解牌原文補回逐張解析（簡體欄位名亦可）', () => {
    // 模擬 AI 用簡體欄位名稱回覆、逐張欄位是空的舊記錄
    const record = {
      roundId: 'R-old',
      cards: '1-魔術師+, 2-女祭司+',
      spread: { nodes: [
        { id: 1, idx: 1, token: '1-魔術師+', label: '魔術師（正）', depth: 0, parentId: null, x: 0, y: 0, interp: '', question: '', deepInterp: '' },
        { id: 2, idx: 2, token: '2-女祭司+', label: '女祭司（正）', depth: 0, parentId: null, x: 0, y: 0, interp: '', question: '', deepInterp: '' }
      ] },
      interpretation: 'AI 原文',
      interpretationJson: { 逐张解释: { '魔术师（正）': '魔术师的解析', '女祭司（正）': '女祭司的解析' } },
      deepInterpretationRaw: '深度原文',
      deepInterpretationJson: { 逐点解牌: { '魔术师（正）': '魔术师深度' } },
      completed: true
    };
    T.loadRecord(record);
    const map = T.perCardObject(record.interpretationJson);
    assert.ok(map, '應能辨識簡體欄位名稱');
    const nodes = T.nodes.filter((n) => n.depth === 0);
    assert.strictEqual(nodes[0].interp, '魔术师的解析', '逐張解析應被補回');
    assert.strictEqual(nodes[1].interp, '女祭司的解析');
    assert.strictEqual(nodes[0].deepInterp, '魔术师深度', '深度解牌也應補回');
  });

  console.log(`\nall ${passed} checks passed`);
}

main().catch((e) => {
  console.error('FAILED:', e && e.stack ? e.stack : e);
  process.exit(1);
});
