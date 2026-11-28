'use strict';

window.FeiyuSettingsView = function createSettingsView(ctx) {
  const { api, byId, getState, setState, render, syncWindowLayout, showNotice, back } = ctx;
  const preferences = byId('preferences');
  const model = byId('model');
  const customModel = byId('custom-model');
  const themePalette = byId('theme-palette');
  const preferencesContent = byId('preferences-content');
  const openAtLogin = byId('open-at-login');
  const hotkeySelect = byId('hotkey');
  const saveHistorySwitch = byId('save-history');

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

  function updateKeyField(profile, hasKey) {
    byId(profile + '-key').placeholder = hasKey ? '留空保留已保存的密钥' : '输入 API Key';
    byId(profile + '-key-summary').hidden = !hasKey;
    byId(profile + '-clear-row').hidden = !hasKey;
    resetKeyDraft(profile);
    setKeyEditor(profile, !hasKey);
  }

  function previewTheme(theme) {
    preferences.elements.namedItem('bar-theme').value = theme;
    document.documentElement.dataset.theme = theme;
    byId('color-name').textContent = themePalette.querySelector('input:checked')?.getAttribute('aria-label') || '';
  }

  async function openSettings() {
    try {
      const values = await api.settings.read();
      model.value = values.modelChoice;
      byId('base-url').value = values.custom.baseUrl;
      customModel.value = values.custom.model;
      hotkeySelect.value = values.hotkey || 'Alt+Q';
      saveHistorySwitch.checked = Boolean(values.saveHistory);
      setState({ savedTheme: values.theme, notice: '', screenshotMenuOpen: false, mode: 'settings' });
      previewTheme(values.theme);
      updateStartup(values);
      updateModelFields();
      updateKeyField('deepseek', values.hasDeepSeekKey);
      updateKeyField('custom', values.custom.hasKey);
      render();
      preferences.focus({ preventScroll: true });
    } catch (error) {
      showNotice(error.message, true);
    }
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
  new ResizeObserver(() => {
    if (getState().mode === 'settings') syncWindowLayout();
  }).observe(preferencesContent);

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
        hotkey: hotkeySelect.value,
        saveHistory: saveHistorySwitch.checked,
        openAtLogin: openAtLogin.checked,
        apiKey: byId(profile + '-key').value,
        clearKey: byId(profile + '-clear-key').checked
      });
      setState({ savedTheme: saved.theme });
      updateKeyField('deepseek', saved.hasDeepSeekKey);
      updateKeyField('custom', saved.custom.hasKey);
      updateStartup(saved);
      const warnings = [saved.startupError, saved.hotkeyError].filter(Boolean).join(' ');
      if (warnings) showNotice('其他更改已保存。' + warnings);
      else back();
    } catch (error) {
      showNotice(error.message);
    } finally {
      submit.disabled = false;
    }
  });

  byId('settings-back').addEventListener('click', back);

  return { openSettings, preferencesContent };
};
