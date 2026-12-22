'use strict';

window.popup.onShow((p) => {
  const title = p.title || '結果';
  const text = p.text || '';
  const host = document.getElementById('text');
  document.title = title;
  document.getElementById('title').textContent = title;

  const Core = globalThis.TarotCore;
  const View = globalThis.TarotView;
  if (!View) {
    host.textContent = text;
    return;
  }

  let parsed = null;
  if (Core && typeof Core.parseInterpretJson === 'function') {
    parsed = Core.parseInterpretJson(text);
  }

  let kind = p.kind || '';
  if (kind === 'result') kind = 'interpret';
  if (parsed && (kind === 'interpret' || kind === 'deep')) {
    View.render(host, text, parsed, kind);
    return;
  }
  if (parsed && !kind) {
    kind = View.detectKind(parsed) || 'plain';
    View.render(host, text, parsed, kind);
    return;
  }
  View.render(host, text, null, kind || 'summary');
});
