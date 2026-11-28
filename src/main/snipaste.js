'use strict';

const { execFile, spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const { shell } = require('electron');
const { helperPath } = require('./capture');

const exec = promisify(execFile);

function start(executable) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['snip', '-o', 'clipboard'], { windowsHide: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function openSystemSnip() {
  await shell.openExternal('ms-screenclip:');
  return { tool: 'system' };
}

async function openSnipaste() {
  let located = '';
  try {
    const result = await exec(helperPath(), ['--find-snipaste'], { windowsHide: true, timeout: 1800, maxBuffer: 8192 });
    located = result.stdout.trim();
  } catch {
    located = '';
  }

  const programs = [];
  if (located) {
    const installed = Buffer.from(located, 'base64').toString('utf8');
    if (path.isAbsolute(installed) && path.basename(installed).toLowerCase() === 'snipaste.exe') {
      programs.push(installed);
    }
  }
  if (process.env.LOCALAPPDATA) {
    const alias = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'Snipaste.exe');
    if (existsSync(alias) && !programs.includes(alias)) programs.push(alias);
  }
  for (const executable of programs) {
    try {
      await start(executable);
      return { tool: 'snipaste' };
    } catch { /* Try the Microsoft Store alias or fall back to Windows Snipping Tool. */ }
  }

  try {
    return await openSystemSnip();
  } catch {
    throw new Error('未能调起截图工具。请按 Win+Shift+S 或 F1 截图后，再按 Ctrl+V 粘贴。');
  }
}

module.exports = { openSnipaste };
