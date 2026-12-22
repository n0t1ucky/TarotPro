'use strict';

/* ==========================================================================
   TarotPro v2 · Main renderer
   - keeps the original reading / saving / history contract intact
   - renders the board with cached DOM + cached SVG paths (no innerHTML rebuilds)
   - throttles dragging and resizing with requestAnimationFrame
   ========================================================================== */

const Core = globalThis.TarotCore;
const View = globalThis.TarotView || null;

const MAJOR_ARCANA = Core.MAJOR_ARCANA;
const MINOR_RANKS = Core.MINOR_RANKS;
const MINOR_SUITS = Core.MINOR_SUITS;
const FULL_DECK = Core.FULL_DECK;
const cardImage = Core.cardImage;
const parseToken = Core.parseToken;
const cardLabel = Core.cardLabel;
const pickerHeader = Core.pickerHeader;
const parseInterpretJson = Core.parseInterpretJson;
const perCardObject = Core.perCardObject;
const perNodeObject = Core.perNodeObject;
const normalizeCardName = Core.normalizeCardName;
const lookupPerCard = Core.lookupPerCard;
const buildByCardText = Core.buildByCardText;

// ---- DOM references ----
const statusEl = document.getElementById('status');
const btnOmen = document.getElementById('btn-omen');
const btnPick = document.getElementById('btn-pick');
const btnShuffle = document.getElementById('btn-shuffle');
const btnQuit = document.getElementById('btn-quit');
const btnMin = document.getElementById('btn-min');
const btnMove = document.getElementById('btn-move');
const btnSave = document.getElementById('btn-save');
const btnDeep = document.getElementById('btn-deep');
const btnLoad = document.getElementById('btn-load');
const btnEnd = document.getElementById('btn-end');
const questionInput = document.getElementById('question-input');
const deityInput = document.getElementById('deity-input');
const btnDeityLock = document.getElementById('btn-deity-lock');
const btnInterpret = document.getElementById('btn-interpret');
const resultEl = document.getElementById('interpret-result');
const deepResultEl = document.getElementById('deep-result');
const summaryResultEl = document.getElementById('summary-result');
const cardExplanationsEl = document.getElementById('card-explanations');
const canvasEl = document.getElementById('tree-canvas');
const contentEl = document.getElementById('tree-content');
const linesSvg = document.getElementById('tree-lines');
const treeLinksEl = document.getElementById('tree-links');
const cardTipEl = document.getElementById('card-tip');
const modalOverlayEl = document.getElementById('modal-overlay');
const modalTitleEl = document.getElementById('modal-title');
const modalBodyEl = document.getElementById('modal-body');
const modalCloseBtn = document.getElementById('modal-close');
const pickerOverlayEl = document.getElementById('picker-overlay');
const pickerGridEl = document.getElementById('picker-grid');
const pickerCloseBtn = document.getElementById('picker-close');
const boardEmptyEl = document.getElementById('board-empty');
const emptyDrawBtn = document.getElementById('empty-draw');
const readingDockEl = document.getElementById('reading-dock');
const readingTabs = Array.from((document.querySelectorAll && document.querySelectorAll('.reading-tab')) || []);
const readingModules = new Map();
if (readingDockEl && typeof readingDockEl.querySelectorAll === 'function') {
  readingDockEl.querySelectorAll('.module[data-module]').forEach((mod) => {
    const name = mod.dataset && mod.dataset.module;
    if (name) readingModules.set(name, mod);
  });
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const READING_NAMES = ['bycard', 'result', 'deep', 'summary'];
let activeReading = 'bycard';

// ---- Reading / round state (kept compatible with the original) ----
let lastByCardText = '';
let roundId = '';
let roundCompleted = false;
let lastInterpretRaw = '';
let lastInterpretJson = null;
let lastInterpretedAt = null;
let lastDeepRaw = '';
let lastDeepJson = null;
let lastDeepAt = null;
let lastClosing = '';
let lastSummaryRaw = '';
let lastCompletedAt = null;
// 本輪的占卜問題與祈求對象：保存時一併寫入，避免輸入框被清空後就遺失
let lastQuestionText = '';
let lastDeityName = '';

function showStatus(msg, isError) {
  statusEl.textContent = msg || '';
  statusEl.classList.toggle('error', !!isError);
  statusEl.classList.remove('omen');
  if (typeof statusEl.setAttribute === 'function') statusEl.setAttribute('title', msg || '');
  if (msg && typeof showToast === 'function') showToast(msg);
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function fmtTime(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function clearElement(el) {
  if (!el) return;
  if (typeof el.replaceChildren === 'function') el.replaceChildren();
  else el.textContent = '';
}

const nextFrame = (cb) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(cb, 16));
const cancelFrame = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id));

