'use strict';

// UI state is kept in this renderer for the lifetime of the session.

const api = window.feiyu;
const byId = id => document.getElementById(id);
const shell = byId('shell');
const edgeHandle = byId('edge-handle');
const question = byId('question');
const clearChat = byId('clear-chat');
const screenshotToggle = byId('screenshot-toggle');
const screenshotMenu = byId('screenshot-menu');
const regionCapture = byId('snipaste');
const windowCapture = byId('capture');
const panel = byId('panel');
const thread = byId('thread');
const preferences = byId('preferences');
const model = byId('model');
const customModel = byId('custom-model');
const themePalette = byId('theme-palette');
const preferencesContent = byId('preferences-content');
const openAtLogin = byId('open-at-login');
const chooser = byId('capture-picker');
const choices = byId('windows');

let mode = '';
let attachment = null;
let currentReply = null;
let pending = false;
let capturing = false;
let snipping = false;
let screenshotMenuOpen = false;
let clearing = false;
let draftGeneration = 0;
let hasHistory = false;
let notice = '';
let renderTimer;
let currentOutput = '';
let savedTheme = 'white';
let dockEdge = '';

function render() {
  if (mode !== 'settings') document.documentElement.dataset.theme = savedTheme;
  panel.hidden = !mode;
  panel.dataset.mode = mode;
  thread.hidden = mode !== 'chat';
  preferences.hidden = mode !== 'settings';
  chooser.hidden = mode !== 'capture';
  byId('panel-title').textContent = { chat: '回答', settings: '设置', capture: '选择窗口' }[mode] || '回答';
  byId('collapse').hidden = mode === 'settings';
  byId('reopen').hidden = !!mode || !hasHistory;
  byId('notice').hidden = !notice;
  byId('notice').textContent = notice;
  byId('attachment').hidden = !attachment;
  byId('attachment-name').textContent = attachment?.label || '';
  byId('attachment-name').title = attachment?.label || '';
  if (attachment) {
    if (byId('thumb').getAttribute('src') !== attachment.url) byId('thumb').src = attachment.url;
  } else byId('thumb').removeAttribute('src');
  byId('send').hidden = pending && !!currentReply;
  byId('send').disabled = pending || capturing || clearing;
  byId('stop').hidden = !pending || !currentReply;
  screenshotMenu.hidden = !screenshotMenuOpen;
  screenshotToggle.setAttribute('aria-expanded', String(screenshotMenuOpen));
  screenshotToggle.disabled = capturing || snipping || clearing;
  windowCapture.disabled = capturing || pending || clearing;
  byId('capture-confirm').disabled = capturing || !choices.value;
  updateClearButton();
  syncWindowLayout();
}

function updateClearButton() {
  clearChat.disabled = clearing || capturing || !(hasHistory || attachment || question.value);
}

function syncWindowLayout() {
  if (shell.hidden) return;
  const next = { panel: mode, attachment: !!attachment, screenshotMenu: screenshotMenuOpen };
  if (mode === 'settings') {
    next.settingsHeight = Math.ceil(
      preferencesContent.getBoundingClientRect().height +
      panel.querySelector('.panel-head').getBoundingClientRect().height +
      byId('notice').getBoundingClientRect().height +
      byId('preferences-footer').getBoundingClientRect().height + 2
    );
  }
  api.window.layout(next);
}

function showNotice(message, open = false) {
  notice = message;
  if (open && !mode) mode = 'chat';
  render();
}

function collapse() {
  mode = '';
  screenshotMenuOpen = false;
  notice = '';
  render();
  question.focus();
}

function back() {
  mode = hasHistory ? 'chat' : '';
  notice = '';
  render();
  question.focus();
}

async function openSettings() {
  try {
    const values = await api.settings.read();
    model.value = values.modelChoice;
    byId('base-url').value = values.custom.baseUrl;
    customModel.value = values.custom.model;
    savedTheme = values.theme;
    previewTheme(savedTheme);
    updateStartup(values);
    updateModelFields();
    updateKeyField('deepseek', values.hasDeepSeekKey);
    updateKeyField('custom', values.custom.hasKey);
    notice = '';
    screenshotMenuOpen = false;
    mode = 'settings';
    render();
    preferences.focus({ preventScroll: true });
  } catch (error) {
    showNotice(error.message, true);
  }
}

function updateStartup(values) {
  openAtLogin.checked = values.openAtLogin;
  openAtLogin.disabled = !values.startupAvailable;
  byId('startup-hint').hidden = values.startupAvailable;
}

