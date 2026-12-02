'use strict';

// Expose only the operations used by the floating bar.

const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, value) {
  const result = await ipcRenderer.invoke(channel, value);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

function listen(channel, callback) {
  ipcRenderer.on(channel, (_event, value) => callback(value));
}

contextBridge.exposeInMainWorld('feiyu', {
  window: {
    layout: value => ipcRenderer.send('window:layout', value),
    drag: action => ipcRenderer.send('window:drag', action),
    toggle: () => ipcRenderer.send('window:toggle-question'),
    onPlacement: callback => listen('window:placement', callback),
    onFocus: callback => listen('window:focus-question', callback),
    onSelection: callback => listen('window:selection', callback),
    onSettings: callback => listen('window:settings', callback),
    onNotice: callback => listen('window:notice', callback)
  },
  settings: { read: () => invoke('settings:read'), save: value => invoke('settings:save', value) },
  clipboard: { copy: value => invoke('clipboard:copy', value) },
  links: { open: value => invoke('links:open', value) },
  capture: {
    recent: () => invoke('capture:recent'),
    snipaste: () => invoke('capture:snipaste'),
    list: () => invoke('capture:list'),
    choose: id => invoke('capture:chosen', id),
    clear: () => invoke('capture:clear')
  },
  chat: {
    history: () => invoke('chat:history'),
    send: message => invoke('chat:send', message),
    stop: () => invoke('chat:stop'),
    reset: () => invoke('chat:reset'),
    onDelta: callback => listen('chat:delta', callback)
  }
});