function prefersReducedMotion() {
  try {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (e) {
    return false;
  }
}

// ---- Theme ----
// 極簡：維持原始佈局與命名；經典：顯示卡面圖、名稱改為懸停顯示、選牌顯示縮圖
let theme = 'minimal';
function themeClassic() { return theme === 'classic'; }
function nodeW() { return themeClassic() ? 72 : 76; }
function nodeH() { return themeClassic() ? 120 : 104; }

// ---- Tree model ----
const H_GAP = 14;
const V_GAP = 48;
const ROOT_GAP = 24;
const MARGIN = 28;

// 相同深度的卡牌使用同一種顏色
const DEPTH_COLORS = [
  { border: 'rgba(150, 120, 220, 0.95)', text: '#c9b7f0' },
  { border: 'rgba(80, 180, 200, 0.95)', text: '#9fd8e6' },
  { border: 'rgba(240, 170, 60, 0.95)', text: '#f5d08f' },
  { border: 'rgba(240, 110, 140, 0.95)', text: '#f2b6c4' },
  { border: 'rgba(110, 200, 130, 0.95)', text: '#a9e0b8' }
];

let nextNodeId = 1;
const nodes = [];
const nodeById = new Map();
const drawnIdx = new Set();

// DOM caches — the board only touches nodes whose data actually changed.
const cardEls = new Map();
const lineEls = new Map();
const lineDByNode = new Map();
let layoutSize = { w: -1, h: -1 };

function childrenOf(id) {
  return nodes.filter((n) => n.parentId === id);
}

function roots() {
  return nodes.filter((n) => n.parentId === null);
}

function depthColor(depth) {
  return DEPTH_COLORS[depth % DEPTH_COLORS.length];
}

// 第一層卡牌上限（設置頁可調整，預設 6）
function rootLimit() {
  const v = parseInt(localStorage.getItem('spread.rootLimit') || '6', 10);
  return Number.isFinite(v) && v >= 1 ? v : 6;
}

// 是否為逆位牌（卡面圖旋轉 180°）
function cardReversed(node) {
  const p = parseToken(node.token);
  return p ? !p.upright : false;
}

// 從未抽出的牌中隨機取一張（洗牌前不重複）
function pickCard() {
  const available = FULL_DECK.filter((c) => !drawnIdx.has(c.idx));
  if (available.length === 0) return null;
  const c = available[Math.floor(Math.random() * available.length)];
  drawnIdx.add(c.idx);
  const upright = Math.random() < 0.5;
  const token = `${c.idx}-${c.card}${upright ? '+' : '-'}`;
  return { token, label: cardLabel(token), idx: c.idx };
}

// 樹狀自動佈局：根節點橫向（廣度），子節點縱向（深度）。
// 以由下往上的快取計算子樹寬度，維持原本的座標結果但避開重複遞迴。
function layoutTree() {
  const childMap = new Map();
  for (const n of nodes) childMap.set(n.id, []);
  for (const n of nodes) {
    if (n.parentId && childMap.has(n.parentId)) childMap.get(n.parentId).push(n);
  }
  const widthCache = new Map();
  function subtreeWidth(node) {
    if (widthCache.has(node.id)) return widthCache.get(node.id);
    const ch = childMap.get(node.id) || [];
    let w;
    if (ch.length === 0) {
      w = nodeW();
    } else {
      let total = 0;
      for (const c of ch) total += subtreeWidth(c) + H_GAP;
      w = total - H_GAP;
    }
    widthCache.set(node.id, w);
    return w;
  }
  function place(node, cx, depth) {
    node.x = Math.round(cx - nodeW() / 2);
    node.y = MARGIN + depth * (nodeH() + V_GAP);
    const ch = childMap.get(node.id) || [];
    if (ch.length === 0) return;
    const total = subtreeWidth(node);
    let x = cx - total / 2;
    for (const c of ch) {
      const w = subtreeWidth(c);
      place(c, x + w / 2, depth + 1);
      x += w + H_GAP;
    }
  }
  let offset = MARGIN;
  for (const root of roots()) {
    const w = subtreeWidth(root);
    place(root, offset + w / 2, 0);
    offset += w + ROOT_GAP;
  }
}

function contentSize() {
  let w = MARGIN;
  let h = MARGIN;
  for (const n of nodes) {
    w = Math.max(w, n.x + nodeW() + MARGIN);
    h = Math.max(h, n.y + nodeH() + MARGIN);
  }
  const cw = canvasEl.clientWidth || 0;
  const ch = canvasEl.clientHeight || 0;
  return { w: Math.max(w, cw), h: Math.max(h, ch) };
}

// ---- Board DOM & SVG rendering ----
function resetTreeElements() {
  for (const el of cardEls.values()) {
    if (el && typeof el.remove === 'function') el.remove();
  }
  cardEls.clear();
  for (const path of lineEls.values()) {
    if (path && typeof path.remove === 'function') path.remove();
  }
  lineEls.clear();
  lineDByNode.clear();
  clearElement(treeLinksEl);
  layoutSize = { w: -1, h: -1 };
}

function makeSvgElement(tag) {
  if (typeof document.createElementNS === 'function') return document.createElementNS(SVG_NS, tag);
  return document.createElement(tag);
}

function edgePath(parent, node) {
  const x1 = parent.x + nodeW() / 2;
  const y1 = parent.y + nodeH();
  const x2 = node.x + nodeW() / 2;
  const y2 = node.y;
  const midY = (y1 + y2) / 2;
  return `M${x1},${y1} V${midY} H${x2} V${y2}`;
}

// 只更新有變動的路徑；卡片拖曳時不再重建整張 SVG。
function updateLines() {
  const seen = new Set();
  for (const n of nodes) {
    if (!n.parentId) continue;
    const p = nodeById.get(n.parentId);
    if (!p) continue;
    seen.add(n.id);
    let path = lineEls.get(n.id);
    if (!path) {
      path = makeSvgElement('path');
      path.setAttribute('class', 'tree-link is-drawing');
      path.setAttribute('pathLength', '1');
      path.style.stroke = depthColor(n.depth).border;
      path.addEventListener('animationend', () => path.classList.remove('is-drawing'), { once: true });
      if (treeLinksEl) treeLinksEl.appendChild(path);
      lineEls.set(n.id, path);
    }
    const d = edgePath(p, n);
    if (lineDByNode.get(n.id) !== d) {
      path.setAttribute('d', d);
      lineDByNode.set(n.id, d);
    }
  }
  for (const [id, path] of lineEls) {
    if (seen.has(id)) continue;
    if (path && typeof path.remove === 'function') path.remove();
    lineEls.delete(id);
    lineDByNode.delete(id);
  }
}

function createCardElement(node) {
  const el = document.createElement('div');
  el.className = 'tree-card';
  el.dataset.id = String(node.id);

  // 經典主題：卡面圖（墊底），名稱懸停才顯示
  if (themeClassic()) {
    const face = document.createElement('img');
    face.className = 'card-face';
    face.alt = '';
    face.draggable = false;
    face.decoding = 'async';
    face.addEventListener('load', () => el.classList.add('face-ready'));
    face.addEventListener('error', () => el.classList.remove('face-ready'));
    face.src = cardImage(node.idx);
    el.appendChild(face);
    el.classList.add('with-face');
  }

  const name = document.createElement('div');
  name.className = 'card-name';
  const nameMain = document.createElement('span');
  nameMain.className = 'card-name-main';
  const nameOrient = document.createElement('span');
  nameOrient.className = 'card-orient';
  name.appendChild(nameMain);
  name.appendChild(nameOrient);
  el.appendChild(name);

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'card-add';
  add.title = '增加節點';
  add.setAttribute('aria-label', '增加節點');
  add.textContent = '+';
  add.addEventListener('pointerdown', (e) => e.stopPropagation());
  add.addEventListener('click', (e) => {
    e.stopPropagation();
    addNode(node.id);
  });

  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'card-del';
  del.title = '刪除';
  del.setAttribute('aria-label', '刪除卡牌');
  del.textContent = '✕';
  del.addEventListener('pointerdown', (e) => e.stopPropagation());
  del.addEventListener('click', (e) => {
    e.stopPropagation();
    removeNode(node.id);
  });

  el.appendChild(add);
  el.appendChild(del);

  // 子節點：懸停顯示「?」按鈕，可綁定想解析的問題
  if (node.depth > 0) {
    const q = document.createElement('button');
    q.type = 'button';
    q.className = 'card-q';
    q.title = '設定想解析的問題';
    q.setAttribute('aria-label', '設定想解析的問題');
    q.textContent = '?';
    q.addEventListener('pointerdown', (e) => e.stopPropagation());
    q.addEventListener('click', (e) => {
      e.stopPropagation();
      openQuestionModal(node);
    });
    el.appendChild(q);
  }

  el.addEventListener('pointerdown', (e) => startDrag(node, e));
  el.addEventListener('mouseenter', () => showCardTip(node));
  el.addEventListener('mouseleave', hideCardTip);
  el.addEventListener('animationend', (e) => {
    if (e.animationName === 'card-deal-in') el.classList.remove('is-entering');
  });
  return el;
}

function applyCardElement(el, node, isNew, enterOrder) {
  const transform = `translate3d(${node.x}px, ${node.y}px, 0)`;
  if (el.style.transform !== transform) el.style.transform = transform;
  const color = depthColor(node.depth);
  el.style.setProperty('--dc', color.border);
  el.style.setProperty('--depth-text', color.text);
  el.dataset.depth = String(node.depth);

  const nameEl = el.querySelector('.card-name');
  if (nameEl) {
    const parsedName = parseToken(node.token);
    const mainText = parsedName ? parsedName.name : node.label;
    const orientText = parsedName ? (parsedName.upright ? '（正）' : '（逆）') : '';
    const mainEl = el.querySelector('.card-name-main');
    const orientEl = el.querySelector('.card-orient');
    if (mainEl && mainEl.textContent !== mainText) mainEl.textContent = mainText;
    if (orientEl && orientEl.textContent !== orientText) orientEl.textContent = orientText;
  }

  if (themeClassic()) {
    const face = el.querySelector('.card-face');
    if (face) {
      const img = cardImage(node.idx);
      if (face.getAttribute('src') !== img) {
        el.classList.remove('face-ready');
        face.setAttribute('src', img);
      } else if (face.complete && face.naturalWidth > 0) {
        el.classList.add('face-ready');
      }
    }
  }
  // 經典主題：逆位牌旋轉 180°
  el.classList.toggle('reversed', themeClassic() && cardReversed(node));
  const qEl = el.querySelector('.card-q');
  if (qEl) qEl.classList.toggle('active', !!node.question);
  el.classList.toggle('interpreted', !!(node.interp || node.deepInterp));
  el.classList.toggle('locked', roundCompleted);

  if (isNew) {
    el.style.setProperty('--enter-order', String(Math.min(enterOrder, 7)));
    el.classList.add('is-entering');
  }
  if (typeof el.setAttribute === 'function') {
    el.setAttribute('aria-label', `${node.label}${node.question ? '，問題：' + node.question : ''}`);
  }
}

function refreshReadingBadges() {
  const has = {
    bycard: nodes.some((n) => !!n.interp),
    result: !!lastInterpretRaw,
    deep: !!lastDeepRaw,
    summary: !!lastSummaryRaw
  };
  for (const tab of readingTabs) {
    const name = tab.dataset && tab.dataset.reading;
    if (name) tab.classList.toggle('has-content', !!has[name]);
  }
}

function renderTree() {
  const { w, h } = contentSize();
  if (layoutSize.w !== w || layoutSize.h !== h) {
    contentEl.style.width = w + 'px';
    contentEl.style.height = h + 'px';
    linesSvg.setAttribute('width', String(w));
    linesSvg.setAttribute('height', String(h));
    layoutSize = { w, h };
  }

  updateLines();

  const seen = new Set();
  let enterOrder = 0;
  for (const n of nodes) {
    seen.add(n.id);
    let el = cardEls.get(n.id);
    let isNew = false;
    if (!el) {
      el = createCardElement(n);
      cardEls.set(n.id, el);
      contentEl.appendChild(el);
      isNew = true;
    }
    applyCardElement(el, n, isNew, enterOrder);
    if (isNew) enterOrder++;
  }
  for (const [id, el] of cardEls) {
    if (seen.has(id)) continue;
    if (el && typeof el.remove === 'function') el.remove();
    cardEls.delete(id);
  }
  for (const n of nodes) {
    // 佈局變動後，連接線可能因父節點移位而需要更新；updateLines 已在上面處理。
    if (n.parentId && !nodeById.has(n.parentId)) {
      const path = lineEls.get(n.id);
      if (path) path.remove();
      lineEls.delete(n.id);
      lineDByNode.delete(n.id);
    }
  }

  if (boardEmptyEl) boardEmptyEl.hidden = nodes.length > 0;
  refreshReadingBadges();
}

// ---- Card explanation tooltip ----
function showCardTip(node) {
  const text = node.deepInterp || node.interp;
  if (dragState || !text) {
    hideCardTip();
    return;
  }
  const { w } = contentSize();
  cardTipEl.textContent = text;
  const left = node.x + nodeW() + 10;
  const tipLeft = left + 280 > w ? node.x - 10 - 280 : left;
  cardTipEl.style.left = Math.max(4, tipLeft) + 'px';
  cardTipEl.style.top = Math.max(0, node.y + nodeH() / 2 - 24) + 'px';
  cardTipEl.hidden = false;
}

function hideCardTip() {
  cardTipEl.hidden = true;
  cardTipEl.textContent = '';
}

// ---- Dragging (rAF-throttled) ----
let dragState = null;

function applyDragPosition() {
  if (!dragState) return;
  dragState.rafId = 0;
  const n = dragState.node;
  const nx = Math.max(0, dragState.origX + (dragState.lastX - dragState.startX));
  const ny = Math.max(0, dragState.origY + (dragState.lastY - dragState.startY));
  if (n.x === nx && n.y === ny) return;
  n.x = nx;
  n.y = ny;
  const el = cardEls.get(n.id);
  if (el) el.style.transform = `translate3d(${nx}px, ${ny}px, 0)`;
  updateLines();
}

function startDrag(node, e) {
  if (roundCompleted || e.button !== 0) return;
  e.preventDefault();
  hideCardTip();
  dragState = {
    node,
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    origX: node.x,
    origY: node.y,
    lastX: e.clientX,
    lastY: e.clientY,
    rafId: 0
  };
  document.body.classList.add('dragging');
  const el = cardEls.get(node.id);
  if (el) {
    el.classList.add('is-dragging');
    if (typeof el.setPointerCapture === 'function' && e.pointerId !== undefined) {
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* 忽略捕獲失敗 */ }
    }
  }
}

