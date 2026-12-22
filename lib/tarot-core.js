'use strict';

/*
 * TarotCore — 與畫面無關的塔羅牌資料與文字解析。
 * 這裡的行為刻意與舊版 renderer.js 保持一致，讓牌組、Prompt 對應與歷史紀錄相容。
 */
(function initTarotCore(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TarotCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createTarotCore() {
  const MAJOR_ARCANA = [
    '愚者', '魔術師', '女祭司', '皇后', '皇帝', '教皇', '戀人', '戰車',
    '力量', '隱者', '命運之輪', '正義', '倒吊人', '死神', '節制', '惡魔',
    '高塔', '星星', '月亮', '太陽', '審判', '世界'
  ];
  const MINOR_RANKS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '侍者', '騎士', '王后', '國王'];
  const MINOR_SUITS = ['權杖', '聖杯', '寶劍', '錢幣'];

  function buildDeck() {
    const deck = MAJOR_ARCANA.map((card, idx) => ({ idx, card }));
    let num = MAJOR_ARCANA.length;
    for (const suit of MINOR_SUITS) {
      for (const rank of MINOR_RANKS) {
        deck.push({ idx: num, card: `${suit}${rank}` });
        num++;
      }
    }
    return deck;
  }

  const FULL_DECK = buildDeck();

  const MAJOR_NAMES_EN = [
    'Fool', 'Magician', 'High_Priestess', 'Empress', 'Emperor', 'Hierophant',
    'Lovers', 'Chariot', 'Strength', 'Hermit', 'Wheel_of_Fortune', 'Justice',
    'Hanged_Man', 'Death', 'Temperance', 'Devil', 'Tower', 'Star', 'Moon',
    'Sun', 'Judgement', 'World'
  ];
  const MINOR_SUITS_EN = ['Wands', 'Cups', 'Swords', 'Pentacles'];
  const MINOR_RANK_TOKENS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', 'Page', 'Knight', 'Queen', 'King'];

  function cardImage(idx) {
    if (idx < MAJOR_ARCANA.length) {
      const nm = MAJOR_NAMES_EN[idx] || '';
      return `theme/classic/${String(idx).padStart(2, '0')}_${nm}.jpg`;
    }
    const local = idx - MAJOR_ARCANA.length;
    const suit = MINOR_SUITS_EN[Math.floor(local / MINOR_RANKS.length)] || 'Wands';
    const rank = MINOR_RANK_TOKENS[local % MINOR_RANKS.length] || '01';
    return `theme/classic/${suit}_${rank}.jpg`;
  }

  function parseToken(token) {
    const m = /^(\d+)-(.+)([+-])$/.exec(token);
    return m ? { idx: Number(m[1]), name: m[2], upright: m[3] === '+' } : null;
  }

  function cardLabel(token) {
    const p = parseToken(token);
    return p ? `${p.name}${p.upright ? '（正）' : '（逆）'}` : token;
  }

  function pickerHeader(idx) {
    if (idx < MAJOR_ARCANA.length) return '大阿卡那';
    return MINOR_SUITS[Math.floor((idx - MAJOR_ARCANA.length) / MINOR_RANKS.length)];
  }

  // 解析 AI 回傳的 JSON（容忍 Markdown 區塊或前後雜訊）
  function parseInterpretJson(raw) {
    if (!raw) return null;
    const text = String(raw).trim();
    let json = text;
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fence) json = fence[1].trim();
    const tryParse = (s) => {
      try { return JSON.parse(s); } catch (e) { return null; }
    };
    const obj = tryParse(json);
    if (obj) return obj;
    const start = json.indexOf('{');
    const end = json.lastIndexOf('}');
    if (start !== -1 && end > start) {
      const sliced = tryParse(json.slice(start, end + 1));
      if (sliced) return sliced;
    }
    return null;
  }

  // 取出「逐張解釋 / 逐张解释」等逐張欄位：即使 AI 用簡體字或改動欄位名稱，
  // 也要能把單張牌的解析拆出來保存（取不到時仍會保存完整原文）
  const PER_CARD_KEYS = ['逐張解釋', '逐张解释', '逐張解牌', '逐张解牌', '逐張詳解', '逐张详解'];
  const PER_NODE_KEYS = ['逐點解牌', '逐点解牌', '逐張解釋', '逐张解释'];

  function pickSubObject(parsed, keys) {
    if (!parsed || typeof parsed !== 'object') return null;
    for (const key of keys) {
      const value = parsed[key];
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    }
    // 欄位名稱被改寫時，找第一個「值都是字串」的物件欄位作為逐張對照表
    for (const key of Object.keys(parsed)) {
      const value = parsed[key];
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const vals = Object.values(value);
        if (vals.length > 0 && vals.every((v) => typeof v === 'string')) return value;
      }
    }
    return null;
  }

  function perCardObject(parsed) {
    return pickSubObject(parsed, PER_CARD_KEYS);
  }

  function perNodeObject(parsed) {
    return pickSubObject(parsed, PER_NODE_KEYS);
  }

  // 牌名正規化時統一的簡繁／異體字（只列出塔羅牌名會用到的字）
  const CARD_CHAR_MAP = {
    臺: '台', 圣: '圣', 聖: '圣', 宝: '宝', 寶: '宝', 剑: '剑', 劍: '剑',
    钱: '钱', 錢: '钱', 币: '币', 幣: '币', 权: '权', 權: '权', 杯: '杯', 盃: '杯',
    术: '术', 術: '术', 师: '师', 師: '师', 恋: '恋', 戀: '恋', 战: '战', 戰: '战',
    车: '车', 車: '车', 隐: '隐', 隱: '隐', 运: '运', 運: '运', 轮: '轮', 輪: '轮',
    义: '义', 義: '义', 节: '节', 節: '节', 恶: '恶', 惡: '恶', 阳: '阳', 陽: '阳',
    审: '审', 審: '审', 判: '判', 骑: '骑', 騎: '骑', 国: '国', 國: '国',
    后: '后', 後: '后', 里: '里', 裡: '里'
  };

  // 正規化牌名：去掉括號備註、空白與標點，並統一簡繁常見異體字
  function normalizeCardName(name) {
    if (!name) return '';
    return String(name)
      .replace(/[（(].*?[）)]/g, '')
      .replace(/[\s　·・,，、:：;；.。!！?？-]/g, '')
      .replace(/[\u3400-\u9fff]/g, (ch) => CARD_CHAR_MAP[ch] || ch)
      .replace(/[正逆位]/g, '')
      .trim();
  }

  function lookupPerCard(map, node) {
    if (!map || !node) return '';
    if (typeof map[node.label] === 'string') return map[node.label];
    const target = normalizeCardName(node.label);
    if (!target) return '';
    const keys = Object.keys(map);
    const exact = keys.find((k) => normalizeCardName(k) === target);
    if (exact) return map[exact];
    const partial = keys.find((k) => {
      const n = normalizeCardName(k);
      return n && (n.includes(target) || target.includes(n));
    });
    return partial ? map[partial] : '';
  }

  function buildByCardText(firstLayer) {
    const parts = firstLayer.map((n) => `${n.label}：${n.interp || '（尚未解牌）'}`);
    return parts.join('\n\n');
  }

  return {
    MAJOR_ARCANA,
    MINOR_RANKS,
    MINOR_SUITS,
    FULL_DECK,
    MAJOR_NAMES_EN,
    MINOR_SUITS_EN,
    MINOR_RANK_TOKENS,
    buildDeck,
    cardImage,
    parseToken,
    cardLabel,
    pickerHeader,
    parseInterpretJson,
    pickSubObject,
    perCardObject,
    perNodeObject,
    normalizeCardName,
    lookupPerCard,
    buildByCardText
  };
});
