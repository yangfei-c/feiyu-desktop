'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  app, BrowserWindow, Menu, Tray, clipboard, globalShortcut, ipcMain, nativeImage, net, protocol, screen, shell
} = require('electron');
const { createSettings } = require('./settings');
const { createCapture } = require('./capture');
const { ask, userContent } = require('./ai');
const { openSnipaste } = require('./snipaste');
const { APP_ID, createStartup } = require('./startup');

const APP_URL = 'feiyu://app/';
const BAR_WIDTH = 390;
const BAR_HEIGHT = 46;
const ATTACHMENT_HEIGHT = 48;
const PANEL_HEIGHTS = { chat: 196, capture: 154, settings: 300 };
const MAX_SETTINGS_HEIGHT = 430;
const ICON = path.join(__dirname, '../assets/icon.png');
const ui = path.resolve(__dirname, '../ui');
const pages = new Map([
  ['/', path.join(ui, 'index.html')],
  ['/styles.css', path.join(ui, 'styles.css')],
  ['/renderer.js', path.join(ui, 'renderer.js')],
  ['/markdown-view.js', path.join(ui, 'markdown-view.js')],
  ['/markdown-it.js', require.resolve('markdown-it/browser')]
]);
const instructions = {
  role: 'system',
  content: '你是飞羽桌面助手。默认用简体中文短答：先给结论或可执行的下一步，通常用一小段或最多 3 个条目。仅在用户要求详细说明时展开。根据用户给出的文字和图片作答，看不清时请直接说。'
};

protocol.registerSchemesAsPrivileged([{ scheme: 'feiyu', privileges: { standard: true, secure: true } }]);

let window;
let tray;
let settings;
let startup;
let capture;
let controller;
let anchor;
let drag;
let layout = { panel: '', attachment: false, settingsHeight: 0 };
let placement = 'up';
let history = [];
let historyEndpoint = '';
let raiseTimer;
let suppressRaiseUntil = 0;

function isTrusted(frame) {
  return window && !window.isDestroyed() && frame === window.webContents.mainFrame && frame.url === APP_URL;
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, value) => {
    if (!isTrusted(event.senderFrame)) return { ok: false, error: '该请求无法使用。' };
    try { return { ok: true, value: await fn(value) }; }
    catch (error) { return { ok: false, error: error.message || '操作失败。' }; }
  });
}

function emit(channel, message) {
  if (window && !window.isDestroyed()) window.webContents.send(channel, message);
}

function keepAbove(raise = false) {
  if (!window || window.isDestroyed() || !window.isVisible()) return;
  if (!window.isAlwaysOnTop()) window.setAlwaysOnTop(true, 'pop-up-menu');
  if (raise) capture?.raise();
}

function onExternalFocus() {
  if (Date.now() < suppressRaiseUntil) return;
  keepAbove(true);
  clearTimeout(raiseTimer);
  raiseTimer = setTimeout(() => keepAbove(true), 120);
}

function positionWindow() {
  if (!window || window.isDestroyed()) return;
  const area = anchor ? screen.getDisplayNearestPoint({ x: Math.round(anchor.x + BAR_WIDTH / 2), y: Math.round(anchor.y + BAR_HEIGHT / 2) }).workArea
    : screen.getPrimaryDisplay().workArea;
  const width = Math.min(BAR_WIDTH, area.width);
  const x = Math.max(area.x, Math.min(area.x + area.width - width, anchor?.x ?? (area.x + area.width - width - 22)));
  const y = Math.max(area.y, Math.min(area.y + area.height - BAR_HEIGHT, anchor?.y ?? (area.y + area.height - BAR_HEIGHT - 22)));
  const panelHeight = layout.panel === 'settings' ? layout.settingsHeight : (PANEL_HEIGHTS[layout.panel] || 0);
  const desired = panelHeight + (layout.attachment ? ATTACHMENT_HEIGHT : 0);
  const above = y - area.y;
  const below = area.y + area.height - y - BAR_HEIGHT;
  placement = above >= desired || above >= below ? 'up' : 'down';
  const extra = Math.min(desired, placement === 'up' ? above : below);
  anchor = { x: Math.round(x), y: Math.round(y) };
  window.setBounds({ x: anchor.x, y: Math.round(placement === 'up' ? y - extra : y), width, height: BAR_HEIGHT + Math.round(extra) });
  if (window.isVisible()) keepAbove();
  emit('window:placement', placement);
}

function focusQuestion() {
  if (!window || window.isDestroyed()) return;
  if (!window.isVisible()) window.show();
  keepAbove();
  window.focus();
  emit('window:focus-question');
}

