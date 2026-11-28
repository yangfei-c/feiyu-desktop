'use strict';

// Window position and API settings share the user's local configuration.

const fs = require('node:fs');
const path = require('node:path');
const { app, safeStorage } = require('electron');
const BAR_THEMES = new Set(['white', 'blue', 'mint', 'lavender', 'charcoal']);
const DEEPSEEK_URL = 'https://api.deepseek.com';
const PRESETS = new Set(['deepseek-flash', 'deepseek-v4-pro']);
const HOTKEYS = new Set(['Alt+Q', 'Alt+Space', 'CommandOrControl+Shift+Q']);

function normalizeBaseUrl(raw) {
  let url;
  try { url = new URL(String(raw).trim()); } catch { throw new Error('请输入有效的 API Base URL。'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash) {
    throw new Error('API 地址须使用 HTTPS，本机服务可以使用 HTTP。');
  }
  return url.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

function createSettings() {
  const directory = app.getPath('userData');
  const filename = path.join(directory, 'config.json');
  const historyFile = path.join(directory, 'history.json');
  let data = {
    modelChoice: 'deepseek-flash',
    deepSeekEncryptedKey: '',
    custom: { baseUrl: '', model: '', encryptedKey: '' },
    theme: 'white',
    hotkey: 'Alt+Q',
    saveHistory: false,
    anchor: null
  };
  try {
    const stored = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (BAR_THEMES.has(stored.theme)) data.theme = stored.theme;
    if (HOTKEYS.has(stored.hotkey)) data.hotkey = stored.hotkey;
    if (typeof stored.saveHistory === 'boolean') data.saveHistory = stored.saveHistory;
    if (Number.isFinite(stored.anchor?.x) && Number.isFinite(stored.anchor?.y)) {
      const { x, y, edge, displayId } = stored.anchor;
      data.anchor = { x: Math.round(x), y: Math.round(y) };
      if (edge === 'left' || edge === 'right') {
        data.anchor.edge = edge;
        if (Number.isInteger(displayId)) data.anchor.displayId = displayId;
      }
    }
    if (stored.modelChoice === 'custom' || PRESETS.has(stored.modelChoice)) {
      data.modelChoice = stored.modelChoice;
      if (typeof stored.deepSeekEncryptedKey === 'string') data.deepSeekEncryptedKey = stored.deepSeekEncryptedKey;
      if (typeof stored.custom?.model === 'string') data.custom.model = stored.custom.model;
      if (stored.custom?.baseUrl) {
        data.custom.baseUrl = normalizeBaseUrl(stored.custom.baseUrl);
        if (typeof stored.custom.encryptedKey === 'string') data.custom.encryptedKey = stored.custom.encryptedKey;
      }
    } else if (typeof stored.model === 'string' && stored.model.trim()) {
      const baseUrl = normalizeBaseUrl(stored.baseUrl || DEEPSEEK_URL);
      const encryptedKey = typeof stored.encryptedKey === 'string' ? stored.encryptedKey : '';
      if (new URL(baseUrl).origin === DEEPSEEK_URL) data.deepSeekEncryptedKey = encryptedKey;
      if (baseUrl === DEEPSEEK_URL && PRESETS.has(stored.model)) data.modelChoice = stored.model;
      else {
        data.modelChoice = 'custom';
        data.custom = { baseUrl, model: stored.model, encryptedKey };
      }
    }
  } catch {
    // The bar should open even when the settings file is absent or unreadable.
  }

  function write(next) {
    fs.mkdirSync(directory, { recursive: true });
    const temporary = filename + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', 'utf8');
    fs.renameSync(temporary, filename);
    data = next;
  }

  function publicSettings() {
    const { baseUrl, model, encryptedKey } = data.custom;
    return {
      modelChoice: data.modelChoice,
      hasDeepSeekKey: !!data.deepSeekEncryptedKey,
      custom: { baseUrl, model, hasKey: !!encryptedKey },
      theme: data.theme,
      hotkey: data.hotkey,
      saveHistory: data.saveHistory
    };
  }

  function readHistory() {
    if (!data.saveHistory) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
      return Array.isArray(parsed) ? parsed.slice(-20) : [];
    } catch {
      return [];
    }
  }

  function writeHistory(list) {
    if (!data.saveHistory || !Array.isArray(list) || !list.length) {
      try { fs.unlinkSync(historyFile); } catch {}
      return;
    }
    fs.mkdirSync(directory, { recursive: true });
    const temp = historyFile + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(list.slice(-20), null, 2) + '\n', 'utf8');
    fs.renameSync(temp, historyFile);
  }

  return {
    publicSettings,
    readHistory,
    writeHistory,
    anchor: () => data.anchor,
    saveAnchor(anchor) { write({ ...data, anchor }); },
    async save({ modelChoice, custom, theme, hotkey, saveHistory, apiKey, clearKey }) {
      const customSelected = modelChoice === 'custom';
      if (!customSelected && !PRESETS.has(modelChoice)) throw new Error('请选择支持的模型。');
      if (theme !== undefined && !BAR_THEMES.has(theme)) throw new Error('请选择支持的悬浮条颜色。');
      if (hotkey !== undefined && !HOTKEYS.has(hotkey)) throw new Error('请选择支持的唤醒快捷键。');
      apiKey = String(apiKey ?? '').trim();
      if (apiKey.length > 4096 || /[\r\n]/.test(apiKey)) throw new Error('API Key 格式不正确。');

      let connection;
      if (customSelected) {
        const baseUrl = normalizeBaseUrl(custom?.baseUrl ?? '');
        const model = String(custom?.model ?? '').trim();
        if (!model || model.length > 160) throw new Error('请输入有效的模型名称。');
        if (data.custom.encryptedKey && !apiKey && !clearKey &&
          new URL(baseUrl).origin !== new URL(data.custom.baseUrl).origin) {
          throw new Error('接口域名已变更，请填写新密钥或勾选清除原密钥。');
        }
        connection = { baseUrl, model };
      }

      let encryptedKey = clearKey ? '' : (customSelected ? data.custom.encryptedKey : data.deepSeekEncryptedKey);
      if (apiKey) {
        if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Windows 密钥加密暂不可用。');
        encryptedKey = (await safeStorage.encryptStringAsync(apiKey)).toString('base64');
      }
      const nextSaveHistory = typeof saveHistory === 'boolean' ? saveHistory : data.saveHistory;
      const next = {
        ...data,
        modelChoice,
        theme: theme ?? data.theme,
        hotkey: hotkey ?? data.hotkey,
        saveHistory: nextSaveHistory
      };
      if (customSelected) next.custom = { ...connection, encryptedKey };
      else next.deepSeekEncryptedKey = encryptedKey;
      write(next);
      if (!nextSaveHistory) {
        try { fs.unlinkSync(historyFile); } catch {}
      }
      return publicSettings();
    },
    async requestSettings() {
      const { modelChoice, custom, deepSeekEncryptedKey } = data;
      const profile = modelChoice === 'custom' ? custom : {
        baseUrl: DEEPSEEK_URL,
        model: modelChoice,
        encryptedKey: deepSeekEncryptedKey
      };
      if (!profile.baseUrl || !profile.model) throw new Error('请先在设置中填写自定义模型的接口地址和模型名称。');
      let apiKey = '';
      if (profile.encryptedKey) {
        try {
          const decrypted = await safeStorage.decryptStringAsync(Buffer.from(profile.encryptedKey, 'base64'));
          apiKey = decrypted.result;
          if (!apiKey) throw new Error('Unavailable');
        } catch {
          throw new Error('本机无法读取已保存的 API Key，请到设置重新填写。');
        }
      }
      return { baseUrl: profile.baseUrl, model: profile.model, apiKey };
    }
  };
}

module.exports = { createSettings };
