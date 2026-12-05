import test from 'node:test';
import assert from 'node:assert/strict';

import { buildDiffContext } from '../src/diff.js';
import { buildMessages } from '../src/prompt.js';
import { chat } from '../src/grok.js';
import { parseReview, renderComment } from '../src/review.js';

test('runs the full diff to comment pipeline', async () => {
  const files = [
    {
      filename: 'src/pay.js',
      status: 'modified',
      additions: 4,
      deletions: 1,
      patch: '@@ -40,6 +40,9 @@\n+await charge(order);',
    },
  ];

  const diff = buildDiffContext(files, {
    maxChars: 20000,
    ignore: ['package-lock.json'],
  });

  const pr = {
    number: 12,
    title: 'Add payment retry',
    body: 'Retries a failed charge.',
    user: { login: 'dev' },
    base: { ref: 'main' },
    head: { ref: 'pay-retry' },
  };

  const messages = buildMessages({ pr, diff, repoFullName: 'acme/app' });

  const modelOutput = JSON.stringify({
    summary: 'The retry can charge the customer twice.',
    findings: [
      {
        severity: 'critical',
        file: 'src/pay.js',
        line: 44,
        title: 'Retry can double-charge',
        detail: 'A timeout retries a request that already succeeded.',
        suggestion: 'Reuse the idempotency key on every attempt.',
        confidence: 'high',
      },
    ],
  });

  const result = await chat({
    apiKey: 'test-key',
    model: 'grok-4.3',
    messages,
    sleep: async () => {},
    fetchImpl: async (url, init) => {
      const payload = JSON.parse(init.body);

      assert.equal(url, 'https://api.x.ai/v1/chat/completions');
      assert.equal(payload.model, 'grok-4.3');
      assert.match(payload.messages[1].content, /src\/pay\.js/);

      return new Response(
        JSON.stringify({
          model: 'grok-4.3',
          choices: [{ message: { content: modelOutput } }],
        }),
        { status: 200 },
      );
    },
  });

  const review = parseReview(result.content);
  const body = renderComment({
    review,
    meta: {
      model: 'grok-4.3',
      owner: 'acme',
      repo: 'app',
      headSha: 'deadbeef',
      reviewedFiles: diff.included.length,
      diffChars: diff.chars,
      skippedFiles: diff.skipped.length,
    },
  });

  assert.equal(review.findings.length, 1);
  assert.match(body, /Retry can double-charge/);
  assert.match(body, /src\/pay\.js#L44/);
});