function finishDrag() {
  if (!dragState) return;
  const n = dragState.node;
  if (dragState.rafId) {
    cancelFrame(dragState.rafId);
    dragState.rafId = 0;
  }
  applyDragPosition();
  const el = cardEls.get(n.id);
  if (el) el.classList.remove('is-dragging');
  dragState = null;
  document.body.classList.remove('dragging');
  renderTree();
}

document.addEventListener('pointermove', (e) => {
  if (!dragState) return;
  if (dragState.pointerId !== undefined && e.pointerId !== dragState.pointerId) return;
  dragState.lastX = e.clientX;
  dragState.lastY = e.clientY;
  if (!dragState.rafId) dragState.rafId = nextFrame(applyDragPosition);
});

document.addEventListener('pointerup', (e) => {
  if (!dragState) return;
  if (dragState.pointerId !== undefined && e.pointerId !== dragState.pointerId) return;
  finishDrag();
});

document.addEventListener('pointercancel', (e) => {
  if (!dragState) return;
  if (dragState.pointerId !== undefined && e.pointerId !== dragState.pointerId) return;
  finishDrag();
});

function revealNode(node) {
  const cw = canvasEl.clientWidth;
  const ch = canvasEl.clientHeight;
  if (!cw || !ch) return;
  const nx = node.x + nodeW() / 2;
  const ny = node.y + nodeH() / 2;
  let sx = canvasEl.scrollLeft;
  let sy = canvasEl.scrollTop;
  if (nx < sx + 28) sx = nx - 48;
  else if (nx > sx + cw - 28) sx = nx - cw + 48;
  if (ny < sy + 28) sy = ny - 48;
  else if (ny > sy + ch - 28) sy = ny - ch + 48;
  sx = Math.max(0, sx);
  sy = Math.max(0, sy);
  if (typeof canvasEl.scrollTo === 'function') {
    try {
      canvasEl.scrollTo({ left: sx, top: sy, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    } catch (e) {
      canvasEl.scrollLeft = sx;
      canvasEl.scrollTop = sy;
    }
  } else {
    canvasEl.scrollLeft = sx;
    canvasEl.scrollTop = sy;
  }
}

// ---- Generic modal ----
function showModal(title, bodyHtml, onMount) {
  modalTitleEl.textContent = title;
  modalBodyEl.innerHTML = bodyHtml;
  modalOverlayEl.hidden = false;
  if (modalBodyEl.scrollTop !== undefined) modalBodyEl.scrollTop = 0;
  if (onMount) onMount(modalBodyEl);
}

function closeModal() {
  modalOverlayEl.hidden = true;
  modalBodyEl.innerHTML = '';
  modalTitleEl.textContent = '';
}

// ---- Save ----
function spreadSnapshot() {
  return {
    nodes: nodes.map((n) => ({
      id: n.id,
      idx: n.idx,
      token: n.token,
      label: n.label,
      depth: n.depth,
      parentId: n.parentId,
      x: n.x,
      y: n.y,
      interp: n.interp || '',
      question: n.question || '',
      deepInterp: n.deepInterp || ''
    }))
  };
}

// 將目前牌陣與解牌結果（如有）寫入歷史；解牌後自動呼叫
//
// 保存規則是「這次占卜的完整快照」：牌陣、初始解牌（逐張＋整體）、深度解牌、
// 結束總結，以及祈求對象與占卜問題。只要目前這一輪有該項結果，就一定一起送出。
function buildSavePayload() {
  // 占卜問題／祈求對象：以本輪輸入為準；輸入被清空時沿用本輪先前已記錄的值
  const questionNow = questionInput.value.trim();
  if (questionNow) lastQuestionText = questionNow;
  const deityNow = deityInput.value.trim();
  if (deityNow) lastDeityName = deityNow;

  const payload = {
    roundId,
    cards: nodes.map((n) => n.token).join(', '),
    spread: spreadSnapshot(),
    question: lastQuestionText,
    deityName: lastDeityName
  };
  if (lastInterpretRaw) {
    payload.interpretation = lastInterpretRaw;
    payload.interpretationJson = lastInterpretJson;
    payload.interpretedAt = lastInterpretedAt;
  }
  if (lastDeepRaw) {
    payload.deepInterpretationRaw = lastDeepRaw;
    payload.deepInterpretationJson = lastDeepJson;
    payload.deepInterpretedAt = lastDeepAt;
  }
  if (roundCompleted) {
    payload.completed = true;
    payload.completedAt = lastCompletedAt || new Date().toISOString();
    payload.closing = lastClosing || '';
    payload.summary = lastSummaryRaw || '';
  }
  return payload;
}

// ---- 保存佇列 ----
// 所有保存都排進同一條佇列依序執行：
//   * 同一時間只有一個保存請求在跑，較早的請求不可能覆蓋後來的完整結果
//   * 手動保存（force）與自動保存都排隊執行，並在真正寫入的當下重新取快照，
//     所以最後寫進磁碟的一定是「這一輪目前為止最完整的解牌結果」
//   * 寫入失敗會自動重試，並把失敗回報給呼叫端（不再默默失敗）
//   * 前一次失敗時，下一次自動保存會重試，直到內容真的寫入磁碟
let saveChain = Promise.resolve({ ok: true });
let lastSaveOk = true;
let lastSaveError = '';
let lastSavedSignature = '';

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 目前牌桌的內容指紋：用來略過完全沒有變化的重複保存
function saveSignature(payload) {
  try {
    return JSON.stringify(payload || buildSavePayload());
  } catch (e) {
    return '';
  }
}

async function invokeHistorySave(payload, attempts) {
  let lastError = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await window.api.historySave(payload);
      // 主行程回報寫入失敗時，同樣進入重試
      if (res && res.ok === false) throw new Error(res.error || '寫入失敗');
      return { ok: true, payload, record: res && res.record ? res.record : null };
    } catch (e) {
      lastError = e;
      if (i < attempts - 1) await sleepMs(80 * (i + 1));
    }
  }
  return { ok: false, payload, error: (lastError && lastError.message) || String(lastError) };
}

