'use strict';

// 歷史記錄儲存層
//
// 目標：每一次「保存」都必須完整寫入，且不可被不完整的資料覆蓋。
// 作法：
//   1. 所有寫入都經過同一條佇列（serialize），避免 read-modify-write 競態。
//   2. 先在記憶體完成合併，再原子寫入（暫存檔 + rename），避免寫到一半損毀。
//   3. 合併採「不完整資料不覆蓋完整資料」原則：空的字串／空的牌陣一律視為
//      「本次沒有這項結果」，保留原有內容；要清空必須明確送出欄位。
//   4. 寫入失敗會保留記憶體中的最新狀態並拋出錯誤，由呼叫端（renderer）
//      得知失敗並重試，不會默默失敗。

const fs = require('fs');
const path = require('path');

function isEmptyValue(value) {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

// closing 由「結束占卜」明確送出，允許清空；summary 則在沒有內容時保留既有總結，
// 避免「結束占卜時沒有勾選生成總結」把先前已保存的總結清掉。
const EXPLICIT_KEYS = ['closing'];

// 將來源記錄合併進既有記錄：不完整的欄位不回寫
function mergeRecord(prev, incoming) {
  const out = { ...(prev || {}) };
  for (const key of Object.keys(incoming || {})) {
    const value = incoming[key];
    if (key === 'spread') {
      // 牌陣以「最後一次保存的牌桌」為準（抽牌、刪牌都會改變牌陣）。
      // 單張牌的解析若在牌陣中變成空的，讀取時仍可由記錄上的完整解牌原文
      // （interpretation / interpretationJson）重新對應回來，因此不會遺失。
      if (!value || !Array.isArray(value.nodes) || value.nodes.length === 0) continue;
      out.spread = { ...(prev && prev.spread ? prev.spread : {}), ...value };
      continue;
    }
    if (!EXPLICIT_KEYS.includes(key) && isEmptyValue(value) && !isEmptyValue(out[key])) continue;
    out[key] = value;
  }
  return out;
}

// 建立歷史記錄儲存體（可注入檔案路徑，方便測試）
function createHistoryStore(options) {
  const opts = options || {};
  const filePath = opts.filePath || '';
  const tmpPath = filePath + '.tmp';
  const maxAttempts = opts.maxAttempts || 5;

  let cache = null;
  let queue = Promise.resolve();

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function load() {
    if (cache) return cache;
    if (!filePath) {
      cache = [];
      return cache;
    }
    cache = readFile();
    return cache;
  }

  function readFile() {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  async function writeFileAtomic(records) {
    const json = JSON.stringify(records, null, 2);
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        fs.writeFileSync(tmpPath, json, 'utf8');
        fs.renameSync(tmpPath, filePath);
        return;
      } catch (e) {
        lastError = e;
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) { /* 忽略清理失敗 */ }
        // 檔案被防毒或索引服務短暫鎖住時，等一下再試
        await sleep(30 * (attempt + 1));
      }
    }
    throw lastError || new Error('寫入歷史記錄失敗');
  }

  // 佇列化：同一時間只有一個寫入動作，確保順序與完整性
  function enqueue(mutator) {
    const run = queue.then(
      () => Promise.resolve().then(mutator),
      () => Promise.resolve().then(mutator)
    );
    // 佇列本身永不斷掉，錯誤由呼叫端的 promise 承接
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  function getAll() {
    return load();
  }

  // 依 roundId upsert；同時依 newest-wins 原則合併
  function save(entry) {
    const incoming = entry || {};
    return enqueue(async () => {
      const records = load();
      const roundId = typeof incoming.roundId === 'string' && incoming.roundId
        ? incoming.roundId
        : null;
      const idx = roundId
        ? records.findIndex((r) => r && r.roundId === roundId)
        : -1;
      let item;
      if (idx >= 0) {
        item = mergeRecord(records[idx], incoming);
      } else {
        const fresh = { roundId: roundId || `${Date.now()}-${records.length}` };
        item = mergeRecord(fresh, incoming);
      }
      item.timestamp = new Date().toISOString();
      const next = records.slice();
      if (idx >= 0) next[idx] = item;
      else next.push(item);
      // 先寫入成功才更新記憶體狀態，失敗時保留原狀以便重試
      await writeFileAtomic(next);
      cache = next;
      return item;
    });
  }

  function updateInterpretation(payload) {
    const p = payload || {};
    return enqueue(async () => {
      const records = load();
      const roundId = typeof p.roundId === 'string' && p.roundId ? p.roundId : null;
      const target = roundId
        ? findLastIndex(records, (r) => r && r.roundId === roundId)
        : findLastIndex(records, (r) => r && r.cards === p.cards && !r.interpretation);
      if (target < 0) return false;
      const next = records.slice();
      next[target] = { ...next[target], interpretation: p.interpretation };
      await writeFileAtomic(next);
      cache = next;
      return true;
    });
  }

  function updateCards(payload) {
    const p = payload || {};
    return enqueue(async () => {
      const records = load();
      const roundId = typeof p.roundId === 'string' && p.roundId ? p.roundId : null;
      if (!roundId) return false;
      const target = findLastIndex(records, (r) => r && r.roundId === roundId);
      if (target < 0) return false;
      const next = records.slice();
      next[target] = mergeRecord(next[target], { cards: p.cards });
      await writeFileAtomic(next);
      cache = next;
      return true;
    });
  }

  function add(entry) {
    const e = entry || {};
    return enqueue(async () => {
      const records = load();
      const item = {
        timestamp: e.timestamp || new Date().toISOString(),
        roundId: e.roundId || '',
        cards: e.cards || '',
        interpretation: e.interpretation || ''
      };
      const next = records.concat([item]);
      await writeFileAtomic(next);
      cache = next;
      return item;
    });
  }

  function flush() {
    return queue;
  }

  return { getAll, save, add, updateInterpretation, updateCards, flush };
}

function findLastIndex(list, predicate) {
  for (let i = list.length - 1; i >= 0; i--) {
    if (predicate(list[i], i)) return i;
  }
  return -1;
}

module.exports = { createHistoryStore, mergeRecord, isEmptyValue };