function registerIpc() {
  handle('settings:read', () => ({ ...settings.publicSettings(), ...startup.status() }));
  handle('settings:save', async value => {
    const saved = await settings.save(value);
    let startupError;
    try {
      const state = startup.status();
      if (state.startupAvailable && typeof value.openAtLogin === 'boolean' && value.openAtLogin !== state.openAtLogin) {
        startup.set(value.openAtLogin);
      }
    } catch (error) {
      startupError = error.message;
    }
    return { ...saved, ...startup.status(), startupError };
  });
  handle('clipboard:copy', text => {
    if (typeof text !== 'string' || text.length > 40000) throw new Error('复制内容无效。');
    clipboard.writeText(text);
  });
  handle('links:open', value => {
    if (typeof value !== 'string' || value.length > 8192) throw new Error('链接无效。');
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
      throw new Error('该链接无法打开。');
    }
    return shell.openExternal(url.href);
  });
  handle('capture:recent', () => capture.prepareRecent());
  handle('capture:list', () => capture.chooseList());
  handle('capture:chosen', id => capture.prepareChosen(id));
  handle('capture:clear', () => capture.clearTicket());
  handle('capture:snipaste', async () => {
    suppressRaiseUntil = Date.now() + 1800;
    clearTimeout(raiseTimer);
    await openSnipaste();
  });
  handle('chat:reset', () => {
    controller?.abort();
    history = [];
    historyEndpoint = '';
  });
  handle('chat:stop', () => controller?.abort());
  handle('chat:send', async ({ text, image }) => {
    if (controller) throw new Error('正在回答，请稍候。');
    const content = userContent(text, image);
    controller = new AbortController();
    const active = controller;
    try {
      const config = await settings.requestSettings();
      if (active.signal.aborted) return { stopped: true };
      if (!config.apiKey && new URL(config.baseUrl).hostname === 'api.deepseek.com') {
        emit('window:settings');
        throw new Error('请先填写 DeepSeek API Key。');
      }
      const historyForEndpoint = historyEndpoint === config.baseUrl ? history : [];
      let result;
      try {
        result = await ask(config, [instructions, ...historyForEndpoint, { role: 'user', content }], active.signal, delta => emit('chat:delta', delta));
      } catch (error) {
        if (active.signal.aborted) return { stopped: true };
        if (error.name === 'TimeoutError') throw new Error('请求超时，请重试。');
        if (error.name === 'TypeError') throw new Error('无法连接 API，请检查网络和接口地址。');
        if (error.name === 'SyntaxError') throw new Error('接口返回了无法识别的内容。');
        throw error;
      }
      if (active.signal.aborted) return { stopped: true };
      history = [
        ...historyForEndpoint,
        { role: 'user', content: typeof content === 'string' ? content : content[0].text },
        { role: 'assistant', content: result.slice(0, 12000) }
      ].slice(-12);
      historyEndpoint = config.baseUrl;
      return { text: result };
    } finally {
      controller = null;
    }
  });

  ipcMain.on('window:layout', (event, value) => {
    if (!isTrusted(event.senderFrame) || !value) return;
    const panel = typeof value.panel === 'string' && Object.hasOwn(PANEL_HEIGHTS, value.panel) ? value.panel : '';
    const attachment = value.attachment === true;
    const settingsHeight = panel === 'settings'
      ? (Number.isFinite(value.settingsHeight)
        ? Math.min(MAX_SETTINGS_HEIGHT, Math.max(180, Math.ceil(value.settingsHeight)))
        : PANEL_HEIGHTS.settings)
      : 0;
    if (layout.panel === panel && layout.attachment === attachment && layout.settingsHeight === settingsHeight) return;
    layout = { panel, attachment, settingsHeight };
    positionWindow();
  });

  ipcMain.on('window:drag', (event, action) => {
    if (!isTrusted(event.senderFrame)) return;
    if (action === 'start') drag = { cursor: screen.getCursorScreenPoint(), origin: { ...anchor }, moved: false };
    if (!drag) return;
    if (action === 'move') {
      const cursor = screen.getCursorScreenPoint();
      const dx = cursor.x - drag.cursor.x;
      const dy = cursor.y - drag.cursor.y;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      anchor = { x: drag.origin.x + dx, y: drag.origin.y + dy };
      positionWindow();
    }
    if (action === 'end') {
      if (drag.moved) {
        try { settings.saveAnchor(anchor); } catch { emit('window:notice', '未能保存悬浮条位置。'); }
      }
      drag = null;
    }
  });
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 20, height: 20 }));
  tray.setToolTip('飞羽 · 桌面 AI 助手');
  tray.on('click', focusQuestion);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '设置', click() { focusQuestion(); emit('window:settings'); } },
    { label: '退出', click: () => app.quit() }
  ]));
}

async function start() {
  if (process.platform !== 'win32') throw new Error('飞羽桌面助手目前仅支持 Windows。');
  app.setAppUserModelId(APP_ID);
  settings = createSettings();
  startup = createStartup();
  try { startup.migrate(); } catch { /* An unavailable startup setting must not prevent opening Feiyu. */ }
  anchor = settings.anchor();

  protocol.handle('feiyu', request => {
    const url = new URL(request.url);
    const file = pages.get(url.pathname);
    if (url.host !== 'app' || !file || request.method !== 'GET') return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });

  window = new BrowserWindow({
    width: BAR_WIDTH, height: BAR_HEIGHT, show: false, frame: false, transparent: true,
    alwaysOnTop: true, skipTaskbar: true, resizable: false, maximizable: false, fullscreenable: false,
    title: '飞羽 · 桌面 AI 助手', icon: ICON, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, '../preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));

  window.on('blur', onExternalFocus);
  capture = createCapture(window, isTrusted, onExternalFocus);
  registerIpc();
  createTray();
  positionWindow();

  screen.on('display-added', positionWindow);
  screen.on('display-removed', positionWindow);
  screen.on('display-metrics-changed', positionWindow);
  window.once('ready-to-show', () => {
    window.showInactive();
    keepAbove(true);
    if (!globalShortcut.register('Alt+Q', focusQuestion)) emit('window:notice', 'Alt+Q 已被占用，仍可点击输入条提问。');
  });
  await window.loadURL(APP_URL);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', focusQuestion);
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    clearTimeout(raiseTimer);
    controller?.abort();
    capture?.stop();
    globalShortcut.unregisterAll();
  });
  app.whenReady().then(start).catch(error => {
    require('electron').dialog.showErrorBox('飞羽启动失败', error.message);
    app.exit(1);
  });
}
