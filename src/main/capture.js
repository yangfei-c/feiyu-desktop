'use strict';

const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const readline = require('node:readline');
const { promisify } = require('node:util');
const { app, desktopCapturer } = require('electron');
const run = promisify(execFile);

function windowHandle(id) { return id.split(':')[1]; }

function helperPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'foreground.exe')
    : path.join(__dirname, '../../.cache/native/foreground.exe');
}

function createCapture(window, trustedFrame, onExternalFocus) {
  const executable = helperPath();
  let latest;
  let ticket;
  let offered = new Map();
  let offeredUntil = 0;
  const tracker = spawn(executable, [String(process.pid), windowHandle(window.getMediaSourceId())], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
  });
  tracker.on('error', () => {});
  tracker.stdin?.on('error', () => {});
  if (tracker.stdout) {
    readline.createInterface({ input: tracker.stdout }).on('line', value => {
      const match = value.trim().match(/^(-?\d+) (\d+)$/);
      if (match) {
        latest = { handle: match[1], pid: match[2] };
        onExternalFocus();
      }
    });
  }

  async function sources() {
    const ownId = window.getMediaSourceId();
    return (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } }))
      .filter(source => windowHandle(source.id) !== windowHandle(ownId) && source.name.trim());
  }

  function prepare(source) {
    ticket = { source, deadline: Date.now() + 12000 };
    return { name: source.name };
  }

  async function nativeSnapshot(candidate) {
    try {
      const { stdout } = await run(executable, ['--capture', candidate.handle, candidate.pid], {
        windowsHide: true, timeout: 2500, maxBuffer: 12 * 1024 * 1024
      });
      const [title, image] = stdout.trim().split(/\r?\n/);
      if (!title || !image || image.length > 11 * 1024 * 1024) return null;
      const format = image.startsWith('iVBOR') ? 'png' : image.startsWith('/9j/') ? 'jpeg' : '';
      return format ? { name: Buffer.from(title, 'base64').toString('utf8'), image: 'data:image/' + format + ';base64,' + image } : null;
    } catch {
      return null;
    }
  }

  window.webContents.session.setDisplayMediaRequestHandler((request, callback) => {
    const grant = ticket;
    if (!grant || Date.now() > grant.deadline || !trustedFrame(request.frame) || !request.videoRequested || request.audioRequested) {
      callback({});
      return;
    }
    ticket = null;
    callback({ video: grant.source });
  });

  return {
    raise() {
      if (tracker.stdin?.writable) tracker.stdin.write('raise\n');
    },
    async prepareRecent() {
      ticket = null;
      offered.clear();
      const candidate = latest;
      if (candidate) {
        const image = await nativeSnapshot(candidate);
        if (image) return image;
      }
      const windows = await sources();
      const source = windows.find(item => windowHandle(item.id) === candidate?.handle);
      if (source) return prepare(source);
      offered = new Map(windows.slice(0, 30).map(item => [item.id, item]));
      offeredUntil = Date.now() + 60000;
      return { choices: [...offered.values()].map(({ id, name }) => ({ id, name })) };
    },
    async chooseList() {
      ticket = null;
      offered = new Map((await sources()).slice(0, 30).map(item => [item.id, item]));
      offeredUntil = Date.now() + 60000;
      return [...offered.values()].map(({ id, name }) => ({ id, name }));
    },
    prepareChosen(id) {
      const source = offered.get(id);
      if (!source || Date.now() > offeredUntil) throw new Error('窗口列表已过期，请重新打开。');
      offered.clear();
      return prepare(source);
    },
    clearTicket() { ticket = null; },
    stop() { tracker.kill(); }
  };
}

module.exports = { createCapture, helperPath };
