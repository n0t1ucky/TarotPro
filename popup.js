window.popup.onShow((p) => {
  const title = p.title || '';
  const text = p.text || '';
  document.title = title || '結果';
  document.getElementById('title').textContent = title;
  const body = document.getElementById('text');
  body.textContent = text;
});