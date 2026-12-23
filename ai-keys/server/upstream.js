'use strict';

class UpstreamError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status || 0;
  }
}

function maskKey(key) {
  const k = String(key || '');
  if (!k) return '';
  if (k.length <= 8) return '••••' + k.slice(-2);
  const prefix = k.match(/^([A-Za-z0-9_]{2,10}-)/);
  return (prefix ? prefix[1] : k.slice(0, 3)) + '••••' + k.slice(-4);
}

function normalizeBaseUrl(raw, provider) {
  const value = String(raw == null ? '' : raw).trim() || provider.baseUrl;
  let u;
  try { u = new URL(value); } catch (_) { throw new Error('Base URL must be a valid http(s) URL.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Base URL must start with http:// or https://');
  if (u.username || u.password) throw new Error('Base URL must not contain credentials.');
  return value.replace(/\/+$/, '');
}

function extractMessage(data, raw) {
  const e = data && data.error;
  if (e) {
    if (typeof e === 'string') return e;
    if (typeof e === 'object') {
      const m = e.message || e.detail || e.type || (e.status ? String(e.status) : '');
      if (m) return String(m);
    }
  }
  if (data && typeof data.detail === 'string') return data.detail;
  if (data && Array.isArray(data.detail)) return data.detail.map(x => (x && (x.msg || x.message)) || JSON.stringify(x)).join('; ');
  if (data && data.message) return String(data.message);
  if (data && data.title) return String(data.title);
  if (raw) return String(raw).replace(/\s+/g, ' ').trim();
  return '';
}

function authHeaders(provider, key) {
  const h = { accept: 'application/json' };
  if (provider.dialect === 'anthropic') {
    if (key) h['x-api-key'] = key;
    h['anthropic-version'] = '2023-06-01';
  } else if (provider.dialect === 'gemini') {
    if (key) h['x-goog-api-key'] = key;
  } else if (key) {
    h.authorization = `Bearer ${key}`;
  }
  return h;
}

async function request(provider, baseUrl, key, path, { method = 'GET', body, timeoutMs = 15000 } = {}) {
  const url = String(baseUrl).replace(/\/+$/, '') + path;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { ...authHeaders(provider, key), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (e) {
    const reason = e && (e.name === 'TimeoutError' || e.name === 'AbortError')
      ? 'request timed out'
      : ((e && e.cause && (e.cause.code || e.cause.message)) || (e && e.message) || 'network error');
    throw new UpstreamError(`Could not reach ${provider.name} (${reason}).`, 0);
  }
  const raw = await res.text();
  let data = null;
  if (raw) { try { data = JSON.parse(raw); } catch (_) {} }
  if (!res.ok) {
    let msg = extractMessage(data, raw) || `HTTP ${res.status}`;
    if (msg.length > 400) msg = msg.slice(0, 400) + '…';
    if (res.status === 401 || res.status === 403) msg = `API key rejected (HTTP ${res.status}): ${msg}`;
    throw new UpstreamError(msg, res.status);
  }
  if (data == null) throw new UpstreamError(`${provider.name} returned a non-JSON response.`, res.status);
  return data;
}

function finalizeModels(provider, ids) {
  const unique = [...new Set(ids.map(String).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (typeof provider.modelFilter === 'function') {
    const filtered = unique.filter(provider.modelFilter);
    if (filtered.length) return filtered;
  }
  return unique;
}

async function fetchModels(provider, baseUrl, key) {
  const path = provider.dialect === 'anthropic'
    ? '/models?limit=1000'
    : provider.dialect === 'gemini'
      ? '/models?pageSize=1000'
      : '/models';
  const data = await request(provider, baseUrl, key, path, { timeoutMs: 15000 });

  if (provider.dialect === 'gemini') {
    const list = Array.isArray(data.models) ? data.models : [];
    const ids = list
      .filter(m => !Array.isArray(m.supportedGenerationMethods) || m.supportedGenerationMethods.includes('generateContent'))
      .filter(m => !/embed|aqa|imagen|veo|learnlm/i.test(String(m.name || '')))
      .map(m => String(m.name || '').replace(/^models\//, ''));
    return finalizeModels(provider, ids);
  }

  const list = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
  const ids = list.map(m => (typeof m === 'string' ? m : (m && (m.id || m.name)))).filter(Boolean);
  return finalizeModels(provider, ids);
}

function mergeSameRole(messages) {
  const out = [];
  for (const m of messages) {
    if (!m || typeof m.content !== 'string' || !m.content.trim()) continue;
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const prev = out[out.length - 1];
    if (prev && prev.role === role) prev.content += '\n\n' + m.content;
    else out.push({ role, content: m.content });
  }
  return out;
}

function cleanReply(text) {
  return String(text || '').replace(/[\s\S]*?<\/think>/g, '').trim();
}

async function openAiChat(provider, baseUrl, key, { model, system, messages }) {
  const convo = [{ role: 'system', content: system }, ...messages];
  const full = { model, max_tokens: 1500, temperature: 0, stream: false, messages: convo };
  let data;
  try {
    data = await request(provider, baseUrl, key, '/chat/completions', { method: 'POST', body: full, timeoutMs: 60000 });
  } catch (e) {
    // Some newer models reject max_tokens/temperature; retry with the minimal payload.
    if (e instanceof UpstreamError && e.status === 400 && /max_tokens|max_completion_tokens|temperature|unsupported|not supported/i.test(e.message)) {
      data = await request(provider, baseUrl, key, '/chat/completions', { method: 'POST', body: { model, stream: false, messages: convo }, timeoutMs: 60000 });
    } else {
      throw e;
    }
  }
  const msg = data && data.choices && data.choices[0] && data.choices[0].message;
  const content = msg && msg.content;
  const text = Array.isArray(content)
    ? content.map(p => (typeof p === 'string' ? p : (p && p.text) || '')).join('')
    : (typeof content === 'string' ? content : '');
  if (!text) {
    const refusal = msg && msg.refusal;
    throw new UpstreamError(refusal ? `The model refused: ${refusal}` : 'The model returned an empty response.', 200);
  }
  return cleanReply(text);
}

async function anthropicChat(provider, baseUrl, key, { model, system, messages }) {
  const data = await request(provider, baseUrl, key, '/messages', {
    method: 'POST',
    timeoutMs: 60000,
    body: { model, max_tokens: 1500, temperature: 0, system, messages }
  });
  const text = Array.isArray(data.content)
    ? data.content.filter(b => b && b.type === 'text').map(b => b.text || '').join('')
    : '';
  if (!text) throw new UpstreamError('The model returned an empty response.', 200);
  return cleanReply(text);
}

async function geminiChat(provider, baseUrl, key, { model, system, messages }) {
  const modelPath = String(model).replace(/^models\//, '');
  const data = await request(provider, baseUrl, key, `/models/${encodeURIComponent(modelPath)}:generateContent`, {
    method: 'POST',
    timeoutMs: 60000,
    body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { temperature: 0, maxOutputTokens: 1500 }
    }
  });
  const cand = Array.isArray(data.candidates) ? data.candidates[0] : null;
  const text = cand && cand.content && Array.isArray(cand.content.parts)
    ? cand.content.parts.map(p => (p && p.text) || '').join('')
    : '';
  if (!text) {
    const reason = (data.promptFeedback && data.promptFeedback.blockReason) || (cand && cand.finishReason);
    throw new UpstreamError(reason ? `The model returned no text (${reason}).` : 'The model returned an empty response.', 200);
  }
  return cleanReply(text);
}

// Pick a small/fast model for the verification ping.
function pickVerificationModel(provider, models) {
  const prefs = [/lightning/, /haiku/, /nano/, /flash/, /mini/, /small/, /8b/, /lite/, /instant/];
  for (const re of prefs) {
    const hit = models.find(id => re.test(id));
    if (hit) return hit;
  }
  return models[0];
}

// Some providers (e.g. NVIDIA /v1/models) answer model listing without checking the key,
// so a tiny chat request is the only reliable way to prove the key works.
async function verifyKey(provider, baseUrl, key, model) {
  if (provider.dialect === 'anthropic') {
    await request(provider, baseUrl, key, '/messages', {
      method: 'POST',
      timeoutMs: 20000,
      body: { model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }
    });
    return;
  }
  if (provider.dialect === 'gemini') {
    const modelPath = String(model).replace(/^models\//, '');
    await request(provider, baseUrl, key, `/models/${encodeURIComponent(modelPath)}:generateContent`, {
      method: 'POST',
      timeoutMs: 20000,
      body: { contents: [{ role: 'user', parts: [{ text: 'ping' }] }], generationConfig: { maxOutputTokens: 1 } }
    });
    return;
  }
  const messages = [{ role: 'user', content: 'ping' }];
  try {
    await request(provider, baseUrl, key, '/chat/completions', {
      method: 'POST',
      timeoutMs: 20000,
      body: { model, max_tokens: 1, temperature: 0, stream: false, messages }
    });
  } catch (e) {
    if (e instanceof UpstreamError && e.status === 400 && /max_tokens|max_completion_tokens|temperature|unsupported|not supported/i.test(e.message)) {
      await request(provider, baseUrl, key, '/chat/completions', {
        method: 'POST',
        timeoutMs: 20000,
        body: { model, stream: false, messages }
      });
    } else {
      throw e;
    }
  }
}

async function chatCompletion(provider, baseUrl, key, { model, system, messages }) {
  const convo = mergeSameRole(Array.isArray(messages) ? messages : []);
  const args = { model, system, messages: convo };
  if (provider.dialect === 'anthropic') return anthropicChat(provider, baseUrl, key, args);
  if (provider.dialect === 'gemini') return geminiChat(provider, baseUrl, key, args);
  return openAiChat(provider, baseUrl, key, args);
}

module.exports = {
  UpstreamError,
  maskKey,
  normalizeBaseUrl,
  fetchModels,
  pickVerificationModel,
  verifyKey,
  chatCompletion
};
