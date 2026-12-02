'use strict';

const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const {
  app, BrowserWindow, Menu, Tray, clipboard, globalShortcut, ipcMain, nativeImage, net, protocol, screen, shell
} = require('electron');
const { createSettings } = require('./settings');
const { createCapture, helperPath } = require('./capture');
const execFileAsync = promisify(execFile);
const { ask, userContent } = require('./ai');
const { openSnipaste } = require('./snipaste');
const { APP_ID, createStartup } = require('./startup');

const APP_URL = 'feiyu://app/';
const BAR_WIDTH = 390;
const WIDE_WIDTH = 600;
const BAR_HEIGHT = 46;
const EDGE_SNAP_DISTANCE = 16;
const EDGE_WIDTH = 12;
const EDGE_HEIGHT = 64;
const EDGE_WINDOW_WIDTH = 64;
const ATTACHMENT_HEIGHT = 48;
const SCREENSHOT_MENU_HEIGHT = 86;
const PANEL_HEIGHTS = { chat: 224, capture: 154, settings: 300 };
const WIDE_CHAT_HEIGHT = 400;
const MAX_SETTINGS_HEIGHT = 490;
const ICON = path.join(__dirname, '../assets/icon.png');
const ui = path.resolve(__dirname, '../ui');
const pages = new Map([
  ['/', path.join(ui, 'index.html')],
  ['/styles.css', path.join(ui, 'styles.css')],
  ['/renderer.js', path.join(ui, 'renderer.js')],
  ['/settings-view.js', path.join(ui, 'settings-view.js')],
  ['/capture-view.js', path.join(ui, 'capture-view.js')],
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
let retracted = false;
let edgeShaped = false;
let layout = { panel: '', attachment: false, screenshotMenu: false, settingsHeight: 0, wide: false };
let history = [];
let historyEndpoint = '';
let activeHotkey = '';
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

function activeDisplay() {
  if (!anchor) return screen.getPrimaryDisplay();
  const display = anchor.edge && screen.getAllDisplays().find(item => item.id === anchor.displayId);
  return display || screen.getDisplayNearestPoint({
    x: Math.round(anchor.x + BAR_WIDTH / 2), y: Math.round(anchor.y + BAR_HEIGHT / 2)
  });
}

function positionWindow(display = activeDisplay()) {
  if (!window || window.isDestroyed()) return;
  const area = display.workArea;
  const targetWidth = layout.wide && layout.panel === 'chat' ? WIDE_WIDTH : BAR_WIDTH;
  const width = Math.min(targetWidth, area.width);
  const right = area.x + area.width;
  const edge = anchor?.edge;
  const x = edge === 'left' ? area.x : edge === 'right' ? right - width
    : Math.max(area.x, Math.min(right - width, anchor?.x ?? (right - width - 22)));
  const y = Math.max(area.y, Math.min(area.y + area.height - BAR_HEIGHT, anchor?.y ?? (area.y + area.height - BAR_HEIGHT - 22)));
  anchor = { x, y, ...(edge ? { edge, displayId: display.id } : {}) };
  const panelHeight = layout.panel === 'settings'
    ? layout.settingsHeight
    : (layout.panel === 'chat' && layout.wide ? WIDE_CHAT_HEIGHT : (PANEL_HEIGHTS[layout.panel] || 0));
  const desired = panelHeight + (layout.attachment ? ATTACHMENT_HEIGHT : 0) +
    (layout.screenshotMenu ? SCREENSHOT_MENU_HEIGHT : 0);
  const above = y - area.y;
  const below = area.y + area.height - y - BAR_HEIGHT;
  const placement = above >= desired || above >= below ? 'up' : 'down';
  const extra = Math.min(desired, placement === 'up' ? above : below);
  if (retracted) {
    // Windows enforces a minimum native width. Restrict drawing and clicks to the edge handle.
    const hostWidth = Math.min(EDGE_WINDOW_WIDTH, area.width);
    const height = Math.min(EDGE_HEIGHT, area.height);
    const tabY = Math.max(area.y, Math.min(area.y + area.height - height, y + Math.floor((BAR_HEIGHT - height) / 2)));
    window.setBounds({ x: edge === 'left' ? area.x : right - hostWidth, y: tabY, width: hostWidth, height });
    const content = window.getContentBounds();
    window.setShape([{ x: edge === 'left' ? 0 : Math.max(0, content.width - EDGE_WIDTH), y: 0, width: EDGE_WIDTH, height: content.height }]);
    edgeShaped = true;
  } else {
    if (edgeShaped) {
      window.setShape([]);
      edgeShaped = false;
    }
    window.setBounds({ x, y: placement === 'up' ? y - extra : y, width, height: BAR_HEIGHT + extra });
  }
  if (window.isVisible()) keepAbove();
  emit('window:placement', { placement, edge: edge || '', retracted });
}

function focusQuestion() {
  if (drag || !window || window.isDestroyed()) return;
  if (retracted) {
    retracted = false;
    positionWindow();
  }
  if (!window.isVisible()) window.show();
  keepAbove();
  window.focus();
  emit('window:focus-question');
}

function retractToEdge() {
  if (!anchor?.edge || retracted) return;
  retracted = true;
  positionWindow();
  if (window.isFocused()) window.blur();
}

function toggleQuestion() {
  if (drag) return;
  if (anchor?.edge && !retracted) retractToEdge();
  else focusQuestion();
}

function nearbyEdge(leftGap, rightGap) {
  if (Math.min(leftGap, rightGap) > EDGE_SNAP_DISTANCE) return '';
  return leftGap <= rightGap ? 'left' : 'right';
}

function moveDrag(action) {
  if (action === 'start') {
    if (!drag) drag = { cursor: screen.getCursorScreenPoint(), origin: { ...anchor }, moved: false };
    return;
  }
  if (!drag) return;
  if (action === 'cancel') {
    anchor = drag.origin;
    drag = null;
    positionWindow();
    return;
  }
  if (action !== 'move' && action !== 'end') return;

  const cursor = screen.getCursorScreenPoint();
  const dx = cursor.x - drag.cursor.x;
  const dy = cursor.y - drag.cursor.y;
  if (!drag.moved && Math.hypot(dx, dy) < 5) {
    if (action === 'end') {
      drag = null;
      toggleQuestion();
    }
    return;
  }
  drag.moved = true;
  const display = screen.getDisplayNearestPoint(cursor);
  const area = display.workArea;
  const right = area.x + area.width;
  const next = { x: drag.origin.x + dx, y: drag.origin.y + dy };
  const edge = retracted
    ? nearbyEdge(cursor.x - area.x, right - cursor.x) || anchor.edge
    : action === 'end' && nearbyEdge(next.x - area.x, right - next.x - Math.min(BAR_WIDTH, area.width));
  anchor = edge ? { ...next, edge, displayId: display.id } : next;
  if (action === 'move') {
    positionWindow(display);
    return;
  }

  drag = null;
  if (retracted || !edge) {
    positionWindow(display);
    if (retracted && window.isFocused()) window.blur();
  } else {
    retractToEdge();
  }
  try { settings.saveAnchor(anchor); } catch { emit('window:notice', '未能保存悬浮条位置。'); }
}

let selectionBusy = false;

async function grabGlobalSelection() {
  if (selectionBusy || !window || window.isDestroyed()) return;
  selectionBusy = true;
  const prevFormats = clipboard.availableFormats();
  const hasFileDrop = prevFormats.some(f => /file|uri-list|hdrop/i.test(f));
  const hadImage = prevFormats.some(f => f.startsWith('image/'));
  const prevImage = hadImage ? clipboard.readImage() : null;
  const prevText = clipboard.readText();
  const prevHtml = clipboard.readHTML();
  const prevRtf = clipboard.readRTF();

  if (hasFileDrop) {
    focusQuestion();
    emit('window:notice', '剪贴板当前为文件，已跳过自动划词以免覆盖文件剪贴板。');
    selectionBusy = false;
    return;
  }

  let copiedNew = false;
  try {
    await execFileAsync(helperPath(), ['--copy-selection'], { windowsHide: true, timeout: 1500 });
    copiedNew = true;
    const captured = clipboard.readText().trim();
    focusQuestion();
    if (captured) {
      emit('window:selection', { text: captured.slice(0, 6000) });
    } else {
      emit('window:notice', '未检测到选中文本，请先划选文字再按 Alt+D。');
    }
  } catch (err) {
    focusQuestion();
    if (err && (err.code === 3 || err.code === 4)) {
      emit('window:notice', '未检测到选中文本，请先划选文字再按 Alt+D。');
    } else {
      emit('window:notice', '读取划词内容失败，请手动复制粘贴。');
    }
  } finally {
    if (copiedNew) {
      try {
        if (hadImage && prevImage && !prevImage.isEmpty()) clipboard.writeImage(prevImage);
        else if (prevHtml || prevRtf) clipboard.write({ text: prevText, html: prevHtml || undefined, rtf: prevRtf || undefined });
        else clipboard.writeText(prevText);
      } catch {}
    }
    selectionBusy = false;
  }
}

function registerHotkey(accelerator) {
  if (activeHotkey) {
    globalShortcut.unregister(activeHotkey);
    activeHotkey = '';
  }
  const target = accelerator || 'Alt+Q';
  if (globalShortcut.register(target, toggleQuestion)) {
    activeHotkey = target;
    return { ok: true, hotkey: target };
  }
  return { ok: false, error: `${target.replace('CommandOrControl', 'Ctrl')} 已被其他软件占用，仍可点击输入条或屏幕边缘唤起。` };
}

function registerIpc() {
  handle('settings:read', () => ({ ...settings.publicSettings(), ...startup.status() }));
  handle('settings:save', async value => {
    const saved = await settings.save(value);
    let startupError;
    let hotkeyError;
    try {
      const state = startup.status();
      if (state.startupAvailable && typeof value.openAtLogin === 'boolean' && value.openAtLogin !== state.openAtLogin) {
        startup.set(value.openAtLogin);
      }
    } catch (error) {
      startupError = error.message;
    }
    if (saved.hotkey && saved.hotkey !== activeHotkey) {
      const reg = registerHotkey(saved.hotkey);
      if (!reg.ok) hotkeyError = reg.error;
    }
    return { ...saved, ...startup.status(), startupError, hotkeyError };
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
    return openSnipaste();
  });
  handle('chat:history', () => history);
  handle('chat:reset', () => {
    controller?.abort();
    history = [];
    historyEndpoint = '';
    settings.writeHistory([]);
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
      ].slice(-20);
      historyEndpoint = config.baseUrl;
      settings.writeHistory(history);
      return { text: result };
    } finally {
      controller = null;
    }
  });

  ipcMain.on('window:layout', (event, value) => {
    if (!isTrusted(event.senderFrame) || !value) return;
    const panel = typeof value.panel === 'string' && Object.hasOwn(PANEL_HEIGHTS, value.panel) ? value.panel : '';
    const attachment = value.attachment === true;
    const screenshotMenu = value.screenshotMenu === true;
    const wide = value.wide === true;
    const settingsHeight = panel === 'settings'
      ? (Number.isFinite(value.settingsHeight)
        ? Math.min(MAX_SETTINGS_HEIGHT, Math.max(180, Math.ceil(value.settingsHeight)))
        : PANEL_HEIGHTS.settings)
      : 0;
    if (layout.panel === panel && layout.attachment === attachment &&
        layout.screenshotMenu === screenshotMenu && layout.settingsHeight === settingsHeight &&
        layout.wide === wide) return;
    layout = { panel, attachment, screenshotMenu, settingsHeight, wide };
    positionWindow();
  });

  ipcMain.on('window:drag', (event, action) => {
    if (isTrusted(event.senderFrame)) moveDrag(action);
  });
  ipcMain.on('window:toggle-question', event => {
    if (isTrusted(event.senderFrame)) toggleQuestion();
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
  retracted = !!anchor?.edge;
  history = settings.readHistory();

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

  screen.on('display-added', () => positionWindow());
  screen.on('display-removed', () => positionWindow());
  screen.on('display-metrics-changed', () => positionWindow());
  window.webContents.on('did-finish-load', () => positionWindow());
  window.once('ready-to-show', () => {
    window.showInactive();
    keepAbove(true);
    const reg = registerHotkey(settings.publicSettings().hotkey);
    if (!reg.ok) emit('window:notice', reg.error);
    globalShortcut.register('Alt+D', grabGlobalSelection);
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
