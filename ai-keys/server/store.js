'use strict';

const { PROVIDERS, getProvider } = require('./providers');
const { fetchModels, pickVerificationModel, verifyKey, chatCompletion, normalizeBaseUrl, maskKey, UpstreamError } = require('./upstream');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

function trimEnv(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function createKeyStore({ env = process.env, envModelsTtlMs = 10 * 60 * 1000 } = {}) {
  // providerId -> { apiKey, baseUrl, models, connectedAt, lastUsedAt }
  const stored = new Map();
  // providerId -> { at, models, error } for keys coming from environment variables
  const envCache = new Map();

  function envKeyFor(p) {
    for (const name of p.envKeys || []) {
      const v = trimEnv(env[name]);
      if (v) return v;
    }
    return '';
  }

  function envBaseFor(p) {
    const v = p.envBaseUrl ? trimEnv(env[p.envBaseUrl]) : '';
    if (!v) return p.baseUrl;
    try { return normalizeBaseUrl(v, p); } catch (_) { return p.baseUrl; }
  }

  function storedStatus(p, s) {
    return {
      provider: p.id,
      providerName: p.name,
      source: 'stored',
      maskedKey: maskKey(s.apiKey),
      baseUrl: s.baseUrl,
      modelCount: s.models.length,
      models: s.models.slice(),
      connectedAt: s.connectedAt,
      lastUsedAt: s.lastUsedAt ? new Date(s.lastUsedAt).toISOString() : null
    };
  }

  async function statusFor(providerId) {
    const p = getProvider(providerId);
    if (!p) return null;

    const s = stored.get(p.id);
    if (s) return storedStatus(p, s);

    const key = envKeyFor(p);
    if (!key) return null;
    const base = envBaseFor(p);

    let cached = envCache.get(p.id);
    const stale = !cached || Date.now() - cached.at >= envModelsTtlMs;
    if (stale) {
      let models = [];
      let error = null;
      try {
        models = await fetchModels(p, base, key);
      } catch (e) {
        error = (e && e.message) || 'Could not load models for this key.';
        const fallback = p.envModel ? trimEnv(env[p.envModel]) : '';
        models = fallback ? [fallback] : [];
      }
      cached = { at: Date.now(), models, error };
      envCache.set(p.id, cached);
    }

    return {
      provider: p.id,
      providerName: p.name,
      source: 'env',
      maskedKey: maskKey(key),
      baseUrl: base,
      modelCount: cached.models.length,
      models: cached.models.slice(),
      connectedAt: null,
      error: cached.error || undefined
    };
  }

  async function listKeys() {
    const all = await Promise.all(PROVIDERS.map(p => statusFor(p.id).catch(() => null)));
    return all.filter(Boolean);
  }

  function refOf(m) {
    return `${m.provider}::${m.id}`;
  }

  async function listModels({ preferredRef } = {}) {
    const statuses = await listKeys();
    const models = [];
    const warnings = [];

    for (const st of statuses) {
      if (st.error) warnings.push(`${st.providerName}: ${st.error}`);
      for (const id of st.models) models.push({ provider: st.provider, providerName: st.providerName, id });
    }

    let def = '';
    if (preferredRef && models.some(m => refOf(m) === preferredRef)) {
      def = preferredRef;
    } else {
      outer: for (const p of PROVIDERS) {
        const pm = models.filter(m => m.provider === p.id);
        if (!pm.length) continue;

        const envModel = p.envModel ? trimEnv(env[p.envModel]) : '';
        if (envModel) {
          const hit = pm.find(m => m.id === envModel);
          if (hit) { def = refOf(hit); break; }
        }
        for (const re of p.preferred || []) {
          const hit = pm.find(m => re.test(m.id));
          if (hit) { def = refOf(hit); break outer; }
        }
        def = refOf(pm[0]);
        break;
      }
    }

    return {
      models,
      default: def,
      providers: statuses.map(st => ({
        provider: st.provider,
        providerName: st.providerName,
        source: st.source,
        modelCount: st.modelCount,
        error: st.error
      })),
      warning: warnings.length ? warnings.join(' | ') : undefined
    };
  }

  async function saveKey({ provider: providerId, apiKey, baseUrl } = {}) {
    const p = getProvider(providerId);
    if (!p) throw new HttpError(400, 'Unknown provider.');
    const key = typeof apiKey === 'string' ? apiKey.trim() : '';
    if (p.requiresKey && !key) throw new HttpError(400, `${p.name} requires an API key.`);
    if (key.length > 500) throw new HttpError(400, 'API key is too long.');

    let base;
    try {
      base = normalizeBaseUrl(typeof baseUrl === 'string' ? baseUrl : '', p);
    } catch (e) {
      throw new HttpError(400, e.message);
    }

    let models;
    try {
      models = await fetchModels(p, base, key);
    } catch (e) {
      throw new HttpError(400, `${p.name}: ${e.message}`);
    }
    if (!models.length) throw new HttpError(400, `${p.name} did not return any chat models for this key.`);

    // Prove the key actually works (model listing alone is unauthenticated on some providers).
    try {
      await verifyKey(p, base, key, pickVerificationModel(p, models));
    } catch (e) {
      throw new HttpError(400, `${p.name}: ${e.message}`);
    }

    stored.set(p.id, {
      apiKey: key,
      baseUrl: base,
      models,
      connectedAt: new Date().toISOString(),
      lastUsedAt: Date.now()
    });
    return statusFor(p.id);
  }

  async function removeKey(providerId) {
    const p = getProvider(providerId);
    if (!p) throw new HttpError(400, 'Unknown provider.');
    const removed = stored.delete(p.id);
    return { removed, keys: await listKeys() };
  }

  async function refreshKey(providerId) {
    const p = getProvider(providerId);
    if (!p) throw new HttpError(400, 'Unknown provider.');

    envCache.delete(p.id);
    const s = stored.get(p.id);
    if (!s) {
      const status = await statusFor(p.id);
      if (!status) throw new HttpError(400, `${p.name} is not connected.`);
      return status;
    }

    let models;
    try {
      models = await fetchModels(p, s.baseUrl, s.apiKey);
    } catch (e) {
      throw new HttpError(400, e.message);
    }
    if (!models.length) throw new HttpError(400, `${p.name} did not return any chat models.`);
    s.models = models;
    return storedStatus(p, s);
  }

  async function resolveTarget(ref) {
    const raw = typeof ref === 'string' ? ref.trim() : '';
    if (!raw) throw new HttpError(400, 'No model selected. Open the API Keys window and add a provider key.');

    const sep = raw.indexOf('::');
    let provider;
    let model = raw;

    if (sep !== -1) {
      const pid = raw.slice(0, sep).toLowerCase();
      model = raw.slice(sep + 2).trim();
      provider = getProvider(pid);
      if (!provider) throw new HttpError(400, `Unknown provider "${pid}".`);
    } else {
      const statuses = await listKeys();
      const hit = statuses.find(st => Array.isArray(st.models) && st.models.includes(model));
      if (!hit) {
        throw new HttpError(400, `Model "${model}" is not enabled. Open the API Keys window and add a provider key that offers it.`);
      }
      provider = getProvider(hit.provider);
    }
    if (!model) throw new HttpError(400, 'No model selected. Open the API Keys window and add a provider key.');

    const s = stored.get(provider.id);
    if (s) {
      s.lastUsedAt = Date.now();
      return { provider, model, baseUrl: s.baseUrl, apiKey: s.apiKey };
    }

    const apiKey = envKeyFor(provider);
    if (!apiKey) {
      throw new HttpError(400, `No API key is connected for ${provider.name}. Open the API Keys window and add one.`);
    }
    return { provider, model, baseUrl: envBaseFor(provider), apiKey };
  }

  async function chat({ modelRef, system, messages } = {}) {
    const target = await resolveTarget(modelRef);
    try {
      return await chatCompletion(target.provider, target.baseUrl, target.apiKey, { model: target.model, system, messages });
    } catch (e) {
      if (e instanceof UpstreamError) {
        const status = e.status === 401 || e.status === 403 ? 400 : 502;
        throw new HttpError(status, `${target.provider.name}: ${e.message}`);
      }
      throw e;
    }
  }

  return { listKeys, listModels, saveKey, removeKey, refreshKey, chat };
}

module.exports = { createKeyStore, HttpError };
