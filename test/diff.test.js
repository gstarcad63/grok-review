import test from 'node:test';
import assert from 'node:assert/strict';

import { buildDiffContext } from '../src/diff.js';

function file(filename, patch, overrides = {}) {
  return {
    filename,
    status: 'modified',
    additions: 1,
    deletions: 0,
    patch,
    ...overrides,
  };
}

test('builds one diff and reports ignored and binary files', () => {
  const files = [
    file('src/app.js', '@@ -1 +1 @@\n-old\n+new'),
    file('package-lock.json', '@@ -1 +1 @@\n-a\n+b'),
    { filename: 'logo.png', status: 'added', additions: 0, deletions: 0 },
  ];

  const diff = buildDiffContext(files, {
    ignore: ['package-lock.json'],
    maxChars: 20000,
  });

  assert.match(diff.text, /src\/app\.js/);
  assert.doesNotMatch(diff.text, /package-lock/);
  assert.equal(diff.included.length, 1);
  assert.deepEqual(
    diff.skipped.map((item) => item.filename),
    ['package-lock.json', 'logo.png'],
  );
  assert.equal(diff.skipped[1].reason, 'binary or too large');
});

test('truncates a single large patch', () => {
  const diff = buildDiffContext(
    [file('big.js', 'a'.repeat(300))],
    { perFileChars: 100, maxChars: 5000 },
  );

  assert.match(diff.text, /patch truncated/);
  assert.equal(diff.included[0].truncated, true);
  assert.ok(diff.chars < 300);
});

test('honors the global character budget', () => {
  const files = Array.from({ length: 5 }, (_, index) =>
    file(`f${index}.js`, 'x'.repeat(500)),
  );

  const diff = buildDiffContext(files, { maxChars: 1600, perFileChars: 12000 });

  assert.ok(diff.chars <= 1600, `diff was ${diff.chars} chars`);
  assert.ok(diff.skipped.length > 0);
  assert.ok(diff.skipped.some((item) => item.reason === 'diff budget reached'));
});

test('truncates a file to the global budget when it is larger than the budget', () => {
  const diff = buildDiffContext(
    [file('huge.js', 'x'.repeat(4000))],
    { maxChars: 2000, perFileChars: 12000 },
  );

  assert.ok(diff.chars <= 2000);
  assert.equal(diff.included.length, 1);
});

test('returns an empty diff when nothing is reviewable', () => {
  const diff = buildDiffContext([{ filename: 'x.png', status: 'added' }]);

  assert.equal(diff.chars, 0);
  assert.equal(diff.included.length, 0);
});

test('keeps file stats for the comment footer', () => {
  const diff = buildDiffContext(
    [file('a.js', '@@ -1 +1 @@\n-a\n+b', { additions: 7, deletions: 3 })],
    { maxChars: 5000 },
  );

  assert.deepEqual(
    {
      additions: diff.included[0].additions,
      deletions: diff.included[0].deletions,
      status: diff.included[0].status,
    },
    { additions: 7, deletions: 3, status: 'modified' },
  );
});
