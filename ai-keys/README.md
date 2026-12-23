# AI API Keys window (drop-in module)

A self-contained folder that adds a **"Connect your AI API keys"** window to any
Express app. The user picks a provider, pastes an API key, the server validates the
key, stores it in memory, and the models enabled for that key become available in
the app.

Nothing in this folder depends on DB Chat except the two small hook-ups shown below,
so you can copy `ai-keys/` into another project and reuse it there.

## Folder contents

```
ai-keys/
  server/
    index.js       createAiKeys() → Express router + listModels()/chat() helpers
    providers.js   Provider registry (add new providers here)
    store.js       In-memory key store, env fallback, model aggregation
    upstream.js    Model listing + chat calls per API dialect
  client/
    ai-keys.js     Vanilla JS modal widget (no build step, no dependencies)
    ai-keys.css    Scoped styles (uses host CSS variables with dark-mode fallbacks)
  README.md
```

## Built-in providers

NVIDIA NIM, OpenAI, Anthropic (Claude), Google Gemini, OpenRouter, Groq,
Together AI, DeepSeek, Mistral AI, xAI (Grok), and **Custom endpoint**
(any OpenAI-compatible API such as Ollama, LM Studio or vLLM; key optional).

Supported API dialects: OpenAI-compatible (`/models`, `/chat/completions`),
Anthropic (`/models`, `/messages`), Google Gemini (`/models`, `generateContent`).

## Server integration (3 steps)

1. Copy the whole `ai-keys/` folder into your project.

2. Create and mount the module in your Express server:

```js
const path = require('path');
const { createAiKeys } = require('./ai-keys/server');

const aiKeys = createAiKeys({ env: process.env }); // env is optional; defaults to process.env
app.use('/api/ai', aiKeys.router);                  // key management API
app.use('/ai-keys', express.static(path.join(__dirname, 'ai-keys', 'client')));
```

3. Use the helpers in your own routes:

```js
// List all models available from stored keys AND provider keys in .env
const { models, default: defaultRef, warning } = await aiKeys.listModels();
// models: [{ provider: 'nvidia', providerName: 'NVIDIA NIM', id: 'nvidia/nemotron-...' }]
// modelRef format expected by chat(): "provider::modelId"

const answer = await aiKeys.chat({
  modelRef,          // e.g. "nvidia::nvidia/nemotron-3-ultra-550b-a55b"
  system: '...',
  messages: [{ role: 'user', content: '...' }]
});
```

`aiKeys.router` must be mounted at `/api/ai` if you want the default client
configuration to work out of the box. See `server.js` and `public/index.html`
in this repo for a working example (the integration points are marked with
`aiKeys`).

## Client integration (2 steps)

```html
<link rel="stylesheet" href="/ai-keys/ai-keys.css">
<script src="/ai-keys/ai-keys.js" data-api-base="/api/ai"></script>
```

- By default a floating **API Keys** button appears bottom-right and opens the window.
- Disable the floating button with `data-fab="false"` and add `data-aik-open` to any
  of your own buttons (this repo does this on the connect screen and the header).
- Other script attributes: `data-title="..."`, `data-fab-label="..."`,
  `data-manual` (skip auto-init; call `AiKeysWidget.init({ apiBase })` yourself).
- The window dispatches `ai-keys:changed` on `document` whenever a key is added,
  removed or refreshed. Re-fetch your model list on that event.
- API: `AiKeysWidget.open()`, `.close()`, `.refresh()`, `.getKeys()`.

## HTTP API (mounted at `/api/ai`)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/providers` | Provider metadata for the window |
| GET | `/keys` | Connected keys (masked; full model lists + errors) |
| POST | `/keys` | `{ provider, apiKey, baseUrl? }` → validate, fetch models, store in memory |
| DELETE | `/keys/:provider` | Remove a stored key from memory |
| POST | `/keys/:provider/refresh` | Re-fetch models for a connected key |

Examples:

```bash
curl http://localhost:3000/api/ai/providers
curl -X POST http://localhost:3000/api/ai/keys \
  -H "content-type: application/json" \
  -d '{"provider":"nvidia","apiKey":"nvapi-..."}'
curl http://localhost:3000/api/ai/keys
```

Keys are **never returned in full** after submission (only a masked hint such as
`nvapi-••••abcd`) and never written to disk or logged.

## Environment fallback

Instead of entering a key in the window, a provider can also be configured with an
env variable; those keys also show up in the window as `from .env` and are used
automatically:

| Provider | Env variable(s) |
| --- | --- |
| NVIDIA NIM | `NVIDIA_API_KEY` (+ optional `NVIDIA_MODEL`, `NVIDIA_BASE_URL`) |
| OpenAI | `OPENAI_API_KEY` |
| Anthropic | `ANTHROPIC_API_KEY` |
| Google Gemini | `GEMINI_API_KEY` or `GOOGLE_API_KEY` |
| OpenRouter | `OPENROUTER_API_KEY` |
| Groq | `GROQ_API_KEY` |
| Together AI | `TOGETHER_API_KEY` |
| DeepSeek | `DEEPSEEK_API_KEY` |
| Mistral AI | `MISTRAL_API_KEY` |
| xAI | `XAI_API_KEY` |

If both a stored key and an env key exist for the same provider, the key added
through the window wins; removing it falls back to the env key.

## Adding a provider

Edit `server/providers.js` and add an entry to `PROVIDERS`:

```js
{
  id: 'myprovider',
  name: 'My Provider',
  description: 'Short description',
  dialect: 'openai',            // 'openai' | 'anthropic' | 'gemini'
  baseUrl: 'https://api.example.com/v1',
  requiresKey: true,
  keyPlaceholder: 'mp-...',
  consoleUrl: 'https://example.com/keys',
  envKeys: ['MYPROVIDER_API_KEY'],
  modelFilter: id => !/embed|tts/i.test(id),
  preferred: [/my-best-model/, /my-/]   // used to pick the default model
}
```

The window, validation and model listing pick it up automatically. For a new API
dialect, extend `upstream.js` (`authHeaders`, `fetchModels`, `chatCompletion`).

## How it behaves

1. On **Test & enable models**, the server calls the provider's models endpoint with
   the key. Invalid keys or unreachable endpoints return a readable error and nothing
   is stored.
2. On success the key stays in **server memory only** until removed or the server
   restarts. Chat and model requests from the window use it immediately.
3. Stored keys are looked up by provider; submitting a new key for the same provider
   replaces the old one.
4. Env keys are cached for 10 minutes. If an env key stops working, the window shows
   the error and you can enter a fresh key to override it.

## Security notes

- Key management endpoints are unauthenticated, like the rest of the starter app.
  Before exposing the app beyond localhost, add authentication, HTTPS and rate limiting.
- Custom base URLs let the server call any http(s) host; restrict them if the app is
  shared with untrusted users.
- Request bodies use a 32 KB limit; keys longer than 500 characters are rejected.
- Upstream error text is truncated and sanitized before being returned.