async function runOneSave(force) {
  // 一律在真正寫入的當下重新取快照，確保寫入的是最新最完整的解牌結果
  const payload = buildSavePayload();
  const signature = saveSignature(payload);
  // 手動保存一定寫入；自動保存則在前次失敗或內容有變動時才寫入
  const shouldWrite = force || !lastSaveOk || signature !== lastSavedSignature;
  if (!shouldWrite) {
    return { ok: true, payload, skipped: true };
  }
  const result = await invokeHistorySave(payload, force ? 3 : 2);
  lastSaveOk = !!result.ok;
  lastSaveError = result.ok ? '' : (result.error || '未知錯誤');
  if (result.ok) {
    lastSavedSignature = signature;
  } else {
    // 失敗時一定要讓使用者看到；下一次保存會自動帶著完整內容重試
    showStatus(`${force ? '保存' : '自動保存'}失敗（將自動重試）：${lastSaveError}`, true);
  }
  return result;
}

function requestSave(force) {
  const run = saveChain.then(() => runOneSave(force));
  const tracked = run.then(
    (result) => result,
    (e) => {
      lastSaveOk = false;
      lastSaveError = (e && e.message) || String(e);
      return { ok: false, error: lastSaveError };
    }
  );
  saveChain = tracked;
  return tracked;
}

// 保存目前牌桌；回傳 { ok, payload, error }
function saveSpread(force) {
  // 佇列本身不會 reject（錯誤已轉成 { ok:false }），這裡再加一層保險避免未處理的 rejection
  return requestSave(!!force).catch((e) => ({
    ok: false,
    error: (e && e.message) || String(e)
  }));
}

// 等待所有排隊中的保存完成（重新載入或關閉前使用）
async function flushPendingSaves() {
  await saveChain;
}

// ---- Reading view helpers ----
function renderReading(el, raw, parsed, kind) {
  if (!el) return;
  if (View && typeof View.render === 'function') {
    View.render(el, raw, parsed, kind);
  } else {
    el.classList.remove('is-loading', 'is-error');
    el.textContent = raw || '';
    el.hidden = !raw;
  }
}

function setReadingLoading(el, text) {
  if (!el) return;
  if (View && typeof View.setLoading === 'function') {
    View.setLoading(el, text);
  } else {
    el.classList.remove('is-error');
    el.classList.add('is-loading');
    el.textContent = text;
    el.hidden = false;
  }
}

function setReadingError(el, text) {
  if (!el) return;
  if (View && typeof View.setError === 'function') {
    View.setError(el, text);
  } else {
    el.classList.remove('is-loading');
    el.classList.add('is-error');
    el.textContent = text;
    el.hidden = false;
  }
}

function clearReadingEl(el) {
  if (!el) return;
  if (View && typeof View.clearView === 'function') {
    View.clearView(el);
  } else {
    el.classList.remove('is-loading', 'is-error', 'result-view');
    el.textContent = '';
    el.hidden = true;
  }
}

function refreshReadingTabs() {
  for (const tab of readingTabs) {
    const name = tab.dataset && tab.dataset.reading;
    const on = name === activeReading;
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
    if ('tabIndex' in tab) tab.tabIndex = on ? 0 : -1;
  }
}

function setActiveReading(name) {
  if (!READING_NAMES.includes(name)) name = 'bycard';
  activeReading = name;
  refreshReadingTabs();
  for (const [moduleName, mod] of readingModules) {
    mod.classList.toggle('is-active', moduleName === name);
  }
}

function setModuleCollapsed(mod, collapsed) {
  if (!mod) return;
  mod.classList.toggle('collapsed', !!collapsed);
  const toggle = mod.querySelector ? mod.querySelector('.module-toggle') : null;
  if (toggle) {
    toggle.textContent = collapsed ? '▸' : '▾';
    if (typeof toggle.setAttribute === 'function') toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  }
}

function revealReading(name) {
  const mod = readingModules.get(name);
  if (mod) setModuleCollapsed(mod, false);
  setActiveReading(name);
}

function initReadingDock() {
  for (const tab of readingTabs) {
    tab.addEventListener('click', () => revealReading(tab.dataset.reading));
    tab.addEventListener('keydown', (e) => {
      const idx = READING_NAMES.indexOf(activeReading);
      let next = -1;
      if (e.key === 'ArrowRight') next = (idx + 1) % READING_NAMES.length;
      else if (e.key === 'ArrowLeft') next = (idx - 1 + READING_NAMES.length) % READING_NAMES.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = READING_NAMES.length - 1;
      else return;
      e.preventDefault();
      const name = READING_NAMES[next];
      revealReading(name);
      const nextTab = readingTabs.find((t) => t.dataset && t.dataset.reading === name);
      if (nextTab && typeof nextTab.focus === 'function') nextTab.focus();
    });
  }
  setActiveReading(activeReading);
}

function setButtonBusy(btn, on) {
  if (!btn) return;
  btn.classList.toggle('is-busy', !!on);
  if (typeof btn.setAttribute === 'function') btn.setAttribute('aria-busy', on ? 'true' : 'false');
}

// ---- Drawing nodes ----
function insertNode(card, parentId, verb) {
  const parent = parentId ? nodeById.get(parentId) : null;
  const node = {
    id: nextNodeId++,
    idx: card.idx,
    token: card.token,
    label: card.label,
    depth: parent ? parent.depth + 1 : 0,
    parentId: parentId || null,
    x: 0,
    y: 0,
    interp: '',
    question: '',
    deepInterp: ''
  };
  nodes.push(node);
  nodeById.set(node.id, node);
  layoutTree();
  renderTree();
  revealNode(node);
  showStatus(`${verb || '已加入'}：${card.label}`);
  saveSpread();
  questionInput.focus();
}

function addNode(parentId) {
  if (roundCompleted) {
    showStatus('占卜已結束，無法再抽牌', true);
    return;
  }
  if (parentId === null && roots().length >= rootLimit()) {
    showStatus(`第一層最多 ${rootLimit()} 張，可在設置中調整`, true);
    return;
  }
  const card = pickCard();
  if (!card) {
    showStatus('整副牌已抽完，請重新洗牌', true);
    return;
  }
  // 保留既有的解牌結果（不覆蓋），新節點本身為「未解牌」
  insertNode(card, parentId, '已抽出');
}

// ---- Manual picker (first layer) ----
function openPicker() {
  const limit = rootLimit();
  const remain = limit - roots().length;
  clearElement(pickerGridEl);
  if (remain <= 0) {
    const empty = document.createElement('div');
    empty.className = 'picker-empty';
    empty.textContent = `第一層已達上限（${limit} 張），可在設置中調整`;
    pickerGridEl.appendChild(empty);
  } else {
    const available = FULL_DECK.filter((c) => !drawnIdx.has(c.idx));
    if (available.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'picker-empty';
      empty.textContent = '整副牌已抽完，請重新洗牌';
      pickerGridEl.appendChild(empty);
    } else {
      const frag = typeof document.createDocumentFragment === 'function'
        ? document.createDocumentFragment()
        : pickerGridEl;
      let lastHeader = null;
      for (const c of available) {
        const h = pickerHeader(c.idx);
        if (h !== lastHeader) {
          lastHeader = h;
          const hd = document.createElement('div');
          hd.className = 'picker-header';
          hd.textContent = h;
          frag.appendChild(hd);
        }
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'picker-card' + (themeClassic() ? ' with-thumb' : '');
        cell.title = '左鍵：正位 · 右鍵：逆位';
        // 經典主題：同時顯示名稱與卡面縮圖
        if (themeClassic()) {
          cell.innerHTML = `<span class="picker-thumb"><img src="${cardImage(c.idx)}" alt="" loading="lazy" draggable="false"/></span><span class="picker-name">${escapeHtml(c.card)}</span>`;
        } else {
          cell.textContent = c.card;
        }
        // 左鍵 = 正位，右鍵 = 逆位
        cell.addEventListener('click', () => {
          addManualCard(c, true);
          closePicker();
        });
        cell.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          addManualCard(c, false);
          closePicker();
        });
        frag.appendChild(cell);
      }
      if (frag !== pickerGridEl) pickerGridEl.appendChild(frag);
    }
  }
  pickerOverlayEl.hidden = false;
  if (pickerGridEl.scrollTop !== undefined) pickerGridEl.scrollTop = 0;
  const firstCell = pickerGridEl.querySelector ? pickerGridEl.querySelector('.picker-card') : null;
  if (firstCell && typeof firstCell.focus === 'function') firstCell.focus();
  else if (pickerCloseBtn && typeof pickerCloseBtn.focus === 'function') pickerCloseBtn.focus();
}

