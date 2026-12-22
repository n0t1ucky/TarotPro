'use strict';

/*
 * TarotView — 把 AI 回覆安全地整理成可閱讀的版面。
 *
 * 原始文字仍完整保存在 renderer 的狀態與歷史紀錄中；這裏只負責「呈現」：
 * 解析 JSON → 逐張卡片／段落／行動建議；純文字 → 依段落與編號標題排版。
 * 所有文字都透過 textContent 寫入，不把 AI 輸出當成 HTML。
 */
(function initTarotView(root, factory) {
  let core = null;
  if (typeof require === 'function') {
    try { core = require('./tarot-core.js'); } catch (e) { core = null; }
  }
  if (!core && root) core = root.TarotCore;
  const api = factory(core, root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TarotView = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createTarotView(core, root) {
  const VIEW_CLASSES = [
    'result-view', 'result-view--interpret', 'result-view--deep', 'result-view--summary',
    'result-view--bycard', 'result-view--raw', 'result-view--plain', 'is-loading', 'is-error'
  ];

  function getDoc() {
    return (root && root.document) || (typeof document !== 'undefined' ? document : null);
  }

  function make(doc, tag, className, text) {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function clear(el) {
    if (!el) return;
    if (typeof el.replaceChildren === 'function') el.replaceChildren();
    else el.textContent = '';
  }

  function resetView(el) {
    clear(el);
    if (el && el.classList) {
      for (const name of VIEW_CLASSES) el.classList.remove(name);
    }
  }

  function setHidden(el, hidden) {
    if (el) el.hidden = !!hidden;
  }

  function valueToText(value) {
    if (value === undefined || value === null) return '';
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (Array.isArray(value)) {
      return value.map((item) => valueToText(item)).filter(Boolean).join('\n');
    }
    try { return JSON.stringify(value, null, 2); } catch (e) { return String(value); }
  }

  function isAdviceKey(key) {
    return /建議|建议|指引/.test(String(key || ''));
  }

  function cleanMarkdown(text) {
    return String(text || '')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/__(.*?)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1');
  }

  function buildCardList(doc, map) {
    const list = make(doc, 'div', 'result-card-list');
    let count = 0;
    for (const [name, value] of Object.entries(map)) {
      const text = valueToText(value);
      if (!text) continue;
      count++;
      const card = make(doc, 'article', 'result-card');
      if (text === '（尚未解牌）') card.classList.add('result-card--empty');
      card.appendChild(make(doc, 'h4', 'result-card-name', name));
      card.appendChild(make(doc, 'p', 'result-paragraph result-card-text', text));
      list.appendChild(card);
    }
    return count > 0 ? list : null;
  }

  function buildAnalysis(parsed, kind, doc) {
    if (!core || !parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed);
    const map = kind === 'deep' ? core.perNodeObject(parsed) : core.perCardObject(parsed);
    let mapKey = '';
    if (map) mapKey = entries.find(([, value]) => value === map)?.[0] || '';

    const nodes = [];
    if (map) {
      const list = buildCardList(doc, map);
      if (list) {
        const section = make(doc, 'section', 'result-section result-section--cards');
        section.appendChild(make(doc, 'h3', 'result-section-heading', mapKey || (kind === 'deep' ? '逐點解牌' : '逐張解釋')));
        section.appendChild(list);
        nodes.push(section);
      }
    }

    const stringEntries = entries.filter(([key, value]) => key !== mapKey && typeof value === 'string' && value.trim());
    // 行動建議放在最後，其餘欄位保留 AI 回覆時的原順序。
    stringEntries.sort((a, b) => Number(isAdviceKey(a[0])) - Number(isAdviceKey(b[0])));
    for (const [key, value] of stringEntries) {
      const advice = isAdviceKey(key);
      const section = make(doc, 'section', 'result-section' + (advice ? ' result-section--advice' : ''));
      section.appendChild(make(doc, 'h3', 'result-section-heading', cleanMarkdown(key)));
      const parts = String(value).trim().split(/\n{2,}/).filter((p) => p.trim());
      for (const part of parts) {
        section.appendChild(make(doc, 'p', 'result-paragraph', part.trim()));
      }
      nodes.push(section);
    }

    return nodes.length > 0 ? nodes : null;
  }

  function buildByCard(raw, doc) {
    const blocks = String(raw || '').split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
    if (blocks.length === 0) return null;
    const list = make(doc, 'div', 'result-card-list');
    let matched = 0;
    for (const block of blocks) {
      const idx = block.search(/[：:]/);
      const head = idx > 0 ? block.slice(0, idx) : '';
      if (idx > 0 && idx <= 32 && !/[\n\r]/.test(head)) {
        matched++;
        const body = block.slice(idx + 1).trim();
        const card = make(doc, 'article', 'result-card');
        if (body === '（尚未解牌）') card.classList.add('result-card--empty');
        card.appendChild(make(doc, 'h4', 'result-card-name', head));
        card.appendChild(make(doc, 'p', 'result-paragraph result-card-text', body || '（尚未解牌）'));
        list.appendChild(card);
      } else {
        list.appendChild(make(doc, 'p', 'result-paragraph', cleanMarkdown(block)));
      }
    }
    return matched > 0 ? [list] : null;
  }

  function buildSummary(raw, doc) {
    const text = String(raw || '').replace(/\r\n?/g, '\n');
    if (!text.trim()) return null;
    const nodes = [];
    let paragraph = [];
    let list = null;

    const flushParagraph = () => {
      if (paragraph.length === 0) return;
      nodes.push(make(doc, 'p', 'result-paragraph', cleanMarkdown(paragraph.join('\n').trim())));
      paragraph = [];
    };
    const closeList = () => { list = null; };

    for (const rawLine of text.split('\n')) {
      const line = rawLine.replace(/\s+$/, '');
      const trimmed = line.trim();
      if (!trimmed) {
        flushParagraph();
        closeList();
        continue;
      }
      const mdHeading = /^#{1,4}\s+(.+?)\s*#*$/.exec(trimmed);
      const numberedHeading = !mdHeading && /^(?:\d{1,2}[.、)）]|[一二三四五六七八九十]+[、.])\s*\S/.test(trimmed)
        ? trimmed
        : null;
      if (mdHeading || numberedHeading) {
        flushParagraph();
        closeList();
        const headingText = mdHeading ? mdHeading[1] : numberedHeading;
        const heading = make(doc, 'h3', 'result-section-heading result-section-heading--minor', cleanMarkdown(headingText));
        nodes.push(heading);
        continue;
      }
      const bullet = /^[-*•·]\s+(.+)$/.exec(trimmed);
      if (bullet) {
        flushParagraph();
        if (!list) {
          list = make(doc, 'ul', 'result-list');
          nodes.push(list);
        }
        list.appendChild(make(doc, 'li', 'result-list-item', cleanMarkdown(bullet[1])));
        continue;
      }
      closeList();
      paragraph.push(line.trim());
    }
    flushParagraph();
    return nodes.length > 0 ? nodes : null;
  }

  function detectKind(parsed) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed);
    if (entries.some(([key]) => /逐點|逐点|深度解牌|深度解读|整體深度|整体深度/.test(key))) return 'deep';
    if (entries.some(([key]) => /逐張|逐张|逐牌|整體脈絡|整体脉络|行動建議|行动建议|解讀|解读/.test(key))) return 'interpret';
    const hasStringMap = entries.some(([, value]) => value && typeof value === 'object' && !Array.isArray(value)
      && Object.values(value).length > 0
      && Object.values(value).every((item) => typeof item === 'string'));
    if (hasStringMap) return 'interpret';
    return null;
  }

  /**
   * 顯示一份結果。raw 為空時清空並隱藏。
   * kind: interpret | deep | summary | bycard | plain
   */
  function render(el, raw, parsed, kind) {
    if (!el) return;
    resetView(el);
    if (!raw) {
      setHidden(el, true);
      return;
    }
    const doc = getDoc();
    if (!doc) {
      el.textContent = raw;
      setHidden(el, false);
      return;
    }
    let nodes = null;
    const mode = kind || 'plain';
    if (mode === 'interpret' || mode === 'deep') nodes = buildAnalysis(parsed, mode, doc);
    else if (mode === 'bycard') nodes = buildByCard(raw, doc);
    else if (mode === 'summary') nodes = buildSummary(raw, doc);

    if (nodes && nodes.length > 0) {
      el.classList.add('result-view', 'result-view--' + mode);
      for (const node of nodes) el.appendChild(node);
    } else {
      el.classList.add('result-view', 'result-view--raw', 'result-view--' + mode);
      el.textContent = raw;
    }
    setHidden(el, false);
  }

  function setLoading(el, text) {
    if (!el) return;
    resetView(el);
    el.classList.add('is-loading');
    el.textContent = text || '';
    setHidden(el, false);
  }

  function setError(el, text) {
    if (!el) return;
    resetView(el);
    el.classList.add('is-error');
    el.textContent = text || '';
    setHidden(el, false);
  }

  function clearView(el) {
    if (!el) return;
    resetView(el);
    setHidden(el, true);
  }

  return { render, setLoading, setError, clearView, detectKind, cleanMarkdown };
});
