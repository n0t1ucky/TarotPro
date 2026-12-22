'use strict';

// npm start / npm run dev 的啟動器
//
// 這支程式處理兩個會讓 `npm start`（直接跑 `electron .`）失敗的實際狀況：
//
//  1. 環境中帶有 ELECTRON_RUN_AS_NODE=1
//     有些工具鏈、代理程式或 IDE 會設定這個變數，而且會被子行程繼承。此時
//     electron.exe 會退化成「純 Node.js」執行，require('electron').app 變成
//     undefined，main.js 就會以
//     TypeError: Cannot read properties of undefined (reading 'getPath') 失敗。
//     → 這裡在啟動前明確移除該變數。
//
//  2. electron.exe 擺在某些目錄下會連「--version」都在啟動階段就被系統終止
//     （Windows 上表現為 exit code 0x80000003 / -2147483645，沒有任何輸出）。
//     已驗證檔案本身完好（SHA-256 與官方 checksums.json 一致）、換到任何其他
//     目錄就正常，因此這是「目錄位置」的問題，不是安裝損壞。
//     → 偵測到這種狀況時，自動把 Electron 執行檔複製到暫存目錄再從那裡啟動，
//       應用程式本身（app path）仍然指向專案目錄，行為與資料路徑完全不變。

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const verbose = !!process.env.TAROTPRO_DEBUG_START;
const log = (msg) => console.log('[start] ' + msg);

function resolveElectronDist() {
  // node_modules/electron/path.txt 記錄了執行檔名稱
  const distDir = path.join(projectRoot, 'node_modules', 'electron', 'dist');
  const exeName = process.platform === 'win32' ? 'electron.exe' : 'electron';
  return { distDir, binary: path.join(distDir, exeName) };
}

const { distDir, binary } = resolveElectronDist();

if (!fs.existsSync(binary)) {
  console.error('[start] 找不到 Electron 執行檔：' + binary);
  console.error('[start] 請先在專案目錄執行：npm install');
  process.exit(1);
}

const env = { ...process.env };
// 關鍵：拿掉會讓 Electron 變成純 Node 的變數
delete env.ELECTRON_RUN_AS_NODE;

const appArgs = [projectRoot, ...process.argv.slice(2)];

// 先確認這個路徑下的 electron.exe 真的能啟動（--version 只需幾百毫秒）
function binaryRuns(exePath) {
  try {
    const r = spawnSync(exePath, ['--version'], {
      env,
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    if (r.error) return { ok: false, reason: r.error.message };
    if (r.status === 0) return { ok: true, output: (r.stdout || '').trim() };
    return {
      ok: false,
      reason: 'exit code ' + r.status + (r.signal ? ' / signal ' + r.signal : '')
    };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

// 把 Electron 執行檔複製到一個已知可用的目錄，並回傳新的執行檔路徑
function stageFallbackBinary() {
  const versionText = (() => {
    try { return fs.readFileSync(path.join(distDir, 'version'), 'utf8').trim(); } catch (e) { return 'unknown'; }
  })();
  const stageRoot = path.join(os.tmpdir(), 'tarotpro-electron-' + versionText);
  const stagedExe = path.join(stageRoot, path.basename(binary));
  const marker = path.join(stageRoot, '.ready');

  if (fs.existsSync(marker) && fs.existsSync(stagedExe)) {
    if (verbose) log('使用既有暫存副本：' + stagedExe);
    return stagedExe;
  }

  if (verbose) log('目錄無法執行 Electron，改為複製到暫存目錄：' + stageRoot);
  fs.rmSync(stageRoot, { recursive: true, force: true });
  fs.mkdirSync(stageRoot, { recursive: true });
  for (const entry of fs.readdirSync(distDir)) {
    fs.cpSync(path.join(distDir, entry), path.join(stageRoot, entry), { recursive: true });
  }
  fs.writeFileSync(marker, new Date().toISOString(), 'utf8');
  return stagedExe;
}

let launchBinary = binary;
const probe = binaryRuns(binary);
if (!probe.ok) {
  log('此目錄下的 Electron 無法啟動（' + probe.reason + '），改用暫存目錄中的副本。');
  log('原因：本機這個資料夾位置會讓 Electron 在啟動階段被系統終止；程式與資料不會受影響。');
  try {
    launchBinary = stageFallbackBinary();
    const retry = binaryRuns(launchBinary);
    if (!retry.ok) {
      console.error('[start] 暫存副本仍無法啟動（' + retry.reason + '）。');
      console.error('[start] 建議把專案移到其他目錄（例如 C:\\Users\\' + (process.env.USERNAME || '你') + '\\Documents\\TarotProNew）再執行 npm start。');
      process.exit(1);
    }
  } catch (e) {
    console.error('[start] 無法建立暫存副本：' + e.message);
    console.error('[start] 建議把專案移到其他目錄後再執行 npm start。');
    process.exit(1);
  }
} else if (verbose) {
  log('Electron 可正常啟動：' + probe.output);
}

if (verbose) {
  log('electron : ' + launchBinary);
  log('app path : ' + projectRoot);
  log('args     : ' + JSON.stringify(appArgs.slice(1)));
  log('ELECTRON_RUN_AS_NODE (父行程) : ' + JSON.stringify(process.env.ELECTRON_RUN_AS_NODE));
  log('ELECTRON_RUN_AS_NODE (子行程) : ' + JSON.stringify(env.ELECTRON_RUN_AS_NODE));
}

const child = spawn(launchBinary, appArgs, {
  stdio: 'inherit',
  env,
  windowsHide: false,
  // 工作目錄維持在專案根目錄，讓應用程式內的相對路徑維持原本行為
  cwd: projectRoot
});

child.on('error', (err) => {
  console.error('[start] 啟動 Electron 失敗：' + err.message);
  process.exit(1);
});

child.on('close', (code, signal) => {
  if (code === null) {
    console.error('[start] Electron 被訊號中斷：' + signal);
    process.exit(1);
  }
  process.exit(code);
});
