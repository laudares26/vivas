// Pluggable LLM router for exam analysis and the Vivi assistant.
// Defaults follow the current xAI recommendation (Grok 4.7: text + image input,
// configurable reasoning). OpenAI, Groq and Vertex/MedGemma are fallbacks.
// Every call is logged (who, when, model) without prompt or key material.

const vertexMedgemma = require('./vertexMedgemma');

const XAI_URL = 'https://api.x.ai/v1/chat/completions';
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

const DEFAULTS = {
  xaiText: 'grok-4.7',
  xaiVision: 'grok-4.7',
  openaiText: 'gpt-4.1',
  openaiVision: 'gpt-4.1',
  groqText: 'openai/gpt-oss-120b',
};

function modelFor(provider, vision) {
  if (provider === 'xai') {
    return vision
      ? (process.env.XAI_VISION_MODEL || DEFAULTS.xaiVision)
      : (process.env.XAI_REASONING_MODEL || DEFAULTS.xaiText);
  }
  if (provider === 'openai') {
    return vision
      ? (process.env.OPENAI_VISION_MODEL || DEFAULTS.openaiVision)
      : (process.env.OPENAI_TEXT_MODEL || DEFAULTS.openaiText);
  }
  if (provider === 'groq') return process.env.GROQ_MODEL || DEFAULTS.groqText;
  return process.env.VERTEX_MEDGEMMA_MODEL || 'medgemma';
}

function providerConfigured(name) {
  if (name === 'xai') return !!process.env.XAI_API_KEY;
  if (name === 'openai') return !!process.env.OPENAI_API_KEY;
  if (name === 'groq') return !!process.env.GROQ_API_KEY;
  if (name === 'vertex') return vertexMedgemma.isConfigured();
  return false;
}

function supportsVision(name) {
  return name === 'xai' || name === 'openai';
}

function explicitProvider() {
  const raw = (process.env.AI_PROVIDER || process.env.LLM_PROVIDER || '').toLowerCase();
  if (raw === 'medgemma') return 'vertex';
  if (['xai', 'openai', 'groq', 'vertex'].includes(raw)) return raw;
  return null;
}

function providerChain(options = {}) {
  const order = ['xai', 'openai', 'groq', 'vertex'];
  const explicit = explicitProvider();
  const ranked = [];
  if (explicit) ranked.push(explicit);
  for (const name of order) if (!ranked.includes(name)) ranked.push(name);
  return ranked.filter((name) => {
    if (!providerConfigured(name)) return false;
    if (options.vision && !supportsVision(name)) return false;
    return true;
  });
}

function isConfigured(options = {}) {
  return providerChain(options).length > 0;
}