function closePicker() {
  pickerOverlayEl.hidden = true;
}

// 手動將指定卡加入第一層（左鍵正位 / 右鍵逆位，洗牌前不重複）
function addManualCard(deckCard, upright) {
  if (roundCompleted) {
    showStatus('占卜已結束，無法再選牌', true);
    return;
  }
  if (roots().length >= rootLimit()) {
    showStatus(`第一層最多 ${rootLimit()} 張，可在設置中調整`, true);
    return;
  }
  if (drawnIdx.has(deckCard.idx)) return;
  drawnIdx.add(deckCard.idx);
  const token = `${deckCard.idx}-${deckCard.card}${upright ? '+' : '-'}`;
  insertNode({ token, label: cardLabel(token), idx: deckCard.idx }, null, '已加入');
}

// 刪除節點（含其所有子節點），並把該牌還回牌池
function removeNode(id) {
  if (roundCompleted) {
    showStatus('占卜已結束，無法刪除卡牌', true);
    return;
  }
  const toRemove = [];
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop();
    const n = nodeById.get(cur);
    if (!n) continue;
    toRemove.push(n);
    for (const c of childrenOf(cur)) stack.push(c.id);
  }
  for (const n of toRemove) {
    drawnIdx.delete(n.idx);
    nodeById.delete(n.id);
  }
  const ids = new Set(toRemove.map((n) => n.id));
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (ids.has(nodes[i].id)) nodes.splice(i, 1);
  }
  layoutTree();
  renderTree();
  saveSpread();
  showStatus(toRemove.length > 1 ? `已刪除 ${toRemove.length} 張牌` : '已刪除該牌');
}

function applyCompletedState() {
  const done = roundCompleted;
  btnOmen.disabled = done;
  if (btnPick) btnPick.disabled = done;
  btnInterpret.disabled = done;
  btnDeep.disabled = done;
  if (done) {
    statusEl.textContent = '本次占卜已完成';
    statusEl.classList.remove('error');
  }
}

function clearInterpretState() {
  for (const n of nodes) {
    n.interp = '';
    n.deepInterp = '';
  }
  lastByCardText = '';
  lastInterpretRaw = '';
  lastInterpretJson = null;
  lastInterpretedAt = null;
  lastDeepRaw = '';
  lastDeepJson = null;
  lastDeepAt = null;
  clearReadingEl(cardExplanationsEl);
  clearReadingEl(resultEl);
  clearReadingEl(deepResultEl);
  hideCardTip();
  refreshReadingBadges();
}

function startNewRound(notify) {
  roundId = String(Date.now());
  nextNodeId = 1;
  nodes.length = 0;
  nodeById.clear();
  drawnIdx.clear();
  dragState = null;
  roundCompleted = false;
  lastInterpretRaw = '';
  lastInterpretJson = null;
  lastInterpretedAt = null;
  lastDeepRaw = '';
  lastDeepJson = null;
  lastDeepAt = null;
  lastClosing = '';
  lastSummaryRaw = '';
  lastCompletedAt = null;
  lastQuestionText = '';
  lastDeityName = '';
  lastByCardText = '';
  resetTreeElements();
  clearInterpretState();
  clearReadingEl(summaryResultEl);
  applyCompletedState();
  setActiveReading('bycard');
  renderTree();
  showStatus(notify ? '已開始新輪次，請抽牌' : '');
  questionInput.focus();
}

// ---- Node question ----
function openQuestionModal(node) {
  showModal(
    '設定節點想解析的問題',
    `<input id="modal-question-input" type="text" placeholder="輸入想解析的問題（可留空）" aria-label="節點想解析的問題" />
     <div class="modal-actions">
       <button id="modal-question-ok" type="button">確定</button>
       <button id="modal-question-clear" type="button">清除</button>
     </div>`,
    (box) => {
      const input = box.querySelector('#modal-question-input');
      input.value = node.question || '';
      input.focus();
      box.querySelector('#modal-question-ok').addEventListener('click', () => {
        node.question = input.value.trim();
        closeModal();
        renderTree();
        saveSpread();
        showStatus(node.question ? `已設定問題：${node.question}` : '已清除該節點問題');
      });
      box.querySelector('#modal-question-clear').addEventListener('click', () => {
        node.question = '';
        closeModal();
        renderTree();
        saveSpread();
        showStatus('已清除該節點問題');
      });
    }
  );
}

// ---- AI interpretation ----
const TOKEN_KEY = 'api.token';
const BASE_URL_KEY = 'api.baseUrl';
const MODEL_KEY = 'api.model';

// 祈求對象尊名以及語句：值與鎖定狀態都會保存
const DEITY_KEY = 'divination.deityName';
const DEITY_LOCK_KEY = 'divination.deityLocked';

function applyDeityLock() {
  const locked = localStorage.getItem(DEITY_LOCK_KEY) === '1';
  deityInput.readOnly = locked;
  deityInput.classList.toggle('locked', locked);
  btnDeityLock.textContent = locked ? '解鎖' : '鎖定';
  btnDeityLock.classList.toggle('active', locked);
  if (typeof btnDeityLock.setAttribute === 'function') btnDeityLock.setAttribute('aria-pressed', locked ? 'true' : 'false');
}

const TAROT_SYSTEM_PROMPT =
  '你是一位專業的塔羅牌解讀師。你熟悉大阿卡那與小阿卡那的象徵意義、' +
  '以及正位與逆位（- 為逆位，+ 為正位）的差異。你的解牌風格沉穩、具體、務實，使用繁體中文。' +
  '請依照使用者的要求以固定的 JSON 結構輸出，不要輸出 JSON 以外的文字。';

// 初始解牌：只提交第一層深度的卡牌，要求 AI 以 JSON 回覆以利逐張拆分
function buildInterpretPrompt(firstLayer, question, deityName) {
  const list = firstLayer.map((n, i) => `${i + 1}. ${n.label}`).join('\n');
  return (
    `請針對以下第一層抽出的塔羅牌進行解牌。\n\n` +
    `第一層卡牌：\n${list}\n\n` +
    (deityName ? `祈求對象尊名以及語句：${deityName}\n\n` : '') +
    (question ? `占卜問題：${question}\n\n` : '') +
    `編號格式說明：數字為牌面編號，牌名後方的 + 代表正位、- 代表逆位。\n` +
    `（小阿卡那的權杖/聖杯/寶劍/錢幣四種花色，對應火/水/風/土四元素。）\n\n` +
    `請嚴格依照下列 JSON 格式回覆（不要使用 Markdown 程式碼區塊包圍，不要輸出其他文字）：\n` +
    `{\n` +
    `  "逐張解釋": {\n` +
    `    "卡牌名稱（與上方第一層卡牌清單完全一致）": "該張牌的解釋…",\n` +
    `    "另一張牌名": "該張牌的解釋…"\n` +
    `  },\n` +
    `  "整體脈絡": "牌面之間的關聯與整體想傳達的訊息",\n` +
    `  "行動建議": "簡潔、務實、可執行的建議"\n` +
    `}\n\n` +
    `「逐張解釋」中的每個鍵都必須是清單中的卡牌名稱（含正/逆標記，例如「愚者（正）」），且每張牌都要有一個鍵。`
  );
}

