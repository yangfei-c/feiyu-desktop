'use strict';

const MAX_REPLY = 36000;
const MAX_IMAGE_URL = 12 * 1024 * 1024;

function userContent(text, image) {
  if (typeof text !== 'string' || text.length > 10000) throw new Error('问题过长，请控制在 10000 字以内。');
  text = text.trim();
  if (!text && !image) throw new Error('请输入问题或附上图片。');
  if (!image) return text;
  if (typeof image !== 'string' || image.length > MAX_IMAGE_URL || !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) {
    throw new Error('图片太大或格式无效，请尝试较小的截图。');
  }
  return [
    { type: 'text', text: text || '请简要说明这张图的内容。' },
    { type: 'image_url', image_url: { url: image } }
  ];
}

async function ask(config, messages, signal, onDelta) {
  const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
  if (config.apiKey) headers.Authorization = 'Bearer ' + config.apiKey;
  const officialDeepSeek = new URL(config.baseUrl).hostname === 'api.deepseek.com';
  const content = messages.at(-1)?.content;
  const hasImage = Array.isArray(content) && content.some(part => part.type === 'image_url');
  const model = officialDeepSeek && config.model === 'deepseek-v4-pro' && hasImage ? 'deepseek-flash' : config.model;
  const body = { model, stream: true, max_tokens: 2048, messages };
  if (officialDeepSeek && (model === 'deepseek-flash' || model === 'deepseek-v4-pro')) {
    body.thinking = { type: 'disabled' };
  }

  const response = await fetch(config.baseUrl + '/chat/completions', {
    method: 'POST', headers, redirect: 'error', body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(90000)])
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 401 || response.status === 403) throw new Error('接口拒绝了请求，请检查 API Key 和模型权限。');
    if (response.status === 429) throw new Error('接口限流，请稍后重试。');
    if ([400, 404, 422].includes(response.status)) throw new Error('接口未接受请求，请检查 API 地址、模型和图片输入支持。');
    throw new Error('模型接口返回 HTTP ' + response.status + '。');
  }

  let full = '';
  function append(value) {
    if (typeof value !== 'string') return;
    const part = value.slice(0, MAX_REPLY - full.length);
    if (part) {
      full += part;
      onDelta(part);
    }
  }

  if (!(response.headers.get('content-type') || '').includes('text/event-stream')) {
    const json = await response.json();
    append(json.choices?.[0]?.message?.content);
  } else {
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    let pending = '';
    function processEvent(event) {
      const value = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n').trim();
      if (!value) return false;
      if (value === '[DONE]') return true;
      const chunk = JSON.parse(value);
      if (chunk.error) throw new Error('模型服务中断了回答，请重试。');
      append(chunk.choices?.[0]?.delta?.content);
      return full.length >= MAX_REPLY;
    }
    try {
      while (true) {
        const { value, done } = await reader.read();
        pending += decoder.decode(value, { stream: !done });
        const events = pending.split(/\r?\n\r?\n/);
        pending = events.pop();
        if (events.some(processEvent)) break;
        if (pending.length > 1024 * 1024) throw new Error('模型接口返回了无法处理的内容。');
        if (done) {
          if (pending.trim()) processEvent(pending);
          break;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }

  if (!full.trim()) throw new Error('模型没有返回可显示的内容。');
  return full;
}

module.exports = { userContent, ask };
