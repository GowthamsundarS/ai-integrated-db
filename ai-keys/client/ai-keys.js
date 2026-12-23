/* AI API Keys window — self-contained widget (vanilla JS, no dependencies).
 * Usage:
 *   <link rel="stylesheet" href="/ai-keys/ai-keys.css">
 *   <script src="/ai-keys/ai-keys.js" data-api-base="/api/ai"></script>
 * Options (script attributes): data-api-base, data-title, data-fab="false", data-manual.
 * Any element with [data-aik-open] opens the window. Emits "ai-keys:changed" on document.
 */
(function () {
  'use strict';

  const scriptEl = document.currentScript;
  const state = {
    apiBase: '/api/ai',
    initialized: false,
    providers: [],
    keys: [],
    selectedId: null,
    open: false,
    busy: false,
    previousFocus: null
  };
  let refs = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function currentProvider() {
    return state.providers.find(p => p.id === state.selectedId) || null;
  }

  async function requestJson(path, options) {
    let res;
    try {
      res = await fetch(state.apiBase + path, options);
    } catch (e) {
      throw new Error('Cannot reach the API key service: ' + e.message);
    }
    let data = {};
    try { data = await res.json(); } catch (_) {}
    if (!res.ok) throw new Error(data.error || `Request failed (HTTP ${res.status})`);
    return data;
  }

  function init(options) {
    if (state.initialized) return window.AiKeysWidget;
    const opts = options || {};
    state.apiBase = String(opts.apiBase || '/api/ai').replace(/\/+$/, '');
    state.initialized = true;
    mount(opts);
    return window.AiKeysWidget;
  }

  function mount(opts) {
    const showFab = opts.fab !== false;

    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'aik-fab';
    fab.setAttribute('data-aik-open', '');
    fab.setAttribute('aria-haspopup', 'dialog');
    fab.setAttribute('aria-controls', 'aik-modal');
    fab.innerHTML = '<span class="aik-fab-dot"></span><span class="aik-fab-label"></span><span class="aik-fab-count" hidden></span>';
    fab.querySelector('.aik-fab-label').textContent = opts.fabLabel || 'API Keys';
    if (!showFab) fab.hidden = true;

    const overlay = document.createElement('div');
    overlay.className = 'aik-overlay';
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="aik-modal" id="aik-modal" role="dialog" aria-modal="true" aria-labelledby="aik-title" tabindex="-1">
        <header class="aik-head">
          <div>
            <h2 id="aik-title">Connect your AI API keys</h2>
            <p class="aik-sub">Choose a provider and paste its API key. The models enabled for that key appear in the model list. Keys live only in server memory for this session and are never written to disk.</p>
          </div>
          <button type="button" class="aik-x" data-aik-close aria-label="Close">&times;</button>
        </header>
        <div class="aik-body">
          <section class="aik-section">
            <h3>Connected keys <span class="aik-mini">server session only</span></h3>
            <div class="aik-keys" data-aik-keys></div>
          </section>
          <section class="aik-section">
            <h3>Add an API key</h3>
            <div class="aik-providers" data-aik-providers role="radiogroup" aria-label="Provider"></div>
            <form data-aik-form novalidate>
              <div class="aik-field">
                <label for="aik-key">API key</label>
                <div class="aik-keyrow">
                  <input id="aik-key" data-aik-key type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste your key">
                  <button type="button" class="aik-toggle" data-aik-toggle aria-label="Show API key">Show</button>
                </div>
              </div>
              <div class="aik-field">
                <label for="aik-base">Base URL</label>
                <input id="aik-base" data-aik-base type="url" spellcheck="false" autocomplete="off">
                <p class="aik-hint" data-aik-basehint></p>
              </div>
              <p class="aik-getkey" data-aik-getkey></p>
              <div class="aik-actions">
                <button type="submit" class="aik-primary" data-aik-save>Test &amp; enable models</button>
                <span class="aik-status" data-aik-status role="status" aria-live="polite"></span>
              </div>
            </form>
          </section>
        </div>
      </div>`;

    const mountPoint = document.body || document.documentElement;
    mountPoint.appendChild(fab);
    mountPoint.appendChild(overlay);

    if (opts.title) overlay.querySelector('#aik-title').textContent = opts.title;

    refs = {
      fab,
      overlay,
      modal: overlay.querySelector('.aik-modal'),
      keys: overlay.querySelector('[data-aik-keys]'),
      providers: overlay.querySelector('[data-aik-providers]'),
      form: overlay.querySelector('[data-aik-form]'),
      key: overlay.querySelector('[data-aik-key]'),
      base: overlay.querySelector('[data-aik-base]'),
      baseHint: overlay.querySelector('[data-aik-basehint]'),
      getKey: overlay.querySelector('[data-aik-getkey]'),
      toggle: overlay.querySelector('[data-aik-toggle]'),
      save: overlay.querySelector('[data-aik-save]'),
      status: overlay.querySelector('[data-aik-status]')
    };

    bindEvents();
    refreshKeys().catch(e => renderKeysError(e.message));
    loadProviders().catch(() => {});
    updateFab();
  }

  function bindEvents() {
    document.addEventListener('click', e => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      if (target.closest('[data-aik-open]')) {
        e.preventDefault();
        open();
      }
    });

    refs.overlay.addEventListener('click', e => {
      if (e.target === refs.overlay) close();
      const target = e.target instanceof Element ? e.target : null;
      if (target && target.closest('[data-aik-close]')) close();
    });

    document.addEventListener('keydown', e => {
      if (!state.open) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key === 'Tab') trapFocus(e);
    });

    refs.providers.addEventListener('click', e => {
      const btn = e.target instanceof Element ? e.target.closest('[data-provider]') : null;
      if (btn) selectProvider(btn.getAttribute('data-provider'), true);
    });

    refs.toggle.addEventListener('click', () => {
      const show = refs.key.type === 'password';
      refs.key.type = show ? 'text' : 'password';
      refs.toggle.textContent = show ? 'Hide' : 'Show';
      refs.toggle.setAttribute('aria-label', show ? 'Hide API key' : 'Show API key');
    });

    refs.form.addEventListener('submit', onSave);

    refs.keys.addEventListener('click', e => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const removeBtn = target.closest('[data-aik-remove]');
      if (removeBtn) { removeKey(removeBtn.getAttribute('data-aik-remove'), removeBtn); return; }
      const refreshBtn = target.closest('[data-aik-refresh]');
      if (refreshBtn) refreshKey(refreshBtn.getAttribute('data-aik-refresh'), refreshBtn);
    });
  }

  async function loadProviders() {
    try {
      const data = await requestJson('/providers', { headers: { accept: 'application/json' } });
      state.providers = Array.isArray(data.providers) ? data.providers : [];
    } catch (e) {
      state.providers = [];
      renderProviders();
      const warn = el('div', 'aik-warn', 'Could not load providers: ' + e.message);
      refs.providers.replaceChildren(warn);
      throw e;
    }
    renderProviders();
    if (!state.providers.some(p => p.id === state.selectedId)) {
      let saved = '';
      try { saved = localStorage.getItem('aik:lastProvider') || ''; } catch (_) {}
      const initial = state.providers.find(p => p.id === saved) || state.providers.find(p => p.id === 'nvidia') || state.providers[0] || null;
      if (initial) selectProvider(initial.id, false);
    } else {
      applyProviderToForm();
    }
  }

  function renderProviders() {
    if (!refs) return;
    refs.providers.replaceChildren();
    if (!state.providers.length) {
      refs.providers.appendChild(el('div', 'aik-empty', 'No providers available.'));
      return;
    }
    for (const p of state.providers) {
      const btn = el('button', 'aik-provider');
      btn.type = 'button';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', p.id === state.selectedId ? 'true' : 'false');
      btn.setAttribute('data-provider', p.id);
      btn.appendChild(el('span', 'aik-provider-name', p.name));
      btn.appendChild(el('span', 'aik-provider-desc', p.description || ''));
      btn.appendChild(el('span', 'aik-provider-dot'));
      refs.providers.appendChild(btn);
    }
    updateProviderDots();
  }

  function selectProvider(id, userAction) {
    const p = state.providers.find(x => x.id === id);
    if (!p) return;
    state.selectedId = p.id;
    try { localStorage.setItem('aik:lastProvider', p.id); } catch (_) {}
    for (const chip of refs.providers.querySelectorAll('[data-provider]')) {
      chip.setAttribute('aria-checked', chip.getAttribute('data-provider') === p.id ? 'true' : 'false');
    }
    if (userAction) {
      refs.key.value = '';
      refs.key.type = 'password';
      refs.toggle.textContent = 'Show';
      refs.toggle.setAttribute('aria-label', 'Show API key');
      setStatus('', '');
    }
    applyProviderToForm();
    if (userAction) refs.key.focus();
  }

  function applyProviderToForm() {
    const p = currentProvider();
    if (!p || !refs) return;
    refs.base.value = p.baseUrl || '';
    refs.key.placeholder = p.keyPlaceholder || 'Paste your key';
    refs.baseHint.textContent = p.id === 'custom'
      ? 'Point this at any OpenAI-compatible endpoint (Ollama, LM Studio, vLLM, etc.).'
      : 'Change only for a self-hosted gateway or proxy. Default: ' + (p.baseUrl || '');
    refs.getKey.replaceChildren();
    if (p.consoleUrl) {
      refs.getKey.appendChild(document.createTextNode('Get a key: '));
      const a = document.createElement('a');
      a.href = p.consoleUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = p.consoleUrl.replace(/^https?:\/\//, '');
      refs.getKey.appendChild(a);
    } else if (!p.requiresKey) {
      refs.getKey.textContent = 'No key required for local endpoints — leave blank if your server does not check it.';
    }
  }

  function setStatus(message, kind) {
    if (!refs) return;
    refs.status.textContent = message || '';
    refs.status.className = 'aik-status' + (kind ? ' ' + kind : '');
  }

  function setBusy(busy) {
    state.busy = busy;
    if (!refs) return;
    refs.save.disabled = busy;
    refs.save.textContent = busy ? 'Testing key…' : 'Test & enable models';
  }

  async function refreshKeys() {
    const data = await requestJson('/keys', { headers: { accept: 'application/json' } });
    state.keys = Array.isArray(data.keys) ? data.keys : [];
    renderKeys();
    updateProviderDots();
    updateFab();
    return state.keys;
  }

  function renderKeysError(message) {
    if (!refs) return;
    refs.keys.replaceChildren(el('div', 'aik-warn', message || 'Could not load connected keys.'));
  }

  function renderKeys() {
    if (!refs) return;
    refs.keys.replaceChildren();
    if (!state.keys.length) {
      refs.keys.appendChild(el('div', 'aik-empty', 'No providers connected yet. Add a key below, or set a provider API key in the server .env file.'));
      return;
    }
    for (const k of state.keys) {
      const card = el('div', 'aik-keycard');
      const head = el('div', 'aik-keyhead');
      const title = el('div', 'aik-key-title');
      title.appendChild(el('span', '', k.providerName));
      title.appendChild(el('span', 'aik-badge ' + (k.source === 'env' ? 'env' : 'stored'), k.source === 'env' ? 'from .env' : 'connected'));

      const actions = el('div', 'aik-key-actions');
      if (k.source === 'stored') {
        const refreshBtn = el('button', 'aik-mini-btn', 'Refresh models');
        refreshBtn.type = 'button';
        refreshBtn.setAttribute('data-aik-refresh', k.provider);
        const removeBtn = el('button', 'aik-mini-btn aik-danger', 'Remove');
        removeBtn.type = 'button';
        removeBtn.setAttribute('data-aik-remove', k.provider);
        actions.appendChild(refreshBtn);
        actions.appendChild(removeBtn);
      }
      head.appendChild(title);
      head.appendChild(actions);
      card.appendChild(head);

      const meta = el('div', 'aik-meta');
      const code = el('code', '', k.maskedKey || '••••');
      if (k.baseUrl) code.title = k.baseUrl;
      meta.appendChild(code);
      meta.appendChild(el('span', '', `· ${k.modelCount} model(s) enabled`));
      card.appendChild(meta);

      if (k.error) card.appendChild(el('div', 'aik-warn', k.error));

      if (Array.isArray(k.models) && k.models.length) {
        const details = document.createElement('details');
        details.className = 'aik-models';
        const summary = document.createElement('summary');
        summary.textContent = `Available models (${k.modelCount})`;
        details.appendChild(summary);
        const list = el('div', 'aik-modellist');
        for (const id of k.models) list.appendChild(el('span', 'aik-model', id));
        details.appendChild(list);
        card.appendChild(details);
      }
      refs.keys.appendChild(card);
    }
  }

  function updateProviderDots() {
    if (!refs) return;
    const connected = new Set(state.keys.map(k => k.provider));
    for (const chip of refs.providers.querySelectorAll('[data-provider]')) {
      chip.classList.toggle('aik-connected', connected.has(chip.getAttribute('data-provider')));
    }
  }

  function updateFab() {
    if (!refs || !refs.fab) return;
    const count = state.keys.length;
    refs.fab.classList.toggle('aik-has-keys', count > 0);
    const badge = refs.fab.querySelector('.aik-fab-count');
    badge.textContent = count ? String(count) : '';
    badge.hidden = count === 0;
    refs.fab.title = count ? `${count} provider key(s) connected` : 'No provider keys connected yet';
  }

  function dispatchChanged() {
    document.dispatchEvent(new CustomEvent('ai-keys:changed', {
      detail: { keys: state.keys.map(k => ({ provider: k.provider, source: k.source, modelCount: k.modelCount })) }
    }));
  }

  async function onSave(e) {
    e.preventDefault();
    if (state.busy) return;
    const p = currentProvider();
    if (!p) { setStatus('Choose a provider first.', 'error'); return; }
    const apiKey = refs.key.value.trim();
    if (p.requiresKey && !apiKey) { setStatus(`Enter your ${p.name} API key.`, 'error'); refs.key.focus(); return; }

    const baseUrl = refs.base.value.trim();
    setBusy(true);
    setStatus('Testing the key and loading models…', '');
    try {
      const data = await requestJson('/keys', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ provider: p.id, apiKey, baseUrl })
      });
      refs.key.value = '';
      refs.key.type = 'password';
      refs.toggle.textContent = 'Show';
      refs.toggle.setAttribute('aria-label', 'Show API key');
      await refreshKeys();
      setStatus(`Connected ${p.name}: ${data.key.modelCount} model(s) enabled.`, 'ok');
      dispatchChanged();
    } catch (ex) {
      setStatus(ex.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function removeKey(providerId, button) {
    if (state.busy) return;
    const p = state.providers.find(x => x.id === providerId);
    const name = p ? p.name : providerId;
    if (button) { button.disabled = true; button.textContent = 'Removing…'; }
    try {
      await requestJson('/keys/' + encodeURIComponent(providerId), { method: 'DELETE', headers: { accept: 'application/json' } });
      await refreshKeys();
      setStatus(`Removed the ${name} key from server memory.`, 'ok');
      dispatchChanged();
    } catch (ex) {
      setStatus(ex.message, 'error');
      if (button) { button.disabled = false; button.textContent = 'Remove'; }
    }
  }

  async function refreshKey(providerId, button) {
    if (state.busy) return;
    const p = state.providers.find(x => x.id === providerId);
    const name = p ? p.name : providerId;
    if (button) { button.disabled = true; button.textContent = 'Refreshing…'; }
    try {
      await requestJson('/keys/' + encodeURIComponent(providerId) + '/refresh', { method: 'POST', headers: { accept: 'application/json' } });
      await refreshKeys();
      setStatus(`Refreshed models for ${name}.`, 'ok');
      dispatchChanged();
    } catch (ex) {
      setStatus(ex.message, 'error');
      if (button) { button.disabled = false; button.textContent = 'Refresh models'; }
    }
  }

  function open() {
    if (!refs || state.open) return;
    state.open = true;
    state.previousFocus = document.activeElement;
    refs.overlay.hidden = false;
    document.documentElement.classList.add('aik-lock');
    if (!state.providers.length) loadProviders().catch(() => {});
    refreshKeys().catch(e => renderKeysError(e.message));
    if (!refs.status.textContent) setStatus('', '');
    requestAnimationFrame(() => { if (state.open) refs.modal.focus(); });
  }

  function close() {
    if (!refs || !state.open) return;
    state.open = false;
    refs.overlay.hidden = true;
    document.documentElement.classList.remove('aik-lock');
    if (state.previousFocus && typeof state.previousFocus.focus === 'function') {
      try { state.previousFocus.focus(); } catch (_) {}
    }
    state.previousFocus = null;
  }

  function trapFocus(e) {
    if (!refs || !state.open) return;
    const nodes = Array.from(refs.modal.querySelectorAll(
      'button:not([disabled]):not([hidden]), input:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])'
    )).filter(n => n.offsetParent !== null || n === document.activeElement);
    if (!nodes.length) { e.preventDefault(); refs.modal.focus(); return; }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === refs.modal)) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first.focus();
    }
  }

  window.AiKeysWidget = {
    init,
    open,
    close,
    refresh: () => refreshKeys(),
    getKeys: () => state.keys.slice()
  };

  function autoInit() {
    if (!scriptEl || scriptEl.hasAttribute('data-manual')) return;
    const opts = {};
    if (scriptEl.dataset.apiBase) opts.apiBase = scriptEl.dataset.apiBase;
    if (scriptEl.dataset.title) opts.title = scriptEl.dataset.title;
    if (scriptEl.dataset.fabLabel) opts.fabLabel = scriptEl.dataset.fabLabel;
    if (scriptEl.dataset.fab === 'false') opts.fab = false;
    init(opts);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoInit);
  else autoInit();
})();
