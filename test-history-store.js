'use strict';

// 驗證歷史記錄保存流程：序列化、原子寫入、不完整資料不覆蓋完整資料
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { createHistoryStore, mergeRecord } = require('./history-store');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarot-store-test-'));
const file = path.join(dir, 'tarot-history.json');
const store = createHistoryStore({ filePath: file });

const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log('  ✓ ' + name);
}

const spread = (count, withInterp) => ({
  nodes: Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    idx: i,
    token: `${i}-牌${i}+`,
    label: `牌${i}（正）`,
    depth: 0,
    parentId: null,
    x: 0,
    y: 0,
    interp: withInterp ? `牌${i}的解釋` : '',
    question: '',
    deepInterp: ''
  }))
});

async function main() {
  console.log('createHistoryStore / mergeRecord');

  ok('空的／不完整的欄位不會覆蓋既有內容', () => {
    const prev = {
      roundId: 'r1',
      cards: 'a, b',
      interpretation: '完整解牌',
      interpretationJson: { 逐張解釋: { a: 'x' } },
      spread: { nodes: [{ id: 1, interp: 'x' }] },
      summary: '總結'
    };
    const merged = mergeRecord(prev, {
      roundId: 'r1',
      cards: 'a, b',
      interpretation: '',
      interpretationJson: null,
      spread: { nodes: [] },
      summary: ''
    });
    assert.strictEqual(merged.interpretation, '完整解牌');
    assert.deepStrictEqual(merged.interpretationJson, { 逐張解釋: { a: 'x' } });
    assert.strictEqual(merged.spread.nodes.length, 1);
    assert.strictEqual(merged.summary, '總結');
  });

  ok('新資料會覆蓋舊資料', () => {
    const merged = mergeRecord({ interpretation: '舊' }, { interpretation: '新' });
    assert.strictEqual(merged.interpretation, '新');
  });

  ok('結束占卜時可清空結束語句', () => {
    // closing 由「結束占卜」明確送出，空字串即為最終值
    const merged = mergeRecord({ closing: '舊結束語' }, { closing: '' });
    assert.strictEqual(merged.closing, '');
  });

  ok('沒有生成總結時不會清掉已保存的總結', () => {
    const merged = mergeRecord({ summary: '既有總結' }, { completed: true, summary: '' });
    assert.strictEqual(merged.summary, '既有總結');
    assert.strictEqual(merged.completed, true);
  });

  console.log('儲存流程模擬');

  await (async () => {
    // 1. 抽牌的過程中連續保存（含尚未解牌的牌陣）
    for (let i = 1; i <= 6; i++) {
      await store.save({ roundId: 'round-A', cards: '牌0+, 牌1+', spread: spread(i, false) });
    }
    let recs = read();
    assert.strictEqual(recs.length, 1, '同一輪次只會有一筆記錄');
    assert.strictEqual(recs[0].spread.nodes.length, 6, '最後一次保存的牌陣完整寫入');
    ok('連續快速保存後，磁碟上是最新且完整的牌陣', () => {});
  })();

  await (async () => {
    // 2. 保存解牌結果
    await store.save({
      roundId: 'round-A',
      cards: '牌0+, 牌1+',
      spread: spread(6, true),
      interpretation: '完整解牌原文',
      interpretationJson: { 逐張解釋: { '牌0（正）': 'a' } },
      interpretedAt: '2026-01-01T00:00:00.000Z',
      question: '我的問題'
    });
    // 3. 之後又有一次「內容較少」的保存（例如抽牌觸發的自動保存）
    await store.save({ roundId: 'round-A', cards: '牌0+, 牌1+', spread: spread(7, false) });
    const rec = read()[0];
    assert.strictEqual(rec.interpretation, '完整解牌原文', '解牌原文不應被清空');
    assert.deepStrictEqual(rec.interpretationJson, { 逐張解釋: { '牌0（正）': 'a' } });
    assert.strictEqual(rec.question, '我的問題', '占卜問題不應被清空');
    assert.strictEqual(rec.spread.nodes.length, 7, '牌陣仍會更新（以最後一次保存的牌桌為準）');
    ok('後續較不完整的保存不會蓋掉已保存的解牌結果', () => {});
  })();

  await (async () => {
    // 4. 深度解牌 + 結束總結
    await store.save({
      roundId: 'round-A',
      deepInterpretationRaw: '深度解牌原文',
      deepInterpretationJson: { 逐點解牌: { '牌0（正）': 'd' } },
      deepInterpretedAt: '2026-01-01T01:00:00.000Z'
    });
    await store.save({
      roundId: 'round-A',
      completed: true,
      completedAt: '2026-01-01T02:00:00.000Z',
      closing: '結束語',
      summary: '最終總結'
    });
    const rec = read()[0];
    assert.strictEqual(rec.interpretation, '完整解牌原文');
    assert.strictEqual(rec.deepInterpretationRaw, '深度解牌原文');
    assert.strictEqual(rec.summary, '最終總結');
    assert.strictEqual(rec.completed, true);
    assert.strictEqual(rec.closing, '結束語');
    ok('解牌、深度解牌、總結全部保留在同一筆記錄中', () => {});
  })();

  await (async () => {
    // 5. 併發保存：全部同時丟出去，結果必須包含最後一次的內容
    const jobs = [];
    for (let i = 0; i < 12; i++) {
      jobs.push(store.save({ roundId: 'round-B', cards: `v${i}`, spread: spread(i + 1, i % 2 === 0) }));
    }
    await Promise.all(jobs);
    const recs = read();
    const rec = recs.find((r) => r.roundId === 'round-B');
    assert.ok(rec, '併發保存後記錄存在');
    assert.strictEqual(rec.cards, 'v11');
    assert.strictEqual(rec.spread.nodes.length, 12);
    assert.strictEqual(recs.length, 2, '不同輪次各自一筆');
    ok('同時送出的多次保存不會互相覆蓋（序列化生效）', () => {});
  })();

  await (async () => {
    // 6. roundId 缺漏時不可誤蓋其他記錄
    const before = read().length;
    await store.save({ cards: '無輪次', spread: spread(1, false) });
    const recs = read();
    assert.strictEqual(recs.length, before + 1, '缺漏 roundId 會新增一筆而不是覆蓋');
    assert.ok(recs[recs.length - 1].roundId, '會補上一個唯一 roundId');
    ok('缺漏 roundId 的保存不會覆蓋既有記錄', () => {});
  })();

  await (async () => {
    // 7. 更新解讀（設定頁）：依 roundId 精準寫入
    const okUpdate = await store.updateInterpretation({
      roundId: 'round-B',
      cards: 'v11',
      interpretation: '設定頁解讀'
    });
    assert.strictEqual(okUpdate, true);
    assert.strictEqual(read().find((r) => r.roundId === 'round-B').interpretation, '設定頁解讀');
    const miss = await store.updateInterpretation({ roundId: 'not-exist', cards: 'x', interpretation: 'y' });
    assert.strictEqual(miss, false, '找不到記錄時要回報失敗而不是假裝成功');
    ok('設定頁依 roundId 寫入解讀，找不到時回報失敗', () => {});
  })();

  await (async () => {
    // 8. 寫入失敗時會保留狀態並可重試
    const bad = createHistoryStore({ filePath: path.join(dir, 'no-such-dir', 'x.json'), maxAttempts: 2 });
    let failed = false;
    try {
      await bad.save({ roundId: 'z', cards: 'x' });
    } catch (e) {
      failed = true;
    }
    assert.strictEqual(failed, true, '寫入失敗必須拋出錯誤讓呼叫端知道');
    ok('寫入失敗會回報錯誤（不再默默失敗）', () => {});
  })();

  await (async () => {
    // 9. 損毀的檔案不會讓程式崩潰
    const broken = path.join(dir, 'broken.json');
    fs.writeFileSync(broken, '{ this is not json', 'utf8');
    const s = createHistoryStore({ filePath: broken });
    assert.deepStrictEqual(s.getAll(), []);
    await s.save({ roundId: 'k', cards: 'x' });
    assert.strictEqual(JSON.parse(fs.readFileSync(broken, 'utf8')).length, 1);
    ok('損毀的歷史檔可自動重置並繼續寫入', () => {});
  })();

  console.log(`\nall ${passed} checks passed`);
  fs.rmSync(dir, { recursive: true, force: true });
}

main().catch((e) => {
  console.error('FAILED:', e && e.stack ? e.stack : e);
  process.exit(1);
});
