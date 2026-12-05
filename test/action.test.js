import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('runs the action end to end against a fake GitHub and xAI', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-review-action-'));
  const eventPath = path.join(dir, 'event.json');
  const outputPath = path.join(dir, 'output');

  fs.writeFileSync(
    eventPath,
    JSON.stringify({
      pull_request: {
        number: 5,
        draft: false,
        title: 'Add payment retry',
        head: { repo: { fork: false }, sha: 'deadbeef' },
        base: { ref: 'main' },
      },
    }),
  );
  fs.writeFileSync(outputPath, '');

  const env = {
    'INPUT_XAI-API-KEY': 'test-key',
    'INPUT_GITHUB-TOKEN': 'test-token',
    GITHUB_REPOSITORY: 'acme/app',
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_OUTPUT: outputPath,
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_RUN_ID: '99',
  };
  const previous = {};
  for (const [key, value] of Object.entries(env)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }

  const originalFetch = globalThis.fetch;
  let postedBody = '';

  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);

    if (target.endsWith('/chat/completions')) {
      return json({
        model: 'grok-4.3',
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: 'The retry path can double-charge a customer.',
                findings: [
                  {
                    severity: 'high',
                    file: 'src/pay.js',
                    line: 2,
                    title: 'Retry can double-charge',
                    detail: 'A timeout retries a charge that already succeeded.',
                    suggestion: 'Reuse the idempotency key.',
                  },
                ],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      });
    }

    if (target.includes('/pulls/5/files')) {
      return json([
        {
          filename: 'src/pay.js',
          status: 'modified',
          additions: 2,
          deletions: 1,
          patch: '@@ -1 +1 @@\n-old\n+new',
        },
      ]);
    }

    if (target.includes('/pulls/5')) {
      return json({
        number: 5,
        title: 'Add payment retry',
        body: 'Retries a failed charge.',
        user: { login: 'dev' },
        base: { ref: 'main' },
        head: { ref: 'pay-retry', sha: 'deadbeef' },
      });
    }

    if (target.includes('/issues/5/comments') && init.method === 'POST') {
      postedBody = JSON.parse(init.body).body;
      return json({ id: 1, html_url: 'https://github.com/acme/app/pull/5#issuecomment-1' });
    }

    if (target.includes('/issues/5/comments')) return json([]);

    throw new Error(`Unexpected fetch: ${init.method ?? 'GET'} ${target}`);
  };

  try {
    const { run } = await import('../src/action.js');
    await run();

    assert.match(postedBody, /<!-- grok-review -->/);
    assert.match(postedBody, /Retry can double-charge/);
    assert.match(postedBody, /src\/pay\.js#L2/);

    const outputs = fs.readFileSync(outputPath, 'utf8');
    assert.match(outputs, /verdict<<[^\n]+\nfindings\n/);
    assert.match(outputs, /findings<<[^\n]+\n1\n/);
    assert.match(outputs, /comment-url<<[^\n]+\nhttps:\/\/github\.com\/acme\/app\/pull\/5#issuecomment-1\n/);
  } finally {
    globalThis.fetch = originalFetch;

    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }

    fs.rmSync(dir, { recursive: true, force: true });
  }
});
