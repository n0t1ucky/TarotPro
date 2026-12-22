'use strict';

const toastEl = document.getElementById('toast');

window.api.onToastShow((message) => {
  toastEl.textContent = message;
  toastEl.title = message || '';
  // Re-trigger the entrance animation when a new message replaces the current one.
  toastEl.style.animation = 'none';
  void toastEl.offsetWidth;
  toastEl.style.animation = '';
  const contentWidth = Math.ceil(toastEl.getBoundingClientRect().width) + 12;
  window.api.resize(contentWidth);
});

toastEl.addEventListener('click', () => {
  window.api.dismiss();
});
