const { app, BrowserWindow, screen, ipcMain, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { createHistoryStore } = require('./history-store');

// 啟動前的環境檢查：若 Electron 被當成純 Node.js 執行（例如環境中帶有
// ELECTRON_RUN_AS_NODE=1 且被子行程繼承），require('electron') 只會回傳執行檔路徑，
// app 會是 undefined，接著存取 app.getPath() 就會噴出難以理解的 TypeError。
// 這裡先給出明確的訊息與解法，而不是丟出看不懂的堆疊。
if (!app || typeof app.getPath !== 'function') {
  console.error('[TarotPro] Electron 沒有以正常模式啟動（目前被當成純 Node.js 執行）。');
  if (process.env.ELECTRON_RUN_AS_NODE) {
    console.error('[TarotPro] 偵測到環境變數 ELECTRON_RUN_AS_NODE=' + process.env.ELECTRON_RUN_AS_NODE +
      '；請移除它，或直接使用 npm start（npm start 會自動移除這個變數）。');
  } else {
    console.error('[TarotPro] 請使用 npm start 啟動，不要直接以 node main.js 執行。');
  }
  process.exit(1);
}
// 已正常啟動時，仍清掉這個變數，避免它影響後續在 main 行程中建立的子行程
if (process.env.ELECTRON_RUN_AS_NODE) {
  delete process.env.ELECTRON_RUN_AS_NODE;
}

let win = null;
let tray = null;
let settingsWin = null;
let toastWin = null;
let toastTimer = null;
let popups = [];

const HISTORY_FILE = path.join(app.getPath('userData'), 'tarot-history.json');
const INTERPRET_LOG_FILE = path.join(app.getPath('userData'), 'interpret-log.json');
const CONFIG_FILE = path.join(app.getPath('userData'), 'window-config.json');

// 歷史記錄：所有讀寫都經過同一個儲存體（序列化 + 原子寫入 + 不完整資料不覆蓋）
const historyStore = createHistoryStore({ filePath: HISTORY_FILE });

const WINDOW_PRESETS = {
  standard: { width: 760, height: 540, label: '標準' },
  compact: { width: 400, height: 460, label: '緊湊' }
};

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch (e) {
    return {};
  }
}

function writeConfig(config) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf8');
}

function readHistory() {
  return historyStore.getAll();
}

