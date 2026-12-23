'use strict';

const express = require('express');
const { PROVIDERS, serializeProvider } = require('./providers');
const { createKeyStore, HttpError } = require('./store');

function sendError(res, err) {
  const status = err instanceof HttpError
    ? err.status
    : (err && Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500);
  const message = (err && err.message) || 'Request failed';
  if (!res.headersSent) res.status(status).json({ error: message });
}

/**
 * Create the drop-in AI API keys module.
 *
 * Returns:
 *   router                        Express router to mount at e.g. /api/ai
 *   listModels({ preferredRef })  { models:[{provider,providerName,id}], default, providers, warning }
 *   chat({ modelRef, system, messages })
 *   listKeys(), saveKey(), removeKey(), refreshKey(), providers()
 */
function createAiKeys(options = {}) {
  const store = createKeyStore(options);
  const router = express.Router();
  const providers = () => PROVIDERS.map(serializeProvider);

  router.use(express.json({ limit: '32kb' }));

  router.get('/providers', (req, res) => {
    res.json({ providers: providers() });
  });

  router.get('/keys', async (req, res) => {
    try {
      res.json({ keys: await store.listKeys() });
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/keys', async (req, res) => {
    try {
      const { provider, apiKey, baseUrl } = req.body || {};
      const key = await store.saveKey({ provider, apiKey, baseUrl });
      res.status(201).json({ ok: true, key });
    } catch (e) {
      sendError(res, e);
    }
  });

  router.delete('/keys/:provider', async (req, res) => {
    try {
      const result = await store.removeKey(req.params.provider);
      res.json({ ok: true, removed: result.removed, keys: result.keys });
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/keys/:provider/refresh', async (req, res) => {
    try {
      const key = await store.refreshKey(req.params.provider);
      res.json({ ok: true, key });
    } catch (e) {
      sendError(res, e);
    }
  });

  router.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    sendError(res, err);
  });

  return {
    router,
    listKeys: () => store.listKeys(),
    listModels: opts => store.listModels(opts),
    saveKey: args => store.saveKey(args),
    removeKey: providerId => store.removeKey(providerId),
    refreshKey: providerId => store.refreshKey(providerId),
    chat: args => store.chat(args),
    providers
  };
}

module.exports = { createAiKeys };
