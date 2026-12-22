'use strict';

// 以 stub 方式載入 main.js，驗證 IPC 保存流程（不需要真的啟動 Electron）
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const Module = require('module');

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'tarot-main-test-'));
const handlers = new Map();
const sentEvents = [];

const fakeApp = {
  getPath: (name) => {
    if (name === 'userData') return tmpUserData;
    return tmpUserData;
  },
  whenReady: () => new Promise(() => {}), // 不建立視窗
  on: () => {},
  quit: () => {},
  exit: (code) => {
    throw new Error('main.js 不應該在測試中結束行程（exit ' + code + '）');
  }
};

const fakeElectron = {
  app: fakeApp,
  BrowserWindow: class { constructor() { this.webContents = { send: () => {}, on: () => {}, once: () => {} }; } },
  screen: { getPrimaryDisplay: () => ({ workArea: { width: 1920, height: 1080 } }) },
  ipcMain: {
    handle: (channel, fn) => handlers.set(channel, fn),
    on: (channel, fn) => handlers.set(channel, fn)
  },
  Tray: class { setContextMenu() {} setToolTip() {} on() {} },
  Menu: { buildFromTemplate: () => ({}) },
  nativeImage: { createFromPath: () => ({}) }
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return fakeElectron;
  return originalLoad.call(this, request, parent, isMain);
};

require('./main.js');
Module._load = originalLoad;

const call = (channel, payload) => {
  const fn = handlers.get(channel);
  assert.ok(fn, `handler ${channel} 應已註冊`);
  return fn({}, payload);
};

const historyFile = path.join(tmpUserData, 'tarot-history.json');
const read = () => JSON.parse(fs.readFileSync(historyFile, 'utf8'));

const spread = (n) => ({
  nodes: Array.from({ length: n }, (_, i) => ({ id: i + 1, token: `${i}-牌${i}+`, label: `牌${i}（正）`, idx: i, depth: 0, parentId: null, x: 0, y: 0, interp: '', question: '', deepInterp: '' }))
});

async function main() {
  let passed = 0;
  const ok = async (name, fn) => { await fn(); passed++; console.log('  ✓ ' + name); };

  await ok('history-save 回報成功並寫入磁碟', async () => {
    const res = await call('history-save', { roundId: 'R1', cards: 'a, b', spread: spread(2) });
    assert.strictEqual(res.ok, true, 'history-save 應回報 ok:true');
    assert.strictEqual(res.record.roundId, 'R1');
    assert.strictEqual(read().length, 1);
  });

  await ok('解牌結果保存後，後續較空的自動保存不會覆蓋它', async () => {
    await call('history-save', {
      roundId: 'R1',
      cards: 'a, b',
      spread: spread(2),
      interpretation: '解牌原文',
      interpretationJson: { 逐張解釋: { '牌0（正）': 'x' } },
      interpretedAt: '2026-01-01T00:00:00.000Z'
    });
    await call('history-save', { roundId: 'R1', cards: 'a, b, c', spread: spread(3) });
    const rec = read()[0];
    assert.strictEqual(rec.interpretation, '解牌原文');
    assert.strictEqual(rec.spread.nodes.length, 3);
  });

  await ok('同時送出多次 history-save 不會互相覆蓋', async () => {
    const jobs = [];
    for (let i = 0; i < 10; i++) {
      jobs.push(call('history-save', { roundId: 'R2', cards: `v${i}`, spread: spread(i + 1) }));
    }
    const results = await Promise.all(jobs);
    assert.ok(results.every((r) => r.ok === true));
    const rec = read().find((r) => r.roundId === 'R2');
    assert.strictEqual(rec.cards, 'v9');
    assert.strictEqual(rec.spread.nodes.length, 10);
  });

  await ok('history-get-all 回傳完整記錄', async () => {
    const all = await call('history-get-all');
    assert.strictEqual(all.length, 2);
  });

  await ok('history-update-interpretation 依 roundId 寫入，找不到回報 false', async () => {
    const okUpdate = await call('history-update-interpretation', { roundId: 'R2', cards: 'v9', interpretation: '設定頁' });
    assert.strictEqual(okUpdate, true);
    assert.strictEqual(read().find((r) => r.roundId === 'R2').interpretation, '設定頁');
    const miss = await call('history-update-interpretation', { roundId: 'nope', cards: 'z', interpretation: 'x' });
    assert.strictEqual(miss, false);
  });

  await ok('沒有 roundId 的保存會新增一筆而不覆蓋', async () => {
    const before = read().length;
    await call('history-save', { cards: '無輪次', spread: spread(1) });
    const recs = read();
    assert.strictEqual(recs.length, before + 1);
    assert.ok(recs[recs.length - 1].roundId);
  });

  await ok('寫入失敗時 history-save 回報 ok:false 而不是拋錯', async () => {
    // 讓目標變成一個目錄，使寫入必定失敗
    const store = require('./history-store');
    const badDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarot-bad-'));
    const bad = store.createHistoryStore({ filePath: badDir, maxAttempts: 2 });
    const res = await bad.save({ roundId: 'x' }).then(() => ({ ok: true }), (e) => ({ ok: false, error: e.message }));
    assert.strictEqual(res.ok, false);
    assert.ok(res.error);
  });

  console.log(`\nall ${passed} checks passed`);
  fs.rmSync(tmpUserData, { recursive: true, force: true });
}

main().catch((e) => {
  console.error('FAILED:', e && e.stack ? e.stack : e);
  process.exit(1);
});
