'use strict';

const { app } = require('electron');
const { existsSync } = require('node:fs');
const path = require('node:path');
const APP_ID = 'com.feiyu.desktop';

function createStartup() {
  const launcher = process.env.PORTABLE_EXECUTABLE_FILE;
  const available = !!(app.isPackaged && launcher && path.isAbsolute(launcher) && existsSync(launcher));

  function status() {
    return {
      startupAvailable: available,
      openAtLogin: available && app.getLoginItemSettings({ path: launcher }).executableWillLaunchAtLogin === true
    };
  }

  function set(openAtLogin) {
    if (!available) throw new Error('请使用便携版设置开机自启。');
    app.setLoginItemSettings({ name: APP_ID, path: launcher, openAtLogin });
    if (status().openAtLogin !== openAtLogin) throw new Error('Windows 未能更新开机自启，请在系统设置中检查。');
  }

  function migrate() {
    if (!available || status().openAtLogin) return;
    const items = app.getLoginItemSettings({ path: launcher }).launchItems ?? [];
    const old = items.find(item => item.name === APP_ID && item.scope === 'user' && item.enabled &&
      /^(?:Feiyu-Desktop-\d+\.\d+\.\d+-portable|飞羽桌面助手-\d+\.\d+\.\d+)\.exe$/i.test(path.basename(item.path)) &&
      path.resolve(item.path).toLowerCase() !== path.resolve(launcher).toLowerCase());
    if (old) set(true);
  }

  return { status, set, migrate };
}

module.exports = { APP_ID, createStartup };
