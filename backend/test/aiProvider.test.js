const test = require('node:test');
const assert = require('node:assert/strict');

function freshProvider() {
  delete require.cache[require.resolve('../src/services/aiProvider')];
  return require('../src/services/aiProvider');
}

test('sem chaves, nenhum provedor fica ativo', () => {
  const saved = { ...process.env };
  delete process.env.XAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.AI_PROVIDER;
  delete process.env.LLM_PROVIDER;
  delete process.env.VERTEX_PROJECT_ID;
  delete process.env.GOOGLE_VERTEX_SA_KEY;
  const ai = freshProvider();
  assert.equal(ai.isConfigured(), false);
  assert.deepEqual(ai.providerChain(), []);
  Object.assign(process.env, saved);
});

test('Grok 4.7 é o padrão de texto e de visão, com fallback configurável', () => {
  const saved = { ...process.env };
  process.env.XAI_API_KEY = 'test-key';
  process.env.OPENAI_API_KEY = 'test-openai';
  delete process.env.AI_PROVIDER;
  delete process.env.XAI_REASONING_MODEL;
  delete process.env.XAI_VISION_MODEL;
  const ai = freshProvider();
  assert.equal(ai.providerChain()[0], 'xai');
  assert.deepEqual(ai.providerChain().slice(0, 2), ['xai', 'openai']);
  assert.equal(ai.modelFor('xai', false), 'grok-4.7');
  assert.equal(ai.modelFor('xai', true), 'grok-4.7');
  assert.equal(ai.modelFor('openai', true), 'gpt-4.1');
  process.env.AI_PROVIDER = 'groq';
  process.env.GROQ_API_KEY = 'test-groq';
  process.env.GROQ_MODEL = 'llama-3.3-70b-versatile';
  const forced = freshProvider();
  assert.equal(forced.providerChain()[0], 'groq');
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    if (calls === 1) return { status: 500, text: async () => 'busy' };
    return { status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: 'ok' } }] }) };
  };
  return forced.complete([{ role: 'user', content: 'ping' }], { purpose: 'test', userId: null }).then((out) => {
    assert.equal(out.text, 'ok');
    assert.equal(calls >= 2, true);
  }).finally(() => {
    global.fetch = originalFetch;
    Object.assign(process.env, saved);
    for (const key of ['XAI_API_KEY', 'OPENAI_API_KEY', 'GROQ_API_KEY', 'AI_PROVIDER', 'GROQ_MODEL']) {
      if (!(key in saved)) delete process.env[key];
    }
  });
});