function readInterpretLog() {
  try {
    const raw = fs.readFileSync(INTERPRET_LOG_FILE, 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch (e) {
    return [];
  }
}

// 原子寫入：先寫暫存檔再 rename，避免寫到一半中斷而損毀整個檔案
function writeFileAtomic(filePath, contents) {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, contents, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function writeInterpretLog(entries) {
  writeFileAtomic(INTERPRET_LOG_FILE, JSON.stringify(entries, null, 2));
}

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workArea;

  const config = readConfig();
  const presetName = WINDOW_PRESETS[config.windowPreset] ? config.windowPreset : 'standard';
  const preset = WINDOW_PRESETS[presetName];

  const winWidth = preset.width;
  const winHeight = preset.height;

  win = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    x: width - winWidth - 12,
    y: height - winHeight - 12,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: true,
    minWidth: 300,
    minHeight: 260,
    skipTaskbar: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.loadFile('index.html');

  win.on('closed', () => {
    win = null;
  });
}

function createSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }

  settingsWin = new BrowserWindow({
    width: 340,
    height: 520,
    resizable: true,
    maximizable: true,
    minimizable: false,
    title: '設置',
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  settingsWin.setMenu(null);
  settingsWin.loadFile('settings.html');

  settingsWin.on('closed', () => {
    settingsWin = null;
  });
}

// 獨立的結果小窗（不依附主視窗）
function createPopupWindow(title, text, kind) {
  const pop = new BrowserWindow({
    width: 480,
    height: 540,
    minWidth: 240,
    minHeight: 200,
    title: title || '結果',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'popup-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  pop.setMenu(null);
  pop.on('closed', () => {
    popups = popups.filter((p) => p !== pop);
  });
  popups.push(pop);
  pop.loadFile('popup.html').then(() => {
    pop.webContents.send('popup-show', { title: title || '', text: text || '', kind: kind || '' });
  });
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray-32.png'));
  tray = new Tray(icon);
  tray.setToolTip('TarotPro');
  // 點擊托盤圖示：重新顯示主視窗（最小化/隱藏後可由此恢復）
  tray.on('click', () => {
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
    } else {
      createWindow();
    }
  });
  const menu = Menu.buildFromTemplate([
    {
      label: '顯示主視窗',
      click: () => {
        if (win && !win.isDestroyed()) {
          win.show();
          win.focus();
        } else {
          createWindow();
        }
      }
    },
    {
      label: '設置',
      click: () => {
        createSettingsWindow();
      }
    },
    {
      label: '重置窗口',
      click: () => {
        resetWindow();
      }
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(menu);
}

// 將主視窗重新定位到初始位置（右下角）；若已關閉則重新建立
function resetWindow() {
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  const { width, height } = screen.getPrimaryDisplay().workArea;
  const config = readConfig();
  const presetName = WINDOW_PRESETS[config.windowPreset] ? config.windowPreset : 'standard';
  const preset = WINDOW_PRESETS[presetName];
  win.setBounds({
    width: preset.width,
    height: preset.height,
    x: width - preset.width - 12,
    y: height - preset.height - 12
  });
  win.show();
  win.focus();
}

function getToastWindow() {
  if (toastWin && !toastWin.isDestroyed()) return toastWin;
  toastWin = new BrowserWindow({
    width: 320,
    height: 40,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'toast-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  toastWin.loadFile('toast-window.html');
  toastWin.on('closed', () => {
    toastWin = null;
  });
  return toastWin;
}

// 顯示通知視窗（獨立於主視窗，避免主視窗過小無法完整顯示）
function showToastMessage(message, durationMs) {
  const toast = getToastWindow();
  const ttl = typeof durationMs === 'number' && durationMs > 0 ? durationMs : 3000;
  clearTimeout(toastTimer);

  // 將通知視窗置於主視窗上方，超出螢幕時靠螢幕底部
  positionToastWindow(toast);

  const send = () => toast.webContents.send('toast-show', message);
  if (toast.webContents.isLoading()) {
    toast.webContents.once('did-finish-load', send);
  } else {
    send();
  }
  toast.show();
  toastTimer = setTimeout(() => {
    if (toastWin && !toastWin.isDestroyed()) toastWin.hide();
  }, ttl);
}

// 通知視窗位置：主視窗正上方（與主視窗同寬對齊），超高時貼螢幕底部
function positionToastWindow(toast) {
  const { width: screenW, height: screenH } = screen.getPrimaryDisplay().workArea;
  let x = screenW - 320 - 12;
  let y = screenH - 40 - 12;
  if (win && !win.isDestroyed()) {
    const b = win.getBounds();
    x = b.x + b.width - 320;
    y = b.y - 40 - 8;
    if (y < 0) y = screenH - 40 - 12;
  }
  toast.setBounds({ x, y, width: 320, height: 40 });
}

ipcMain.on('toast-dismiss', () => {
  clearTimeout(toastTimer);
  if (toastWin && !toastWin.isDestroyed()) toastWin.hide();
});

// 通知視窗根據文字寬度自適應調整大小（最多 80% 螢幕寬）
ipcMain.on('toast-resize', (_e, contentWidth) => {
  if (!toastWin || toastWin.isDestroyed()) return;
  const { width: screenW, height: screenH } = screen.getPrimaryDisplay().workArea;
  const w = Math.max(40, Math.min(Math.round(contentWidth), Math.floor(screenW * 0.8)));
  let x = screenW - w - 12;
  let y = toastWin.getBounds().y;
  if (win && !win.isDestroyed()) {
    const b = win.getBounds();
    x = b.x + b.width - w;
    if (b.y - 40 - 8 < 0) y = screenH - 40 - 12;
  }
  toastWin.setBounds({ x, y, width: w, height: 40 });
});

ipcMain.on('show-toast', (_e, message, durationMs) => {
  showToastMessage(message, durationMs);
});

// 主題刷新：通知主視窗強制保存後重載，以套用新主題
ipcMain.handle('theme-refresh', () => {
  if (win && !win.isDestroyed()) {
    win.webContents.send('theme-refresh');
    return true;
  }
  return false;
});

// 開啟獨立結果小窗
ipcMain.handle('open-popup', (_e, payload) => {
  createPopupWindow(payload && payload.title, payload && payload.text, payload && payload.kind);
  return true;
});

// 主視窗最小化（縮到工作列，可點工作列/托盤圖示恢復）
ipcMain.on('window-minimize', () => {
  if (win && !win.isDestroyed()) {
    win.minimize();
  }
});

app.whenReady().then(() => {
  createWindow();
  createTray();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});

// 結束前確認所有歷史記錄寫入都已完成，避免關閉時遺失剛保存的內容
let quitFlushed = false;
app.on('before-quit', (event) => {
  if (quitFlushed) return;
  event.preventDefault();
  historyStore.flush().then(
    () => {
      quitFlushed = true;
      app.quit();
    },
    () => {
      quitFlushed = true;
      app.quit();
    }
  );
});

// 窗口尺寸
ipcMain.handle('window-get-presets', () => {
  const config = readConfig();
  const current = WINDOW_PRESETS[config.windowPreset] ? config.windowPreset : 'standard';
  return { presets: WINDOW_PRESETS, current };
});

ipcMain.handle('window-set-preset', (_e, presetName) => {
  const preset = WINDOW_PRESETS[presetName];
  if (!preset) return false;
  const config = readConfig();
  config.windowPreset = presetName;
  writeConfig(config);

  if (win && !win.isDestroyed()) {
    const { width, height } = screen.getPrimaryDisplay().workArea;
    win.setBounds({
      width: preset.width,
      height: preset.height,
      x: width - preset.width - 12,
      y: height - preset.height - 12
    });
  }
  return true;
});

// 塔羅歷史記錄
ipcMain.handle('history-get-all', () => {
  return readHistory();
});

ipcMain.handle('history-add', (_e, entry) => {
  return historyStore.add(entry);
});

// 更新某個輪次的牌面清單（每次抽一張後累加）
ipcMain.handle('history-update-cards', (_e, { roundId, cards }) => {
  if (!roundId) return false;
  return historyStore.updateCards({ roundId, cards });
});

ipcMain.handle('history-update-interpretation', (_e, { roundId, cards, interpretation }) => {
  return historyStore.updateInterpretation({ roundId, cards, interpretation });
});

// 保存牌陣（含解牌結果，如有）；以 roundId 為準 upsert
// 回傳 { ok, record } 或 { ok:false, error }，讓 renderer 能確認是否真的寫入成功
ipcMain.handle('history-save', async (_e, entry) => {
  try {
    const record = await historyStore.save(entry || {});
    return { ok: true, record };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

// 解牌日誌
ipcMain.handle('interpret-log-add', (_e, entry) => {
  const log = readInterpretLog();
  const item = {
    time: entry.time || new Date().toISOString(),
    roundId: entry.roundId || '',
    cards: entry.cards || '',
    input: entry.input || [],
    output: entry.output || ''
  };
  log.push(item);
  writeInterpretLog(log);
  return item;
});

ipcMain.handle('interpret-log-get-all', () => {
  return readInterpretLog();
});