// 深度解牌：僅針對一棵牌樹，需已有初始解牌結果
function buildDeepPrompt(tree, initialResult, deepResult, deityName, question) {
  const lines = tree
    .map((n) => `${'　'.repeat(n.depth)}${n.label}${n.question ? `　【問題：${n.question}】` : ''}`)
    .join('\n');
  return (
    `請對以下單棵塔羅牌樹進行深度解牌。\n\n` +
    `牌樹結構（縮排代表深度，【問題：…】為該節點綁定想解析的問題）：\n${lines}\n\n` +
    (deityName ? `祈求對象尊名以及語句：${deityName}\n\n` : '') +
    (question ? `占卜問題：${question}\n\n` : '') +
    (initialResult ? `既有的初始解牌結果（第一層）：\n${initialResult}\n\n` : '') +
    (deepResult ? `既有的深度解牌結果（供參考，可在此基礎上進一步深入）：\n${deepResult}\n\n` : '') +
    `請針對整棵牌樹的關聯與各節點綁定的問題進行深入解析，並依照下列 JSON 格式回覆（不要使用 Markdown 程式碼區塊，不要輸出其他文字）：\n` +
    `{\n` +
    `  "逐點解牌": {\n` +
    `    "卡牌名稱（含正/逆，需與上方牌樹一致）": "該節點的深度解釋…",\n` +
    `    "另一張牌名": "…"\n` +
    `  },\n` +
    `  "整體深度解牌": "整棵樹整體的深入解析",\n` +
    `  "行動建議": "簡潔、務實、可執行的建議"\n` +
    `}`
  );
}

async function interpret() {
  const firstLayer = roots();
  if (firstLayer.length === 0) {
    showStatus('尚未抽牌，請先抽第一層的牌', true);
    return;
  }
  const url = (localStorage.getItem(BASE_URL_KEY) || '').replace(/\/+$/, '');
  const key = localStorage.getItem(TOKEN_KEY) || '';
  const model = localStorage.getItem(MODEL_KEY) || '';
  if (!url || !key || !model) {
    showStatus('請先在設置中完成 API 設定與選擇模型', true);
    return;
  }
  const cards = firstLayer.map((n) => n.token).join(', ');
  const question = questionInput.value.trim();
  const deityName = deityInput.value.trim();
  const messages = [
    { role: 'system', content: TAROT_SYSTEM_PROMPT },
    { role: 'user', content: buildInterpretPrompt(firstLayer, question, deityName) }
  ];
  btnInterpret.disabled = true;
  setButtonBusy(btnInterpret, true);
  setReadingLoading(resultEl, '正在聆聽牌意，請稍候…');
  revealReading('result');
  try {
    const res = await fetch(`${url}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`
      },
      body: JSON.stringify({ model, messages })
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const data = await res.json();
    const content = data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : '';
    if (!content) {
      throw new Error('回應中沒有解牌內容');
    }
    const parsed = parseInterpretJson(content);
    const perCardMap = perCardObject(parsed);

    lastInterpretRaw = content;
    lastInterpretJson = parsed;
    lastInterpretedAt = new Date().toISOString();
    // 記錄本輪的占卜問題與祈求對象，保存時一併寫入
    lastQuestionText = question;
    lastDeityName = deityName;

    // 初始解牌後清空先前的深度解牌
    lastDeepRaw = '';
    lastDeepJson = null;
    lastDeepAt = null;
    for (const n of nodes) n.deepInterp = '';
    clearReadingEl(deepResultEl);

    for (const n of firstLayer) {
      n.interp = perCardMap ? lookupPerCard(perCardMap, n) : '';
    }
    renderTree();

    lastByCardText = buildByCardText(firstLayer);
    renderReading(cardExplanationsEl, lastByCardText, null, 'bycard');
    renderReading(resultEl, content, parsed, 'interpret');
    revealReading('result');
    refreshReadingBadges();

    const saved = await saveSpread();
    if (!saved.ok) {
      showStatus(`解牌完成，但保存失敗：${saved.error || '未知錯誤'}（請再按一次保存）`, true);
    } else {
      showStatus(perCardMap ? '解牌完成（已保存）' : '解牌完成（未依 JSON 格式回覆，無法拆分；已保存完整解牌內容）');
    }

    try {
      await window.api.interpretLogAdd({ roundId, cards, input: messages, output: content });
    } catch (e) {
      // 忽略日誌寫入失敗
    }
  } catch (e) {
    setReadingError(resultEl, `解牌失敗：${e.message}`);
    showStatus('解牌失敗', true);
  } finally {
    setButtonBusy(btnInterpret, false);
    btnInterpret.disabled = roundCompleted;
  }
}

function onSave() {
  setButtonBusy(btnSave, true);
  return saveSpread(true).then((result) => {
    const payload = result.payload || {};
    const n = nodes.length;
    if (!result.ok) {
      showStatus(`保存失敗：${result.error || '未知錯誤'}`, true);
      return result;
    }
    showStatus(`已保存（${n} 張牌${payload.interpretation ? '，含解牌結果' : ''}${payload.deepInterpretationRaw ? '，含深度解牌' : ''}${payload.summary ? '，含總結' : ''}）`);
    return result;
  }).then(
    (result) => { setButtonBusy(btnSave, false); return result; },
    (error) => { setButtonBusy(btnSave, false); throw error; }
  );
}

// ---- Modules: collapse / expand + independent pop-up ----
const MODULE_TITLES = {
  result: '解讀結果',
  deep: '深度解牌',
  summary: '總結',
  bycard: '逐張解釋'
};

function moduleText(name) {
  if (name === 'result') return lastInterpretRaw;
  if (name === 'deep') return lastDeepRaw;
  if (name === 'summary') return lastSummaryRaw;
  if (name === 'bycard') return lastByCardText;
  return '';
}

function openIndependentModule(name) {
  const title = MODULE_TITLES[name] || '結果';
  const text = moduleText(name);
  if (!text) {
    showStatus(`${title}：尚無結果`, true);
    return;
  }
  try {
    window.api.openPopup({ title, text, kind: name });
  } catch (e) {
    showStatus('開啟獨立小窗失敗', true);
  }
}

// 事件委派：模塊標頭的「摺叠/展開」與「獨立小窗」按鈕
document.addEventListener('click', (e) => {
  const popBtn = e.target.closest ? e.target.closest('.module-pop') : null;
  if (popBtn) {
    const mod = popBtn.closest('.module');
    if (mod) openIndependentModule(mod.dataset.module);
    return;
  }
  const toggleBtn = e.target.closest ? e.target.closest('.module-toggle') : null;
  if (toggleBtn) {
    const mod = toggleBtn.closest('.module');
    if (mod) setModuleCollapsed(mod, !mod.classList.contains('collapsed'));
  }
});

// ---- Ending the reading ----
function buildSummaryPrompt(treeText, deityName, question, closing, initialResult, deepResult) {
  return (
    `請為本次塔羅占卜做最終總結。\n\n` +
    `完整牌陣（縮排代表深度，【問題：…】為該節點綁定的問題，並附上各牌已取得的解析）：\n${treeText}\n\n` +
    (deityName ? `祈求對象尊名以及語句：${deityName}\n\n` : '') +
    (question ? `占卜問題：${question}\n\n` : '') +
    (closing ? `結束語句：${closing}\n\n` : '') +
    (initialResult ? `初始解牌結果：\n${initialResult}\n\n` : '') +
    (deepResult ? `深度解牌結果：\n${deepResult}\n\n` : '') +
    `請綜合以上所有資訊（所有牌面、前後關係、所有已取得的解析、占卜問題與結束語句），給出一份完整且條理分明的最終總結，包含：\n` +
    `1. 整體結論\n` +
    `2. 占卜過程的發展脈絡（第一層 → 深入層）\n` +
    `3. 最後的行動指引\n` +
    `使用繁體中文。`
  );
}

