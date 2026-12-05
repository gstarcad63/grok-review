import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { INLINE_MARKER, MARKER } from '../src/review.js';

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
    'INPUT_API-KEY': 'test-key',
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

test('posts inline comments and removes stale bot comments when enabled', async () => {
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
    'INPUT_API-KEY': 'test-key',
    'INPUT_GITHUB-TOKEN': 'test-token',
    'INPUT_INLINE-COMMENTS': 'true',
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
  let summaryBody = '';
  let reviewPayload = null;
  const deleted = [];

  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    const method = init.method ?? 'GET';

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
                  {
                    severity: 'low',
                    file: 'src/pay.js',
                    line: 999,
                    title: 'Outside the diff',
                    detail: 'This line is not part of the reviewed patch.',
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
          patch: '@@ -1 +1,2 @@\n-old\n+new\n+added',
        },
      ]);
    }

    if (target.includes('/pulls/5/comments')) {
      return json([
        {
          id: 11,
          body: `${INLINE_MARKER}\nstale`,
          user: { login: 'github-actions[bot]' },
        },
        {
          id: 12,
          body: `${INLINE_MARKER}\nhuman`,
          user: { login: 'dev' },
        },
        {
          id: 13,
          body: 'unrelated bot comment',
          user: { login: 'github-actions[bot]' },
        },
      ]);
    }

    if (target.includes('/pulls/5/reviews')) {
      reviewPayload = JSON.parse(init.body);
      return json({ id: 77 });
    }

    if (target.includes('/pulls/comments/') && method === 'DELETE') {
      deleted.push(Number(target.split('/').pop()));
      return json({});
    }

    if (target.includes('/issues/5/comments')) {
      return json([
        {
          id: 1,
          body: `${MARKER}\nexisting review`,
          user: { login: 'github-actions[bot]' },
          html_url: 'https://github.com/acme/app/pull/5#issuecomment-1',
        },
      ]);
    }

    if (target.includes('/issues/comments/1')) {
      summaryBody = JSON.parse(init.body).body;
      return json({ id: 1, html_url: 'https://github.com/acme/app/pull/5#issuecomment-1' });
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

    throw new Error(`Unexpected fetch: ${method} ${target}`);
  };

  try {
    const { run } = await import('../src/action.js');
    await run();

    assert.ok(reviewPayload, 'expected a review POST');
    assert.equal(reviewPayload.commit_id, 'deadbeef');
    assert.equal(reviewPayload.body, INLINE_MARKER);
    assert.equal(reviewPayload.event, 'COMMENT');
    assert.equal(reviewPayload.comments.length, 1);

    const [comment] = reviewPayload.comments;
    assert.equal(comment.path, 'src/pay.js');
    assert.equal(comment.line, 2);
    assert.equal(comment.side, 'RIGHT');
    assert.match(comment.body, /<!-- grok-review-inline -->/);
    assert.match(comment.body, /Retry can double-charge/);

    assert.deepEqual(deleted, [11]);
    assert.match(summaryBody, /<sub>1 inline comment\(s\) posted<\/sub>/);
    assert.match(summaryBody, /<sub>1 finding\(s\) could not be placed inline<\/sub>/);
    assert.match(summaryBody, /Retry can double-charge/);
    assert.match(summaryBody, /Outside the diff/);

    const outputs = fs.readFileSync(outputPath, 'utf8');
    assert.match(outputs, /verdict<<[^\n]+\nfindings\n/);
    assert.match(outputs, /findings<<[^\n]+\n2\n/);
  } finally {
    globalThis.fetch = originalFetch;

    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }

    fs.rmSync(dir, { recursive: true, force: true });
  }
});