function publicStatus() {
  const chain = providerChain();
  const visionChain = providerChain({ vision: true });
  return {
    configured: chain.length > 0,
    vision_configured: visionChain.length > 0,
    provider: chain[0] || null,
    vision_provider: visionChain[0] || null,
    fallback: chain.slice(1),
    models: {
      xai_reasoning: modelFor('xai', false),
      xai_vision: modelFor('xai', true),
      openai_text: modelFor('openai', false),
      openai_vision: modelFor('openai', true),
      groq: modelFor('groq', false),
      vertex: modelFor('vertex', false),
    },
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function logCall(entry) {
  try {
    const pool = require('../config/database');
    const { ensurePlatformSchema } = require('../config/ensureSchema');
    await ensurePlatformSchema();
    const err = entry.error ? String(entry.error).replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 300) : null;
    await pool.query(
      `INSERT INTO ai_call_log (user_id, purpose, provider, model, status, latency_ms, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [entry.userId || null, entry.purpose || 'chat', entry.provider || null, entry.model || null, entry.status, entry.latencyMs || null, err]
    );
  } catch (err) {
    console.warn('[ai-log] não foi possível gravar a chamada:', err.message);
  }
}

async function postChat(url, apiKey, body, timeoutMs) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`provedor respondeu HTTP ${res.status}`);
        await sleep(400 * (attempt + 1));
        continue;
      }
      return { status: res.status, text };
    } catch (err) {
      lastErr = err.name === 'AbortError' ? new Error('tempo esgotado ao chamar o provedor de IA') : err;
      await sleep(400 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('falha ao chamar o provedor de IA');
}

function endpoint(provider) {
  if (provider === 'xai') return { url: XAI_URL, key: process.env.XAI_API_KEY };
  if (provider === 'openai') return { url: OPENAI_URL, key: process.env.OPENAI_API_KEY };
  if (provider === 'groq') return { url: GROQ_URL, key: process.env.GROQ_API_KEY };
  return null;
}

async function completeWith(provider, messages, options) {
  const vision = !!options.vision;
  const model = options.model || modelFor(provider, vision);
  const timeoutMs = options.timeoutMs || (vision ? Number(process.env.AI_VISION_TIMEOUT_MS || 60000) : Number(process.env.AI_TIMEOUT_MS || 45000));

  if (provider === 'vertex') {
    const text = await vertexMedgemma.chatCompletion(messages, { ...options, model, timeoutMs });
    return { text, provider, model };
  }

  const ep = endpoint(provider);
  const body = {
    model,
    messages,
    temperature: options.temperature != null ? options.temperature : 0.2,
    max_tokens: options.maxTokens || (options.json ? 1800 : 900),
  };
  if (options.json) body.response_format = { type: 'json_object' };
  if (provider === 'xai') body.reasoning_effort = process.env.XAI_REASONING_EFFORT || 'high';
  if (provider === 'groq' && /gpt-oss|qwen3/i.test(model)) {
    // Modelos de raciocínio no Groq: esconder o raciocínio e deixar tokens para a resposta.
    body.reasoning_effort = process.env.GROQ_REASONING_EFFORT || 'medium';
    body.include_reasoning = false;
    body.max_tokens = Math.max(body.max_tokens, options.json ? 3000 : 2000);
  }

  let response = await postChat(ep.url, ep.key, body, timeoutMs);
  if (response.status === 400 && (body.reasoning_effort || body.response_format)) {
    const retry = { ...body };
    delete retry.reasoning_effort;
    delete retry.include_reasoning;
    if (/response_format|json_object/i.test(response.text)) delete retry.response_format;
    if (JSON.stringify(retry) !== JSON.stringify(body)) {
      response = await postChat(ep.url, ep.key, retry, timeoutMs);
    }
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`provedor ${provider} recusou a chamada (HTTP ${response.status})`);
  }
  let data;
  try { data = JSON.parse(response.text); } catch { throw new Error(`resposta inválida de ${provider}`); }
  const text = data?.choices?.[0]?.message?.content;
  if (!text || !String(text).trim()) throw new Error(`resposta vazia de ${provider}`);
  return { text: String(text).trim(), provider, model };
}

async function complete(messages, options = {}) {
  const chain = providerChain(options);
  if (chain.length === 0) {
    const err = new Error(options.vision
      ? 'Nenhum provedor com visão configurado. Defina XAI_API_KEY ou OPENAI_API_KEY.'
      : 'Nenhum provedor de IA configurado.');
    await logCall({ userId: options.userId, purpose: options.purpose || 'chat', status: 'unconfigured', error: err.message });
    throw err;
  }

  let lastErr = null;
  for (const provider of chain) {
    const started = Date.now();
    try {
      const out = await completeWith(provider, messages, options);
      await logCall({
        userId: options.userId,
        purpose: options.purpose || 'chat',
        provider: out.provider,
        model: out.model,
        status: 'ok',
        latencyMs: Date.now() - started,
      });
      return out;
    } catch (err) {
      lastErr = err;
      await logCall({
        userId: options.userId,
        purpose: options.purpose || 'chat',
        provider,
        model: modelFor(provider, !!options.vision),
        status: 'error',
        latencyMs: Date.now() - started,
        error: err.message,
      });
      console.warn(`[ai] ${provider} falhou, tentando próximo provedor:`, err.message);
    }
  }
  throw lastErr || new Error('Todos os provedores de IA falharam.');
}

module.exports = {
  DEFAULTS,
  modelFor,
  providerChain,
  isConfigured,
  publicStatus,
  complete,
  supportsVision,
};
