'use strict';

// Default exclude regex for OpenAI-compatible providers that list non-chat models too.
const NON_CHAT = /embed|rerank|guard|safety|reward|retriev|parse|clip|whisper|tts|asr|speech|transcrib|audio|moderation|dall-e|sora|video|realtime|imagen|veo/i;

// Registry of built-in AI providers.
// To add a provider, add an entry here; the API keys window, validation, model list
// and chat pipeline all pick it up automatically.
const PROVIDERS = [
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    description: 'Models hosted on build.nvidia.com',
    dialect: 'openai',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    requiresKey: true,
    keyPlaceholder: 'nvapi-...',
    consoleUrl: 'https://build.nvidia.com',
    envKeys: ['NVIDIA_API_KEY'],
    envBaseUrl: 'NVIDIA_BASE_URL',
    envModel: 'NVIDIA_MODEL',
    modelFilter: id => !/embed|rerank|guard|safety|reward|retriev|parse|clip|vila|-vl|vision|riva|translate|bge|whisper|tts|asr|stable|sdxl|flux|cosmos|molmim|diffusion|nv-|audio|image|speech|transcrib|moderation|video/i.test(id),
    preferred: [
      /nemotron-3\.5-lightning/, /nemotron-3-super/, /nemotron-super/, /nemotron-3-ultra/,
      /nemotron-3\.5/, /kimi/, /llama-4-maverick/, /gpt-oss-120b/, /llama-3\.3-70b/,
      /qwen/, /deepseek/, /mistral.*large/
    ]
  },
  {
    id: 'openai',
    name: 'OpenAI',
    description: 'GPT models from OpenAI',
    dialect: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    requiresKey: true,
    keyPlaceholder: 'sk-...',
    consoleUrl: 'https://platform.openai.com/api-keys',
    envKeys: ['OPENAI_API_KEY'],
    modelFilter: id => /^(gpt-|chatgpt-|o[1-9]($|-))/i.test(id) && !/embedding|tts|whisper|audio|realtime|image|dall-e|moderation|sora|transcribe|search|computer-use|deep-research/i.test(id),
    preferred: [/^gpt-5(\.|-|$)/, /^gpt-4\.1/, /^gpt-4o($|-)/, /^o[34]($|-)/, /^gpt-/]
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    description: 'Claude models',
    dialect: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    requiresKey: true,
    keyPlaceholder: 'sk-ant-...',
    consoleUrl: 'https://console.anthropic.com/settings/keys',
    envKeys: ['ANTHROPIC_API_KEY'],
    preferred: [/claude.*sonnet/, /claude.*opus/, /claude/]
  },
  {
    id: 'google',
    name: 'Google Gemini',
    description: 'Gemini models via AI Studio',
    dialect: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requiresKey: true,
    keyPlaceholder: 'AIza...',
    consoleUrl: 'https://aistudio.google.com/apikey',
    envKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    preferred: [/gemini.*pro/, /gemini.*flash/, /gemini/]
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    description: 'One key for many model labs',
    dialect: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    requiresKey: true,
    keyPlaceholder: 'sk-or-...',
    consoleUrl: 'https://openrouter.ai/keys',
    envKeys: ['OPENROUTER_API_KEY'],
    modelFilter: id => !NON_CHAT.test(id),
    preferred: [/claude.*sonnet/, /gpt-5/, /deepseek/, /llama/]
  },
  {
    id: 'groq',
    name: 'Groq',
    description: 'Fast inference on GroqCloud',
    dialect: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    requiresKey: true,
    keyPlaceholder: 'gsk_...',
    consoleUrl: 'https://console.groq.com/keys',
    envKeys: ['GROQ_API_KEY'],
    modelFilter: id => !NON_CHAT.test(id),
    preferred: [/llama-3\.3-70b/, /gpt-oss-120b/, /llama/]
  },
  {
    id: 'together',
    name: 'Together AI',
    description: 'Open models on Together',
    dialect: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    requiresKey: true,
    keyPlaceholder: 'Your Together API key',
    consoleUrl: 'https://api.together.ai/settings/api-keys',
    envKeys: ['TOGETHER_API_KEY'],
    modelFilter: id => !NON_CHAT.test(id),
    preferred: [/llama-3\.3-70b/, /deepseek/, /qwen/]
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    description: 'DeepSeek chat & reasoning models',
    dialect: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    requiresKey: true,
    keyPlaceholder: 'sk-...',
    consoleUrl: 'https://platform.deepseek.com/api_keys',
    envKeys: ['DEEPSEEK_API_KEY'],
    modelFilter: id => !NON_CHAT.test(id),
    preferred: [/deepseek-chat/, /deepseek/]
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    description: 'Mistral and open-weight models',
    dialect: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    requiresKey: true,
    keyPlaceholder: 'Your Mistral API key',
    consoleUrl: 'https://console.mistral.ai/api-keys',
    envKeys: ['MISTRAL_API_KEY'],
    modelFilter: id => !NON_CHAT.test(id),
    preferred: [/mistral-large/, /mistral-medium/, /mistral/]
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    description: 'Grok models',
    dialect: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    requiresKey: true,
    keyPlaceholder: 'xai-...',
    consoleUrl: 'https://console.x.ai',
    envKeys: ['XAI_API_KEY'],
    modelFilter: id => !NON_CHAT.test(id),
    preferred: [/grok-4/, /grok-3/, /grok/]
  },
  {
    id: 'custom',
    name: 'Custom endpoint',
    description: 'Ollama, LM Studio, vLLM or any OpenAI-compatible API',
    dialect: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    requiresKey: false,
    keyPlaceholder: 'Leave blank if not required',
    consoleUrl: '',
    envKeys: [],
    preferred: []
  }
];

const BY_ID = new Map(PROVIDERS.map(p => [p.id, p]));

function getProvider(id) {
  return BY_ID.get(String(id || '').trim().toLowerCase()) || null;
}

// Public metadata safe to send to the browser (no env names, regexes, etc.).
function serializeProvider(p) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    dialect: p.dialect,
    baseUrl: p.baseUrl,
    requiresKey: p.requiresKey !== false,
    keyPlaceholder: p.keyPlaceholder || '',
    consoleUrl: p.consoleUrl || ''
  };
}

module.exports = { PROVIDERS, getProvider, serializeProvider };