async function generateSummary(closing) {
  const url = (localStorage.getItem(BASE_URL_KEY) || '').replace(/\/+$/, '');
  const key = localStorage.getItem(TOKEN_KEY) || '';
  const model = localStorage.getItem(MODEL_KEY) || '';
  if (!url || !key || !model) {
    throw new Error('請先在設置中完成 API 設定與選擇模型');
  }
  const deityName = deityInput.value.trim();
  const question = questionInput.value.trim();
  const treeText = nodes
    .map((n) =>
      `${'　'.repeat(n.depth)}${n.label}` +
      (n.question ? `　【問題：${n.question}】` : '') +
      (n.interp ? `　（${n.interp}）` : '') +
      (n.deepInterp ? `　〔深度：${n.deepInterp}〕` : '')
    )
    .join('\n');
  const messages = [
    { role: 'system', content: TAROT_SYSTEM_PROMPT },
    { role: 'user', content: buildSummaryPrompt(treeText, deityName, question, closing, lastInterpretRaw, lastDeepRaw) }
  ];
  const res = await fetch(`${url}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`
    },
    body: JSON.stringify({ model, messages })
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  const content = data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content
    : '';
  if (!content) {
    throw new Error('回應中沒有總結內容');
  }
  try {
    await window.api.interpretLogAdd({
      roundId,
      cards: nodes.map((n) => n.token).join(', '),
      input: messages,
      output: content
    });
  } catch (e) {
    // 忽略日誌寫入失敗
  }
  return content;
}

async function completeRound(closing, summary) {
  roundCompleted = true;
  lastCompletedAt = new Date().toISOString();
  lastClosing = closing || '';
  lastSummaryRaw = summary || '';
  renderReading(summaryResultEl, summary || '', null, 'summary');
  applyCompletedState();
  renderTree();
  hideCardTip();
  closeModal();
  if (summary) revealReading('summary');
  refreshReadingBadges();
  const result = await saveSpread(true);
  const payload = result.payload || {};
  if (!result.ok) {
    showStatus(`占卜已結束，但保存失敗：${result.error || '未知錯誤'}（請再按一次保存）`, true);
    return;
  }
  showStatus(`占卜已結束並已保存${payload.summary ? '（含總結）' : ''}`);
}

function openEndModal() {
  if (roundCompleted) {
    showStatus('本次占卜已完成', true);
    return;
  }
  if (nodes.length === 0) {
    showStatus('尚未抽牌，無法結束占卜', true);
    return;
  }
  showModal(
    '結束占卜',
    `<div class="end-message">是否確定結束占卜？</div>
     <label class="end-check">
       <input type="checkbox" id="end-summary" />
       <span>生成總結</span>
     </label>
     <input id="end-closing" type="text" placeholder="結束語句（可選）" aria-label="結束語句（可選）" />
     <div class="modal-actions">
       <button id="end-confirm" type="button">結束</button>
       <button id="end-back" type="button">返回</button>
     </div>`,
    (box) => {
      const confirmBtn = box.querySelector('#end-confirm');
      box.querySelector('#end-back').addEventListener('click', closeModal);
      confirmBtn.addEventListener('click', async () => {
        const wantSummary = box.querySelector('#end-summary').checked;
        const closing = box.querySelector('#end-closing').value.trim();
        confirmBtn.disabled = true;
        if (!wantSummary) {
          completeRound(closing, '');
          return;
        }
        confirmBtn.textContent = '總結生成中...';
        try {
          const summary = await generateSummary(closing);
          await completeRound(closing, summary);
        } catch (e) {
          confirmBtn.textContent = '結束';
          confirmBtn.disabled = false;
          showStatus('總結生成失敗：' + e.message, true);
        }
      });
    }
  );
}

// ---- Deep interpretation ----
function gatherTree(rootId) {
  const result = [];
  const stack = [rootId];
  while (stack.length) {
    const cur = stack.pop();
    const n = nodeById.get(cur);
    if (!n) continue;
    result.push(n);
    const ch = childrenOf(cur);
    for (let i = ch.length - 1; i >= 0; i--) stack.push(ch[i].id);
  }
  return result;
}

function startDeepInterpret() {
  if (roots().length === 0) {
    showStatus('尚未抽牌，請先抽牌', true);
    return;
  }
  if (!lastInterpretRaw) {
    showStatus('請先進行初始解牌（解牌）才能深度解牌', true);
    return;
  }
  if (roots().length === 1) {
    deepInterpret(roots()[0].id);
    return;
  }
  const opts = roots().map((r) => {
    const size = gatherTree(r.id).length;
    return `<option value="${r.id}">${escapeHtml(r.label)}（${size} 張）</option>`;
  }).join('');
  showModal(
    '選擇深度解牌的牌樹',
    `<select id="modal-deep-select" aria-label="選擇深度解牌的牌樹">${opts}</select>
     <div class="modal-actions"><button id="modal-deep-ok" type="button">開始深度解牌</button></div>`,
    (box) => {
      box.querySelector('#modal-deep-ok').addEventListener('click', () => {
        const id = Number(box.querySelector('#modal-deep-select').value);
        closeModal();
        deepInterpret(id);
      });
    }
  );
}

async function deepInterpret(rootId) {
  const tree = gatherTree(rootId);
  if (tree.length === 0) return;
  const url = (localStorage.getItem(BASE_URL_KEY) || '').replace(/\/+$/, '');
  const key = localStorage.getItem(TOKEN_KEY) || '';
  const model = localStorage.getItem(MODEL_KEY) || '';
  if (!url || !key || !model) {
    showStatus('請先在設置中完成 API 設定與選擇模型', true);
    return;
  }
  const deityName = deityInput.value.trim();
  const question = questionInput.value.trim();
  const messages = [
    { role: 'system', content: TAROT_SYSTEM_PROMPT },
    { role: 'user', content: buildDeepPrompt(tree, lastInterpretRaw, lastDeepRaw, deityName, question) }
  ];
  btnDeep.disabled = true;
  setButtonBusy(btnDeep, true);
  setReadingLoading(deepResultEl, '正在深入牌樹，請稍候…');
  revealReading('deep');
  try {
    const res = await fetch(`${url}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`
      },
      body: JSON.stringify({ model, messages })
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const data = await res.json();
    const content = data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : '';
    if (!content) {
      throw new Error('回應中沒有解牌內容');
    }
    const parsed = parseInterpretJson(content);
    const deepMap = perNodeObject(parsed);
    lastDeepRaw = content;
    lastDeepJson = parsed;
    lastDeepAt = new Date().toISOString();
    lastQuestionText = question || lastQuestionText;
    lastDeityName = deityName || lastDeityName;
    for (const n of tree) n.deepInterp = deepMap ? lookupPerCard(deepMap, n) : '';
    renderTree();
    renderReading(deepResultEl, content, parsed, 'deep');
    revealReading('deep');
    refreshReadingBadges();
    const saved = await saveSpread();
    if (!saved.ok) {
      showStatus(`深度解牌完成，但保存失敗：${saved.error || '未知錯誤'}（請再按一次保存）`, true);
    } else {
      showStatus(deepMap ? '深度解牌完成（已保存）' : '深度解牌完成（未依 JSON 格式回覆；已保存完整深度解牌內容）');
    }
    try {
      await window.api.interpretLogAdd({
        roundId,
        cards: tree.map((n) => n.token).join(', '),
        input: messages,
        output: content
      });
    } catch (e) {
      // 忽略日誌寫入失敗
    }
  } catch (e) {
    setReadingError(deepResultEl, `深度解牌失敗：${e.message}`);
    showStatus('深度解牌失敗', true);
  } finally {
    setButtonBusy(btnDeep, false);
    btnDeep.disabled = roundCompleted;
  }
}

// ---- Load history ----
async function openLoadModal() {
  let history = [];
  try {
    history = await window.api.historyGetAll();
  } catch (e) {
    showStatus('讀取歷史失敗：' + e.message, true);
    return;
  }
  if (history.length === 0) {
    showStatus('尚無歷史記錄', true);
    return;
  }
  const reversed = [...history].reverse();
  const rows = reversed.map((r) =>
    `<button class="load-item" type="button">` +
    `<span class="load-time">${fmtTime(r.timestamp)}</span>` +
    `<span class="load-cards">${escapeHtml(r.cards || '（無牌面）')}</span>` +
    (r.interpretation ? '<span class="load-badge">已解</span>' : '') +
    (r.deepInterpretationRaw ? '<span class="load-badge">深解</span>' : '') +
    (r.summary ? '<span class="load-badge">總結</span>' : '') +
    `</button>`
  ).join('');
  showModal('載入歷史記錄', `<div class="load-list">${rows}</div>`, (box) => {
    const items = box.querySelectorAll('.load-item');
    items.forEach((item, idx) => {
      item.addEventListener('click', () => {
        loadRecord(reversed[idx]);
        closeModal();
      });
    });
  });
}

