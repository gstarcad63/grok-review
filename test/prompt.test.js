import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMessages } from '../src/prompt.js';

const pr = {
  number: 7,
  title: 'Fix retry loop',
  body: 'Retries were unbounded.',
  user: { login: 'dev' },
  base: { ref: 'main' },
  head: { ref: 'fix/retry' },
};

const diff = {
  text: '--- FILE: src/upload.js (modified, +3/-1) ---\n@@ -1 +1 @@\n+retry()',
  included: [],
  skipped: [{ filename: 'assets/logo.png', reason: 'binary or too large' }],
  chars: 60,
};

test('includes PR metadata, diff and skipped files', () => {
  const [system, user] = buildMessages({
    pr,
    diff,
    repoFullName: 'acme/app',
  });

  assert.match(system.content, /Return a single JSON object/);
  assert.match(user.content, /Pull request #7: Fix retry loop/);
  assert.ok(user.content.includes('+retry()'));
  assert.match(user.content, /assets\/logo\.png \(binary or too large\)/);
  assert.match(user.content, /Write all prose in English/);
});

test('adds a language rule and extra instructions', () => {
  const [, user] = buildMessages({
    pr,
    diff,
    repoFullName: 'acme/app',
    language: 'zh-CN',
    extraInstructions: 'Focus on database migrations.',
  });

  assert.match(user.content, /in zh-CN/);
  assert.match(user.content, /Focus on database migrations\./);
});

test('truncates a long PR description', () => {
  const [, user] = buildMessages({
    pr: { ...pr, body: 'x'.repeat(5000) },
    diff,
    repoFullName: 'acme/app',
    maxBodyChars: 1000,
  });

  assert.match(user.content, /\[\.\.\. truncated \.\.\.\]/);
  assert.ok(user.content.length < 4000);
});

test('handles a missing description', () => {
  const [, user] = buildMessages({
    pr: { ...pr, body: null },
    diff,
    repoFullName: 'acme/app',
  });

  assert.match(user.content, /\(no description\)/);
});
