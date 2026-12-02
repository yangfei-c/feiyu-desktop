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
const preferencesContent = byId('preferences-content');
const chooser = byId('capture-picker');
const choices = byId('windows');

const state = {
  mode: '',
  wide: false,
  attachment: null,
  currentReply: null,
  pending: false,
  capturing: false,
  snipping: false,
  screenshotMenuOpen: false,
  clearing: false,
  draftGeneration: 0,
  hasHistory: false,
  notice: '',
  renderTimer: null,
  currentOutput: '',
  savedTheme: 'white',
  dockEdge: ''
};

function getState() { return state; }
function setState(patch) { Object.assign(state, patch); }

function updateClearButton() {
  clearChat.disabled = state.clearing || state.capturing || !(state.hasHistory || state.attachment || question.value);
}

function syncWindowLayout() {
  if (shell.hidden) return;
  const next = { panel: state.mode, wide: state.wide, attachment: !!state.attachment, screenshotMenu: state.screenshotMenuOpen };
  if (state.mode === 'settings') {
    next.settingsHeight = Math.ceil(
      preferencesContent.getBoundingClientRect().height +
      panel.querySelector('.panel-head').getBoundingClientRect().height +
      byId('notice').getBoundingClientRect().height +
      byId('preferences-footer').getBoundingClientRect().height + 2
    );
  }
  api.window.layout(next);
}

function render() {
  if (state.mode !== 'settings') document.documentElement.dataset.theme = state.savedTheme;
  panel.hidden = !state.mode;
  panel.dataset.mode = state.mode;
  thread.hidden = state.mode !== 'chat';
  preferences.hidden = state.mode !== 'settings';
  chooser.hidden = state.mode !== 'capture';
  byId('panel-title').textContent = { chat: '回答', settings: '设置', capture: '选择窗口' }[state.mode] || '回答';
  byId('toggle-wide').hidden = state.mode !== 'chat';
  byId('toggle-wide').textContent = state.wide ? '⤡' : '⤢';
  byId('preset-bar').hidden = state.mode !== 'chat';
  byId('collapse').hidden = state.mode === 'settings';
  byId('reopen').hidden = !!state.mode || !state.hasHistory;
  byId('notice').hidden = !state.notice;
  byId('notice').textContent = state.notice;
  byId('attachment').hidden = !state.attachment;
  byId('attachment-name').textContent = state.attachment?.label || '';
  byId('attachment-name').title = state.attachment?.label || '';
  if (state.attachment) {
    if (byId('thumb').getAttribute('src') !== state.attachment.url) byId('thumb').src = state.attachment.url;
  } else byId('thumb').removeAttribute('src');
  byId('send').hidden = state.pending && !!state.currentReply;
  byId('send').disabled = state.pending || state.capturing || state.clearing;
  byId('stop').hidden = !state.pending || !state.currentReply;
  screenshotMenu.hidden = !state.screenshotMenuOpen;
  screenshotToggle.setAttribute('aria-expanded', String(state.screenshotMenuOpen));
  screenshotToggle.disabled = state.capturing || state.snipping || state.clearing;
  windowCapture.disabled = state.capturing || state.pending || state.clearing;
  byId('capture-confirm').disabled = state.capturing || !choices.value;
  updateClearButton();
  syncWindowLayout();
}

function showNotice(message, open = false) {
  state.notice = message;
  if (open && !state.mode) state.mode = 'chat';
  render();
}

function collapse() {
  state.mode = '';
  state.screenshotMenuOpen = false;
  state.notice = '';
  render();
  question.focus();
}

function back() {
  state.mode = state.hasHistory ? 'chat' : '';
  state.notice = '';
  render();
  question.focus();
}

const viewContext = { api, byId, getState, setState, render, syncWindowLayout, showNotice, back };
const settingsView = window.FeiyuSettingsView(viewContext);
const captureView = window.FeiyuCaptureView(viewContext);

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
  if (state.pending || state.capturing || state.clearing) return;
  const value = question.value.trim();
  const submitted = state.attachment;
  if (!value && !submitted) return;
  question.value = '';
  state.attachment = null;
  state.notice = '';
  state.screenshotMenuOpen = false;
  state.pending = true;
  state.hasHistory = true;
  state.mode = 'chat';
  const prompt = addTurn('user', value + (submitted ? (value ? '\n' : '') + '图片 · ' + submitted.label : ''));
  const reply = addTurn('assistant', '正在回答…');
  state.currentReply = reply;
  state.currentOutput = '';
  render();
  requestAnimationFrame(scrollToEnd);
  try {
    const result = await api.chat.send({ text: value, image: submitted?.url });
    if (state.clearing || state.currentReply !== reply) return;
    if (result.stopped) showAnswer(reply, state.currentOutput || '已停止回答。');
    else showAnswer(reply, result.text);
  } catch (error) {
    if (state.clearing || state.currentReply !== reply) return;
    if (!question.value) question.value = value;
    if (!state.attachment) state.attachment = submitted;
    if (!state.currentOutput) {
      reply.remove();
      prompt.remove();
    } else {
      showAnswer(reply, state.currentOutput);
      reply.classList.add('failed');
    }
    state.hasHistory = !!thread.childElementCount;
    showNotice(error.message, true);
  } finally {
    clearTimeout(state.renderTimer);
    state.renderTimer = null;
    state.currentReply = null;
    state.pending = false;
    render();
  }
});

