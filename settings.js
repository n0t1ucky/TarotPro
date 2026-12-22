'use strict';

const tokenInput = document.getElementById('api-token');
const baseUrlInput = document.getElementById('api-base-url');
const btnConnect = document.getElementById('btn-connect');
const modelField = document.getElementById('model-field');
const modelSelect = document.getElementById('model-select');
const btnInterpret = document.getElementById('btn-interpret');
const resultEl = document.getElementById('result');
const todayCardsEl = document.getElementById('today-cards');
const todayInterpretEl = document.getElementById('today-interpret');
const btnHistory = document.getElementById('btn-history');
const historyListEl = document.getElementById('history-list');
const winSizeSelect = document.getElementById('win-size-select');
const rootLimitInput = document.getElementById('root-limit');
const btnLog = document.getElementById('btn-log');
const logListEl = document.getElementById('log-list');
const themeSelect = document.getElementById('theme-select');
const btnThemeApply = document.getElementById('btn-theme-apply');
const msg = document.getElementById('msg');

const TOKEN_KEY = 'api.token';
const BASE_URL_KEY = 'api.baseUrl';
const MODEL_KEY = 'api.model';

function showMsg(text, isError) {
  msg.textContent = text;
  msg.classList.toggle('error', !!isError);
  msg.title = text || '';
  if (text && typeof showToast === 'function') {
    showToast(text);
  }
}

// 以與主視窗一致的排版呈現解讀（可使用 lib/result-view.js 的結構化結果）
function renderInterpretation(el, raw) {
  if (!el) return;
  const rawText = String(raw || '');
  if (rawText && window.TarotView) {
    let parsed = null;
    if (window.TarotCore) parsed = window.TarotCore.parseInterpretJson(rawText);
    const kind = parsed ? (window.TarotView.detectKind(parsed) || 'plain') : 'summary';
    window.TarotView.render(el, rawText, parsed, kind);
    return;
  }
  if (window.TarotView) window.TarotView.clearView(el);
  el.textContent = rawText;
}

function setResultMessage(el, text, isError) {
  if (!el) return;
  if (window.TarotView) window.TarotView.clearView(el);
  el.classList.toggle('is-error', !!isError);
  el.textContent = text || '';
  el.hidden = false;
}

function baseUrl() {
  return baseUrlInput.value.trim().replace(/\/+$/, '');
}

function apiKey() {
  return tokenInput.value.trim();
}

// 載入已儲存設定
tokenInput.value = localStorage.getItem(TOKEN_KEY) || '';
baseUrlInput.value = localStorage.getItem(BASE_URL_KEY) || '';

tokenInput.addEventListener('input', () => {
  localStorage.setItem(TOKEN_KEY, tokenInput.value);
});

baseUrlInput.addEventListener('input', () => {
  localStorage.setItem(BASE_URL_KEY, baseUrlInput.value);
});

// 連接：取得可用模型清單
async function connect() {
  const url = baseUrl();
  const key = apiKey();
  if (!url || !key) {
    showMsg('請先填寫 API Token 與 BASE URL', true);
    return;
  }
  btnConnect.disabled = true;
  btnConnect.textContent = '連接中…';
  showMsg('連接中...');
  try {
    const res = await fetch(`${url}/models`, {
      headers: { Authorization: `Bearer ${key}` }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const data = await res.json();
    const ids = Array.isArray(data.data)
      ? data.data.map((m) => m.id).filter(Boolean)
      : [];
    if (ids.length === 0) {
      throw new Error('回應中沒有模型清單');
    }
    modelSelect.innerHTML = '';
    for (const id of ids) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = id;
      modelSelect.appendChild(opt);
    }
    const saved = localStorage.getItem(MODEL_KEY);
    if (saved && ids.includes(saved)) modelSelect.value = saved;
    localStorage.setItem(MODEL_KEY, modelSelect.value);
    modelField.style.display = '';
    showMsg(`連接成功，共 ${ids.length} 個模型`);
  } catch (e) {
    modelField.style.display = 'none';
    showMsg(`連接失敗：${e.message}`, true);
  } finally {
    btnConnect.disabled = false;
    btnConnect.textContent = '連接';
  }
}

modelSelect.addEventListener('change', () => {
  localStorage.setItem(MODEL_KEY, modelSelect.value);
});

btnConnect.addEventListener('click', connect);
tokenInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) connect();
});
baseUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) connect();
});

// 解牌
const TAROT_SYSTEM_PROMPT =
  '你是一位專業的塔羅牌解讀師。你熟悉大阿卡那與小阿卡那的象徵意義、' +
  '以及正位與逆位（- 為逆位，+ 為正位）的差異。你的解牌風格沉穩、具體、務實，使用繁體中文。';

