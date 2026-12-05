import test from 'node:test';
import assert from 'node:assert/strict';

import { chat } from '../src/grok.js';

function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function completion(content) {
  return {
    model: 'grok-4.3',
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  };
}

const base = {
  apiKey: 'test-key',
  model: 'grok-4.3',
  messages: [{ role: 'user', content: 'review this' }],
  sleep: async () => {},
};

test('posts to the chat completions endpoint and returns content', async () => {
  let seenUrl = '';
  let seenHeaders = {};

  const result = await chat({
    ...base,
    sessionId: 'acme-app-pr-5',
    fetchImpl: async (url, init) => {
      seenUrl = url;
      seenHeaders = init.headers;
      return jsonResponse(completion('{"summary":"ok","findings":[]}'));
    },
  });

  assert.equal(seenUrl, 'https://api.x.ai/v1/chat/completions');
  assert.equal(seenHeaders.Authorization, 'Bearer test-key');
  assert.equal(seenHeaders['User-Agent'], 'grok-review/0.1.0');
  assert.equal(seenHeaders['x-opencode-session'], 'acme-app-pr-5');
  assert.equal(result.content, '{"summary":"ok","findings":[]}');
  assert.equal(result.usage.prompt_tokens, 10);
});

test('retries retryable errors with backoff', async () => {
  let calls = 0;
  const delays = [];

  const result = await chat({
    ...base,
    sleep: async (ms) => { delays.push(ms); },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return jsonResponse({ error: 'overloaded' }, 503);
      return jsonResponse(completion('ok'));
    },
  });

  assert.equal(calls, 2);
  assert.deepEqual(delays, [1000]);
  assert.equal(result.content, 'ok');
});

test('respects retry-after on 429', async () => {
  let calls = 0;
  const delays = [];

  await chat({
    ...base,
    sleep: async (ms) => { delays.push(ms); },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '7' });
      }
      return jsonResponse(completion('ok'));
    },
  });

  assert.deepEqual(delays, [7000]);
});

test('does not retry authentication errors', async () => {
  let calls = 0;

  await assert.rejects(
    chat({
      ...base,
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse({ error: 'invalid key' }, 401);
      },
    }),
    /401/,
  );

  assert.equal(calls, 1);
});

test('accepts content split into parts', async () => {
  const result = await chat({
    ...base,
    fetchImpl: async () =>
      jsonResponse(completion([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])),
  });

  assert.equal(result.content, 'ab');
});

test('rejects an empty message', async () => {
  await assert.rejects(
    chat({
      ...base,
      fetchImpl: async () => jsonResponse(completion('   ')),
    }),
    /empty message/,
  );
});

test('rejects a non-JSON response', async () => {
  await assert.rejects(
    chat({
      ...base,
      fetchImpl: async () => new Response('gateway error', { status: 200 }),
    }),
    /non-JSON/,
  );
});
