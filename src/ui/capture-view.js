'use strict';

window.FeiyuCaptureView = function createCaptureView(ctx) {
  const { api, byId, getState, setState, render, showNotice, back } = ctx;
  const question = byId('question');
  const screenshotToggle = byId('screenshot-toggle');
  const screenshotMenu = byId('screenshot-menu');
  const regionCapture = byId('snipaste');
  const windowCapture = byId('capture');
  const chooser = byId('capture-picker');
  const choices = byId('windows');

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
    return canvas.toDataURL('image/jpeg', 0.9);
  }

  question.addEventListener('paste', async event => {
    const data = event.clipboardData;
    if (!data) return;
    const file = Array.from(data.items).find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile()
      || Array.from(data.files).find(item => item.type.startsWith('image/'));
    if (!file) return;
    event.preventDefault();
    const generation = getState().draftGeneration;
    try {
      if (!/^image\/(?:png|jpeg|gif|webp|bmp|x-ms-bmp|avif)$/.test(file.type)) throw new Error('请粘贴 PNG、JPEG 或常见格式的图片。');
      if (file.size > 25 * 1024 * 1024) throw new Error('图片超过 25 MB，请先缩小后粘贴。');
      const bitmap = await createImageBitmap(file);
      try {
        if (generation !== getState().draftGeneration) return;
        setState({ attachment: { url: imageData(bitmap, bitmap.width, bitmap.height, true), label: '粘贴的图片' }, notice: '' });
        render();
      } finally {
        bitmap.close();
      }
    } catch (error) {
      if (generation === getState().draftGeneration) showNotice(error.message || '无法读取剪贴板图片。', true);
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
      setState({ attachment: { url: imageData(video, video.videoWidth, video.videoHeight, true), label: name }, notice: '' });
      if (getState().mode === 'capture') back();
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
    setState({
      mode: 'capture',
      notice: windows.length ? '' : '没有可用窗口。你也可以复制一张截图后按 Ctrl+V。'
    });
    render();
    if (windows.length) choices.focus();
  }

  async function grabWindow(id) {
    const st = getState();
    if (st.capturing || st.pending || st.clearing) return;
    setState({ screenshotMenuOpen: false, capturing: true });
    render();
    try {
      const source = id ? await api.capture.choose(id) : await api.capture.recent();
      if (source.choices) showChoices(source.choices);
      else if (source.image) {
        setState({ attachment: { url: source.image, label: source.name }, notice: '' });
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
      setState({ capturing: false });
      render();
    }
  }

  function setScreenshotMenu(open, restoreFocus = false) {
    if (getState().screenshotMenuOpen === open) return;
    setState({ screenshotMenuOpen: open });
    render();
    if (open) regionCapture.focus();
    else if (restoreFocus) screenshotToggle.focus();
  }

  screenshotToggle.addEventListener('click', () => setScreenshotMenu(!getState().screenshotMenuOpen));
  screenshotToggle.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    setScreenshotMenu(true);
  });
  document.addEventListener('click', event => {
    if (getState().screenshotMenuOpen && !screenshotMenu.contains(event.target) && !screenshotToggle.contains(event.target)) {
      setScreenshotMenu(false);
    }
  });
  window.addEventListener('blur', () => setScreenshotMenu(false));

  windowCapture.addEventListener('click', () => grabWindow());
  regionCapture.addEventListener('click', async () => {
    const st = getState();
    if (st.snipping || st.clearing) return;
    setState({ snipping: true });
    setScreenshotMenu(false);
    try {
      const result = await api.capture.snipaste();
      question.placeholder = result?.tool === 'system' ? '已调起系统截图，框选后按 Ctrl+V 粘贴' : '截图后按 Ctrl+V 粘贴';
      setTimeout(() => { question.placeholder = '想问什么？'; }, 12000);
    } catch (error) {
      showNotice(error.message, true);
    } finally {
      setState({ snipping: false });
      render();
    }
  });

  chooser.addEventListener('submit', event => {
    event.preventDefault();
    if (choices.value) grabWindow(choices.value);
  });
  choices.addEventListener('change', render);
  byId('capture-back').addEventListener('click', back);

  return { setScreenshotMenu };
};