function buildInterpretPrompt(cards, question) {
  return (
    `請針對以下三張塔羅牌進行解牌。\n\n` +
    `本次抽牌結果：${cards}\n\n` +
    (question && question.trim() ? `占卜問題：${question.trim()}\n\n` : '') +
    `編號格式說明：數字為牌面編號，牌名後方的 + 代表正位、- 代表逆位。\n` +
    `（小阿卡那的權杖/聖杯/寶劍/錢幣四種花色，對應火/水/風/土四元素。）\n\n` +
    `請依以下結構回覆：\n` +
    `1. 逐張解釋：每張牌的象徵意義，以及當前正/逆位帶來的影響\n` +
    `2. 三張組合的整體脈絡：牌面之間的關聯與整體想傳達的訊息\n` +
    `3. 行動建議：簡潔、務實、可執行的建議`
  );
}

async function interpret() {
  let cards = null;
  let targetRoundId = '';
  try {
    const history = await window.api.historyGetAll();
    const today = getDayKey();
    const todayEntries = history.filter((r) => {
      const d = new Date(r.timestamp);
      d.setHours(d.getHours() - 4);
      return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` === today;
    });
    if (todayEntries.length > 0) {
      const last = todayEntries[todayEntries.length - 1];
      cards = last.cards || null;
      // 帶上輪次 ID，確保解讀結果寫回正確的那筆記錄（不會因為找不到而無聲失敗）
      targetRoundId = last.roundId || '';
    }
  } catch (e) {
    cards = null;
  }
  if (!cards) {
    showMsg('今天尚未抽牌，請先在主視窗抽牌', true);
    return;
  }
  const url = baseUrl();
  const key = apiKey();
  const model = modelSelect.value;
  if (!url || !key || !model) {
    showMsg('請先完成連接並選擇模型', true);
    return;
  }
  btnInterpret.disabled = true;
  btnInterpret.textContent = '解讀中…';
  setResultMessage(resultEl, '解牌中，請稍候...', false);
  showMsg('');
  try {
    const res = await fetch(`${url}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: TAROT_SYSTEM_PROMPT },
          { role: 'user', content: buildInterpretPrompt(cards) }
        ]
      })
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
    renderInterpretation(resultEl, content);
    resultEl.classList.remove('is-error');
    // 寫入今日解讀與歷史記錄
    renderInterpretation(todayInterpretEl, content);
    try {
      const ok = await window.api.historyUpdateInterpretation({
        roundId: targetRoundId,
        cards,
        interpretation: content
      });
      if (ok === false) {
        showMsg('解讀完成，但寫入歷史記錄失敗（找不到對應記錄）', true);
      }
    } catch (e) {
      showMsg('解讀完成，但寫入歷史記錄失敗：' + e.message, true);
    }
  } catch (e) {
    setResultMessage(resultEl, `解牌失敗：${e.message}`, true);
  } finally {
    btnInterpret.disabled = false;
    btnInterpret.textContent = '解讀今日抽牌';
  }
}

btnInterpret.addEventListener('click', interpret);