function updateModelFields() {
  const isCustom = model.value === 'custom';
  byId('custom-fields').hidden = byId('custom-fields').disabled = !isCustom;
  byId('deepseek-fields').hidden = byId('deepseek-fields').disabled = isCustom;
  byId('model-hint').hidden = model.value !== 'deepseek-v4-pro';
}

function updateKeyField(profile, hasKey) {
  byId(profile + '-key').placeholder = hasKey ? '留空保留已保存的密钥' : '输入 API Key';
  byId(profile + '-key-summary').hidden = !hasKey;
  byId(profile + '-clear-row').hidden = !hasKey;
  resetKeyDraft(profile);
  setKeyEditor(profile, !hasKey);
}

function resetKeyDraft(profile) {
  byId(profile + '-key').value = '';
  byId(profile + '-clear-key').checked = false;
}

function setKeyEditor(profile, open) {
  const editor = byId(profile + '-key-editor');
  const toggle = byId(profile + '-key-edit');
  editor.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = open ? '收起' : '修改';
}

function previewTheme(theme) {
  preferences.elements.namedItem('bar-theme').value = theme;
  document.documentElement.dataset.theme = theme;
  byId('color-name').textContent = themePalette.querySelector('input:checked')?.getAttribute('aria-label') || '';
}

for (const profile of ['deepseek', 'custom']) {
  byId(profile + '-key-edit').addEventListener('click', () => {
    const open = byId(profile + '-key-editor').hidden;
    setKeyEditor(profile, open);
    if (open) byId(profile + '-key').focus();
    else resetKeyDraft(profile);
  });
}

model.addEventListener('change', updateModelFields);
themePalette.addEventListener('change', event => previewTheme(event.target.value));
new ResizeObserver(() => { if (mode === 'settings') syncWindowLayout(); }).observe(preferencesContent);

preferences.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = preferences.querySelector('[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    const isCustom = model.value === 'custom';
    const profile = isCustom ? 'custom' : 'deepseek';
    const saved = await api.settings.save({
      modelChoice: model.value,
      custom: isCustom ? { baseUrl: byId('base-url').value, model: customModel.value } : undefined,
      theme: preferences.elements.namedItem('bar-theme').value,
      openAtLogin: openAtLogin.checked,
      apiKey: byId(profile + '-key').value,
      clearKey: byId(profile + '-clear-key').checked
    });
    savedTheme = saved.theme;
    updateKeyField('deepseek', saved.hasDeepSeekKey);
    updateKeyField('custom', saved.custom.hasKey);
    updateStartup(saved);
    if (saved.startupError) {
      showNotice('其他更改已保存。' + saved.startupError);
    } else back();
  } catch (error) {
    showNotice(error.message);
  } finally {
    submit.disabled = false;
  }
});

function imageData(source, width, height, png) {
  if (!width || !height) throw new Error('没有读取到图片内容。');
  const scale = Math.min(1, 2200 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { alpha: png });
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (png) {
    const encoded = canvas.toDataURL('image/png');
    if (encoded.length <= 11 * 1024 * 1024) return encoded;
  }
  return canvas.toDataURL('image/jpeg', .9);
}

question.addEventListener('paste', async event => {
  const data = event.clipboardData;
  if (!data) return;
  const file = Array.from(data.items).find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile()
    || Array.from(data.files).find(item => item.type.startsWith('image/'));
  if (!file) return;
  event.preventDefault();
  const generation = draftGeneration;
  try {
    if (!/^image\/(?:png|jpeg|gif|webp|bmp|x-ms-bmp|avif)$/.test(file.type)) throw new Error('请粘贴 PNG、JPEG 或常见格式的图片。');
    if (file.size > 25 * 1024 * 1024) throw new Error('图片超过 25 MB，请先缩小后粘贴。');
    const bitmap = await createImageBitmap(file);
    try {
      if (generation !== draftGeneration) return;
      attachment = { url: imageData(bitmap, bitmap.width, bitmap.height, true), label: '粘贴的图片' };
      notice = '';
      render();
    } finally {
      bitmap.close();
    }
  } catch (error) {
    if (generation === draftGeneration) showNotice(error.message || '无法读取剪贴板图片。', true);
  }
});

