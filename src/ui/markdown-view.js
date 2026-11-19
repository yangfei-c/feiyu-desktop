'use strict';

// Treat model replies as Markdown text, and never accept raw HTML from the provider.

(() => {
  const md = window.markdownit({ html: false, breaks: true, linkify: true, maxNesting: 16 });
  const escape = md.utils.escapeHtml;

  md.validateLink = value => {
    try {
      const url = new URL(value);
      return ['https:', 'http:'].includes(url.protocol) && !!url.hostname && !url.username && !url.password;
    } catch { return false; }
  };

  // Model responses do not load remote images.
  md.renderer.rules.image = (tokens, index) => escape(tokens[index].content || '图片');
  function renderCode(tokens, index) {
    const token = tokens[index];
    const label = token.info?.trim().split(/\s+/)[0]?.slice(0, 28) || '代码';
    return '<div class="code-block"><div class="code-title"><span>' + escape(label) +
      '</span><button type="button" class="quiet" data-copy-code>复制</button></div><pre><code>' +
      escape(token.content) + '</code></pre></div>\n';
  }
  md.renderer.rules.fence = renderCode;
  md.renderer.rules.code_block = renderCode;

  window.FeiyuMarkdown = text => md.render(text);
})();