function getDayKey() {
  const d = new Date();
  d.setHours(d.getHours() - 4);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function fmtTime(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// 顯示今日抽牌與解讀（從歷史記錄抓）
async function loadToday() {
  try {
    const history = await window.api.historyGetAll();
    const today = getDayKey();
    const todayEntries = history.filter((r) => {
      const d = new Date(r.timestamp);
      d.setHours(d.getHours() - 4);
      return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` === today;
    });
    if (todayEntries.length > 0) {
      const last = todayEntries[todayEntries.length - 1];
      todayCardsEl.textContent = last.cards || '（無牌面記錄）';
      if (last.interpretation) renderInterpretation(todayInterpretEl, last.interpretation);
      else setResultMessage(todayInterpretEl, '尚無解讀', false);
    } else {
      todayCardsEl.textContent = '尚未抽牌';
      setResultMessage(todayInterpretEl, '尚無解讀', false);
    }
  } catch (e) {
    todayCardsEl.textContent = '讀取失敗';
  }
}

// 顯示歷史記錄（可展開/折疊解牌）
async function showHistory() {
  const visible = historyListEl.hidden;
  if (!visible) {
    historyListEl.hidden = true;
    btnHistory.textContent = '顯示歷史記錄';
    return;
  }
  btnHistory.disabled = true;
  try {
    const history = await window.api.historyGetAll();
    let reversed = [];
    if (history.length === 0) {
      historyListEl.innerHTML = '<div class="history-entry">尚無抽牌記錄</div>';
    } else {
      reversed = [...history].reverse();
      historyListEl.innerHTML = reversed.map((r, i) => {
        const cards = r.cards
          ? `<div class="history-cards">${escapeHtml(r.cards)}</div>`
          : '<div class="history-cards">（無牌面記錄）</div>';
        const hasInterp = !!r.interpretation;
        const interpBody = hasInterp
          ? `<div class="history-interpretation reading-body">${escapeHtml(r.interpretation)}</div>`
          : '<div class="history-interpretation" style="color:#9aa0b4;">（尚未解讀）</div>';
        const chevron = hasInterp ? '▸' : '';
        return (
          `<div class="history-entry" data-idx="${i}">` +
          `<div class="history-time">${fmtTime(r.timestamp)}</div>` +
          `<div class="history-head" ${hasInterp ? 'role="button" tabindex="0"' : ''}>` +
          `<span class="history-chevron">${chevron}</span>${cards}</div>` +
          `<div class="history-interp-wrap" hidden>${interpBody}</div>` +
          `</div>`
        );
      }).join('');
    }
    historyListEl.hidden = false;
    btnHistory.textContent = '隱藏歷史記錄';

    // 點擊牌面標題展開/折疊解牌
    historyListEl.querySelectorAll('.history-entry').forEach((entry, i) => {
      const rec = reversed[i];
      if (rec && rec.interpretation) {
        const host = entry.querySelector('.history-interpretation');
        if (host) renderInterpretation(host, rec.interpretation);
      }
      const head = entry.querySelector('.history-head');
      if (!head) return;
      const wrap = entry.querySelector('.history-interp-wrap');
      const chevron = entry.querySelector('.history-chevron');
      head.addEventListener('click', () => {
        const isOpen = !wrap.hidden;
        wrap.hidden = isOpen;
        chevron.textContent = isOpen ? '' : '▾';
      });
      head.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          head.click();
        }
      });
    });
  } catch (e) {
    showMsg('讀取歷史失敗：' + e.message, true);
  } finally {
    btnHistory.disabled = false;
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

btnHistory.addEventListener('click', showHistory);

// 主視窗尺寸
async function loadWindowSize() {
  try {
    const { presets, current } = await window.api.windowGetPresets();
    winSizeSelect.innerHTML = '';
    for (const [name, p] of Object.entries(presets)) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = `${p.label} (${p.width}×${p.height})`;
      winSizeSelect.appendChild(opt);
    }
    winSizeSelect.value = current;
  } catch (e) {
    showMsg('讀取窗口尺寸失敗：' + e.message, true);
  }
}

winSizeSelect.addEventListener('change', async () => {
  try {
    const ok = await window.api.windowSetPreset(winSizeSelect.value);
    showMsg(ok ? '主視窗尺寸已更新' : '套用失敗', !ok);
  } catch (e) {
    showMsg('套用尺寸失敗：' + e.message, true);
  }
});

// 第一層卡牌上限（主視窗抽第一層牌時使用）
rootLimitInput.value = localStorage.getItem('spread.rootLimit') || '6';
rootLimitInput.addEventListener('change', () => {
  let v = parseInt(rootLimitInput.value, 10);
  if (!Number.isFinite(v) || v < 1) v = 6;
  if (v > 78) v = 78;
  rootLimitInput.value = String(v);
  localStorage.setItem('spread.rootLimit', String(v));
  showMsg(`第一層卡牌上限已設為 ${v}`);
});

// 主題：選擇後點「刷新並套用」，強制保存目前牌桌並重啟主視窗套用新主題
themeSelect.value = localStorage.getItem('theme.name') === 'classic' ? 'classic' : 'minimal';
btnThemeApply.addEventListener('click', async () => {
  const theme = themeSelect.value;
  localStorage.setItem('theme.name', theme);
  btnThemeApply.disabled = true;
  showMsg(theme === 'classic' ? '切換到經典主題，重新啟動中…' : '切換到極簡主題，重新啟動中…');
  try {
    await window.api.refreshTheme();
  } catch (e) {
    showMsg('主題套用失敗：' + e.message, true);
  } finally {
    setTimeout(() => { btnThemeApply.disabled = false; }, 800);
  }
});

// 解牌日誌：顯示所有解牌的輸入、輸出與時間
async function showLog() {
  const visible = logListEl.hidden;
  if (!visible) {
    logListEl.hidden = true;
    btnLog.textContent = '解牌日誌';
    return;
  }
  btnLog.disabled = true;
  try {
    const log = await window.api.interpretLogGetAll();
    if (log.length === 0) {
      logListEl.innerHTML = '<div class="log-entry">尚無解牌紀錄</div>';
    } else {
      const reversed = [...log].reverse();
      logListEl.innerHTML = reversed.map((e) => {
        const input = (e.input || [])
          .map((m) => `<div class="log-role">${escapeHtml(m.role)}</div><pre>${escapeHtml(m.content || '')}</pre>`)
          .join('');
        return (
          `<details class="log-entry">` +
          `<summary>${fmtTime(e.time)} — ${escapeHtml(e.cards || '')}</summary>` +
          `<div class="log-body">` +
          `<div class="log-label">輸入：</div>${input}` +
          `<div class="log-label">輸出：</div><pre>${escapeHtml(e.output || '')}</pre>` +
          `</div>` +
          `</details>`
        );
      }).join('');
    }
    logListEl.hidden = false;
    btnLog.textContent = '隱藏解牌日誌';
  } catch (e) {
    showMsg('讀取解牌日誌失敗：' + e.message, true);
  } finally {
    btnLog.disabled = false;
  }
}

btnLog.addEventListener('click', showLog);

loadToday();
loadWindowSize();