function captureFrame(video) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('没有收到窗口画面。')), 3000);
    video.requestVideoFrameCallback(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function openCaptureStream() {
  return new Promise((resolve, reject) => {
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error('窗口截图超时。'));
    }, 4500);
    navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 12 } }, audio: false }).then(stream => {
      clearTimeout(timer);
      if (expired) stream.getTracks().forEach(track => track.stop());
      else resolve(stream);
    }, error => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function captureSnapshot(name) {
  const stream = await openCaptureStream();
  const video = document.createElement('video');
  video.muted = true;
  video.srcObject = stream;
  try {
    const frameReady = captureFrame(video);
    await Promise.all([video.play(), frameReady]);
    attachment = { url: imageData(video, video.videoWidth, video.videoHeight, true), label: name };
    if (mode === 'capture') back();
    notice = '';
    render();
    question.focus();
  } finally {
    stream.getTracks().forEach(track => track.stop());
    video.srcObject = null;
  }
}

function showChoices(windows) {
  choices.replaceChildren();
  for (const item of windows) choices.add(new Option(item.name, item.id));
  mode = 'capture';
  notice = windows.length ? '' : '没有可用窗口。你也可以复制一张截图后按 Ctrl+V。';
  render();
  if (windows.length) choices.focus();
}

async function grabWindow(id) {
  if (capturing || pending || clearing) return;
  screenshotMenuOpen = false;
  capturing = true;
  render();
  try {
    const source = id ? await api.capture.choose(id) : await api.capture.recent();
    if (source.choices) showChoices(source.choices);
    else if (source.image) {
      attachment = { url: source.image, label: source.name };
      notice = '';
      question.focus();
    } else await captureSnapshot(source.name);
  } catch {
    try {
      showChoices(await api.capture.list());
      if (choices.options.length) showNotice('无法获取该窗口的画面，请重新选择，或粘贴截图。');
    } catch {
      showNotice('无法获取窗口画面，请用 Ctrl+V 粘贴截图。', true);
    }
  } finally {
    await api.capture.clear().catch(() => {});
    capturing = false;
    render();
  }
}

function addTurn(kind, text) {
  const item = document.createElement('div');
  item.className = 'turn ' + kind;
  item.textContent = text;
  thread.append(item);
  return item;
}

function scrollToEnd() {
  thread.scrollTop = thread.scrollHeight;
}

function showAnswer(item, text) {
  const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 45;
  if (window.FeiyuMarkdown) item.innerHTML = window.FeiyuMarkdown(text);
  else item.textContent = text;
  if (atBottom) scrollToEnd();
}

thread.addEventListener('click', async event => {
  const copy = event.target.closest('[data-copy-code]');
  const link = event.target.closest('a[href]');
  if (!copy && !link) return;
  event.preventDefault();
  try {
    if (link) await api.links.open(link.href);
    else {
      await api.clipboard.copy(copy.closest('.code-block').querySelector('code').textContent.trimEnd());
      copy.textContent = '已复制';
      setTimeout(() => { copy.textContent = '复制'; }, 1300);
    }
  } catch (error) { showNotice(error.message, true); }
});

byId('composer').addEventListener('submit', async event => {
  event.preventDefault();
  if (pending || capturing || clearing) return;
  const value = question.value.trim();
  const submitted = attachment;
  if (!value && !submitted) return;
  question.value = '';
  attachment = null;
  notice = '';
  screenshotMenuOpen = false;
  pending = true;
  hasHistory = true;
  mode = 'chat';
  const prompt = addTurn('user', value + (submitted ? (value ? '\n' : '') + '图片 · ' + submitted.label : ''));
  const reply = addTurn('assistant', '正在回答…');
  currentReply = reply;
  currentOutput = '';
  render();
  requestAnimationFrame(scrollToEnd);
  try {
    const result = await api.chat.send({ text: value, image: submitted?.url });
    if (clearing || currentReply !== reply) return;
    if (result.stopped) showAnswer(reply, currentOutput || '已停止回答。');
    else showAnswer(reply, result.text);
  } catch (error) {
    if (clearing || currentReply !== reply) return;
    if (!question.value) question.value = value;
    if (!attachment) attachment = submitted;
    if (!currentOutput) {
      reply.remove();
      prompt.remove();
    } else {
      showAnswer(reply, currentOutput);
      reply.classList.add('failed');
    }
    hasHistory = !!thread.childElementCount;
    showNotice(error.message, true);
  } finally {
    clearTimeout(renderTimer);
    renderTimer = null;
    currentReply = null;
    pending = false;
    render();
  }
});

api.chat.onDelta(part => {
  if (!currentReply || clearing) return;
  currentOutput += part;
  if (renderTimer) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    if (currentReply && !clearing) showAnswer(currentReply, currentOutput);
  }, 80);
});