// 載入歷史時補回單張牌的解析：
// 記錄上一定有完整解牌原文與 JSON，即使某張牌的逐張欄位是空的（例如 AI 用簡體
// 欄位名稱、或該次保存發生在對應成功之前），也能在這裡重新對應回來並補存。
function applyStoredInterpretations() {
  const cardMap = perCardObject(lastInterpretJson);
  const nodeMap = perNodeObject(lastDeepJson);
  let recovered = 0;
  if (cardMap) {
    for (const n of roots()) {
      if (n.interp) continue;
      const text = lookupPerCard(cardMap, n);
      if (text) {
        n.interp = text;
        recovered++;
      }
    }
  }
  if (nodeMap) {
    for (const n of nodes) {
      if (n.deepInterp) continue;
      const text = lookupPerCard(nodeMap, n);
      if (text) {
        n.deepInterp = text;
        recovered++;
      }
    }
  }
  return recovered;
}

function loadRecord(record) {
  let recovered = 0;
  roundId = record.roundId || String(Date.now());
  nextNodeId = 1;
  nodes.length = 0;
  nodeById.clear();
  drawnIdx.clear();
  dragState = null;

  if (record.spread && Array.isArray(record.spread.nodes) && record.spread.nodes.length > 0) {
    for (const sn of record.spread.nodes) {
      const p = parseToken(sn.token);
      const node = {
        id: nextNodeId++,
        idx: sn.idx !== undefined ? sn.idx : (p ? p.idx : -1),
        token: sn.token,
        label: sn.label || (p ? cardLabel(sn.token) : sn.token),
        depth: sn.depth || 0,
        parentId: sn.parentId || null,
        x: sn.x || 0,
        y: sn.y || 0,
        interp: sn.interp || '',
        question: sn.question || '',
        deepInterp: sn.deepInterp || ''
      };
      nodes.push(node);
      nodeById.set(node.id, node);
      if (p) drawnIdx.add(p.idx);
    }
  } else {
    const tokens = (record.cards || '').split(', ').filter(Boolean);
    for (const t of tokens) {
      const p = parseToken(t);
      if (!p) continue;
      drawnIdx.add(p.idx);
      const node = {
        id: nextNodeId++,
        idx: p.idx,
        token: t,
        label: cardLabel(t),
        depth: 0,
        parentId: null,
        x: 0,
        y: 0,
        interp: '',
        question: '',
        deepInterp: ''
      };
      nodes.push(node);
      nodeById.set(node.id, node);
    }
  }

  lastInterpretRaw = record.interpretation || '';
  lastInterpretJson = record.interpretationJson || null;
  lastInterpretedAt = record.interpretedAt || null;
  lastDeepRaw = record.deepInterpretationRaw || '';
  lastDeepJson = record.deepInterpretationJson || null;
  lastDeepAt = record.deepInterpretedAt || null;
  roundCompleted = !!record.completed;
  lastCompletedAt = record.completedAt || null;
  lastClosing = record.closing || '';
  lastSummaryRaw = record.summary || '';
  lastQuestionText = record.question || '';
  lastDeityName = record.deityName || '';
  // 載入歷史時把當時的提問與祈求語句帶回輸入框，讓牌桌脈絡一眼可讀。
  if (questionInput && 'value' in questionInput) questionInput.value = lastQuestionText;
  if (deityInput && 'value' in deityInput) deityInput.value = lastDeityName;
  recovered = applyStoredInterpretations();
  lastByCardText = buildByCardText(roots());

  resetTreeElements();
  renderReading(cardExplanationsEl, lastByCardText, null, 'bycard');
  renderReading(resultEl, lastInterpretRaw, lastInterpretJson, 'interpret');
  renderReading(deepResultEl, lastDeepRaw, lastDeepJson, 'deep');
  renderReading(summaryResultEl, lastSummaryRaw, null, 'summary');

  layoutTree();
  renderTree();
  canvasEl.scrollLeft = 0;
  canvasEl.scrollTop = 0;
  applyCompletedState();

  const preferred = lastSummaryRaw ? 'summary' : (lastDeepRaw ? 'deep' : (lastInterpretRaw ? 'result' : 'bycard'));
  revealReading(preferred);

  // 補回的逐張解析立刻寫回存檔；下一次「保存」也會帶上完整內容
  if (recovered > 0) {
    saveSpread();
  }
  showStatus(
    recovered > 0
      ? `已載入歷史記錄（${nodes.length} 張牌，補回 ${recovered} 項逐張解析）`
      : `已載入歷史記錄（${nodes.length} 張牌）`
  );
}

// ---- Layout / zoom / theme ----
function updateCompact() {
  document.body.classList.toggle('compact', window.innerWidth < 440);
}

function applyTheme() {
  theme = localStorage.getItem('theme.name') === 'classic' ? 'classic' : 'minimal';
  document.body.classList.toggle('theme-classic', themeClassic());
}

let zoom = 1;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2.5;
const ZOOM_STEP = 0.1;

function applyZoom() {
  contentEl.style.zoom = String(zoom);
}

canvasEl.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  const dir = e.deltaY < 0 ? 1 : -1;
  const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom + dir * ZOOM_STEP));
  if (next !== zoom) {
    zoom = next;
    applyZoom();
  }
}, { passive: false });

let resizeFrame = 0;
function onWindowResize() {
  updateCompact();
  if (resizeFrame) cancelFrame(resizeFrame);
  resizeFrame = nextFrame(() => {
    resizeFrame = 0;
    renderTree();
  });
}

// ---- Events & boot ----
function bindEvents() {
  btnOmen.addEventListener('click', () => addNode(null));
  if (btnPick) btnPick.addEventListener('click', openPicker);
  btnShuffle.addEventListener('click', () => startNewRound(true));
  if (emptyDrawBtn) emptyDrawBtn.addEventListener('click', () => addNode(null));
  if (pickerCloseBtn) pickerCloseBtn.addEventListener('click', closePicker);
  pickerOverlayEl.addEventListener('click', (e) => {
    if (e.target === pickerOverlayEl) closePicker();
  });
  questionInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) interpret();
  });
  btnInterpret.addEventListener('click', interpret);
  btnSave.addEventListener('click', onSave);
  btnDeep.addEventListener('click', startDeepInterpret);
  btnLoad.addEventListener('click', openLoadModal);
  btnEnd.addEventListener('click', openEndModal);
  if (modalCloseBtn) modalCloseBtn.addEventListener('click', closeModal);
  modalOverlayEl.addEventListener('click', (e) => {
    if (e.target === modalOverlayEl) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (pickerOverlayEl && !pickerOverlayEl.hidden) closePicker();
    if (modalOverlayEl && !modalOverlayEl.hidden) closeModal();
  });
}

function bindSettingsPersistence() {
  deityInput.value = localStorage.getItem(DEITY_KEY) || '';
  deityInput.addEventListener('input', () => {
    localStorage.setItem(DEITY_KEY, deityInput.value);
  });
  btnDeityLock.addEventListener('click', () => {
    localStorage.setItem(DEITY_LOCK_KEY, deityInput.readOnly ? '0' : '1');
    applyDeityLock();
    showStatus(deityInput.readOnly ? '已鎖定祈求對象尊名以及語句' : '已解鎖祈求對象尊名以及語句');
  });
  applyDeityLock();
}

function init() {
  applyTheme();
  updateCompact();
  applyZoom();
  bindSettingsPersistence();
  bindEvents();
  initReadingDock();

  window.addEventListener('resize', onWindowResize);

  btnQuit.addEventListener('click', () => {
    window.close();
  });
  // 最小化：縮到工作列，可點工作列/托盤圖示恢復
  btnMin.addEventListener('click', () => {
    window.api.minimizeWindow();
  });
  // 移動視窗：切換「整窗拖曳」模式
  btnMove.addEventListener('click', () => {
    const on = document.body.classList.toggle('move-mode');
    btnMove.classList.toggle('active', on);
    showStatus(on ? '移動視窗模式：拖曳視窗任意處即可移動' : '已結束移動視窗模式');
  });
  // 主題刷新：強制保存目前牌桌後重載主視窗以套用新主題
  window.api.onThemeRefresh(async () => {
    // 先確定先前排隊的保存都完成，再強制保存一次，之後才重新載入
    await flushPendingSaves();
    await saveSpread(true);
    window.location.reload();
  });

  startNewRound(false);
}

init();