api.chat.onDelta(part => {
  if (!state.currentReply || state.clearing) return;
  state.currentOutput += part;
  if (state.renderTimer) return;
  state.renderTimer = setTimeout(() => {
    state.renderTimer = null;
    if (state.currentReply && !state.clearing) showAnswer(state.currentReply, state.currentOutput);
  }, 80);
});

question.addEventListener('input', updateClearButton);
clearChat.addEventListener('click', async () => {
  if (state.clearing || state.capturing) return;
  state.clearing = true;
  render();
  try {
    await api.chat.reset();
    state.draftGeneration++;
    state.currentReply = null;
    state.currentOutput = '';
    thread.replaceChildren();
    question.value = '';
    state.attachment = null;
    state.hasHistory = false;
    collapse();
  } catch (error) { showNotice(error.message, true); }
  finally { state.clearing = false; render(); }
});

const PRESET_PROMPTS = {
  translate: '请把以下内容准确翻译为中/英文（中文译为自然英文，英文译为流畅简体中文）：',
  latex: '请将图中或下文中的数学公式转为标准 LaTeX 代码块，并简述核心符号含义：',
  code: '请排查以下代码的错误或隐患，直接给出原因与修复后的代码：',
  polish: '请将以下文字润色为简洁、专业的学术/书面表达，仅保留核心原意：',
  summary: '请用 3 条以内精炼要点概括以下内容的核心结论：'
};

byId('preset-bar').addEventListener('click', event => {
  const btn = event.target.closest('[data-preset]');
  if (!btn || state.pending || state.capturing || state.clearing) return;
  const prefix = PRESET_PROMPTS[btn.dataset.preset];
  if (!prefix) return;
  const current = question.value.trim();
  question.value = current ? `${prefix}\n${current}` : prefix;
  updateClearButton();
  if (current || state.attachment) byId('composer').requestSubmit();
  else question.focus();
});

byId('img-ocr').addEventListener('click', () => {
  if (!state.attachment || state.pending) return;
  question.value = '请精准提取图片中的全部文字与表格内容（表格用 Markdown 输出）。';
  byId('composer').requestSubmit();
});

byId('img-latex').addEventListener('click', () => {
  if (!state.attachment || state.pending) return;
  question.value = '请识别图片中的所有数学公式，先用 ```latex 代码块输出标准 LaTeX 代码，再简述关键符号。';
  byId('composer').requestSubmit();
});

byId('toggle-wide').addEventListener('click', () => {
  state.wide = !state.wide;
  render();
});

byId('collapse').addEventListener('click', collapse);
byId('reopen').addEventListener('click', () => { state.mode = 'chat'; render(); scrollToEnd(); question.focus(); });
byId('remove-image').addEventListener('click', () => { state.attachment = null; render(); question.focus(); });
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
  if (state.screenshotMenuOpen && event.key === 'Escape') {
    event.preventDefault();
    captureView.setScreenshotMenu(false, true);
    return;
  }
  if (state.screenshotMenuOpen && screenshotMenu.contains(event.target) && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    (event.target === regionCapture && !windowCapture.disabled ? windowCapture : regionCapture).focus();
    return;
  }
  if (event.key === 'Escape') {
    if (state.mode) collapse();
    else if (state.dockEdge && !shell.hidden) api.window.toggle();
  }
  if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) event.preventDefault();
});

api.window.onPlacement(({ placement, edge, retracted }) => {
  const reopening = shell.hidden && !retracted;
  state.dockEdge = edge;
  shell.classList.toggle('down', placement === 'down');
  shell.hidden = retracted;
  edgeHandle.hidden = !retracted;
  edgeHandle.dataset.side = edge;
  grip.title = edge ? '点击收纳，拖动可移出屏幕边缘' : '拖动移动悬浮条，贴边可收纳';
  if (reopening) syncWindowLayout();
});
api.window.onFocus(() => { captureView.setScreenshotMenu(false); question.focus(); });
api.window.onSelection(({ text }) => {
  if (!text) return;
  captureView.setScreenshotMenu(false);
  const normalized = text.replace(/\r?\n+/g, ' ').trim();
  const draft = question.value.trim();
  question.value = draft ? `${draft} ${normalized}` : normalized;
  state.mode = 'chat';
  state.notice = '已捕获划词内容（Alt+D）：按 Enter 直接提问，或点上方快捷指令';
  render();
  question.focus();
  question.setSelectionRange(question.value.length, question.value.length);
});
api.window.onSettings(settingsView.openSettings);
api.window.onNotice(message => showNotice(message, true));
api.settings.read().then(values => {
  state.savedTheme = values.theme;
  if (state.mode !== 'settings') document.documentElement.dataset.theme = state.savedTheme;
}).catch(() => {});
api.chat.history().then(items => {
  if (!Array.isArray(items) || !items.length) return;
  for (const turn of items) {
    const el = addTurn(turn.role === 'user' ? 'user' : 'assistant', '');
    if (turn.role === 'assistant') showAnswer(el, turn.content || '');
    else el.textContent = turn.content || '';
  }
  state.hasHistory = true;
  render();
}).catch(() => {});
render();