question.addEventListener('input', updateClearButton);
clearChat.addEventListener('click', async () => {
  if (clearing || capturing) return;
  clearing = true;
  render();
  try {
    await api.chat.reset();
    draftGeneration++;
    currentReply = null;
    currentOutput = '';
    thread.replaceChildren();
    question.value = '';
    attachment = null;
    hasHistory = false;
    collapse();
  } catch (error) { showNotice(error.message, true); }
  finally { clearing = false; render(); }
});

function setScreenshotMenu(open, restoreFocus = false) {
  if (screenshotMenuOpen === open) return;
  screenshotMenuOpen = open;
  render();
  if (open) regionCapture.focus();
  else if (restoreFocus) screenshotToggle.focus();
}

screenshotToggle.addEventListener('click', () => setScreenshotMenu(!screenshotMenuOpen));
screenshotToggle.addEventListener('keydown', event => {
  if (event.key !== 'ArrowDown') return;
  event.preventDefault();
  setScreenshotMenu(true);
});
document.addEventListener('click', event => {
  if (screenshotMenuOpen && !screenshotMenu.contains(event.target) && !screenshotToggle.contains(event.target)) {
    setScreenshotMenu(false);
  }
});
window.addEventListener('blur', () => setScreenshotMenu(false));

windowCapture.addEventListener('click', () => grabWindow());
regionCapture.addEventListener('click', async () => {
  if (snipping || clearing) return;
  snipping = true;
  setScreenshotMenu(false);
  try {
    await api.capture.snipaste();
    question.placeholder = '截图后按 Ctrl+V 粘贴';
    setTimeout(() => { question.placeholder = '想问什么？'; }, 12000);
  } catch (error) { showNotice(error.message, true); }
  finally { snipping = false; render(); }
});
chooser.addEventListener('submit', event => { event.preventDefault(); if (choices.value) grabWindow(choices.value); });
choices.addEventListener('change', render);
byId('settings-back').addEventListener('click', back);
byId('capture-back').addEventListener('click', back);
byId('collapse').addEventListener('click', collapse);
byId('reopen').addEventListener('click', () => { mode = 'chat'; render(); scrollToEnd(); question.focus(); });
byId('remove-image').addEventListener('click', () => { attachment = null; render(); question.focus(); });
byId('stop').addEventListener('click', () => api.chat.stop().catch(error => showNotice(error.message, true)));

const grip = byId('brand');
function bindDrag(button) {
  let pointer = null;
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointer !== null) return;
    pointer = event.pointerId;
    button.setPointerCapture(pointer);
    api.window.drag('start');
  });
  button.addEventListener('pointermove', event => {
    if (pointer === event.pointerId) api.window.drag('move');
  });
  button.addEventListener('pointerup', event => {
    if (pointer !== event.pointerId) return;
    pointer = null;
    api.window.drag('end');
  });
  button.addEventListener('lostpointercapture', event => {
    if (pointer !== event.pointerId) return;
    pointer = null;
    api.window.drag('cancel');
  });
  button.addEventListener('click', event => { if (event.detail === 0) api.window.toggle(); });
}
bindDrag(grip);
bindDrag(edgeHandle);

document.addEventListener('keydown', event => {
  if (screenshotMenuOpen && event.key === 'Escape') {
    event.preventDefault();
    setScreenshotMenu(false, true);
    return;
  }
  if (screenshotMenuOpen && screenshotMenu.contains(event.target) && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    (event.target === regionCapture && !windowCapture.disabled ? windowCapture : regionCapture).focus();
    return;
  }
  if (event.key === 'Escape') {
    if (mode) collapse();
    else if (dockEdge && !shell.hidden) api.window.toggle();
  }
  if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) event.preventDefault();
});
api.window.onPlacement(({ placement, edge, retracted }) => {
  const reopening = shell.hidden && !retracted;
  dockEdge = edge;
  shell.classList.toggle('down', placement === 'down');
  shell.hidden = retracted;
  edgeHandle.hidden = !retracted;
  edgeHandle.dataset.side = edge;
  grip.title = edge ? '点击收纳，拖动可移出屏幕边缘' : '拖动移动悬浮条，贴边可收纳';
  if (reopening) syncWindowLayout();
});
api.window.onFocus(() => { setScreenshotMenu(false); question.focus(); });
api.window.onSettings(openSettings);
api.window.onNotice(message => showNotice(message, true));
api.settings.read().then(values => {
  savedTheme = values.theme;
  if (mode !== 'settings') document.documentElement.dataset.theme = savedTheme;
}).catch(() => {});
render();
