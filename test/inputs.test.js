import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import {
  getInput,
  getBoolInput,
  getIntInput,
  setOutput,
} from '../src/inputs.js';

function withEnv(key, value, fn) {
  const previous = process.env[key];
  process.env[key] = value;

  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
}

test('getInput reads and trims INPUT_* variables', () => {
  withEnv('INPUT_TEST-VALUE', '  hello  ', () => {
    assert.equal(getInput('test-value'), 'hello');
  });
});

test('getInput throws when a required value is empty', () => {
  delete process.env.INPUT_MISSING;
  assert.throws(() => getInput('missing', { required: true }), /required/);
});

test('getBoolInput accepts common true and false values', () => {
  for (const value of ['true', '1', 'yes', 'on']) {
    withEnv('INPUT_FLAG', value, () => assert.equal(getBoolInput('flag'), true));
  }
  for (const value of ['false', '0', 'no', 'off']) {
    withEnv('INPUT_FLAG', value, () => assert.equal(getBoolInput('flag'), false));
  }
});

test('getBoolInput falls back to the default when empty', () => {
  withEnv('INPUT_FLAG', '', () => assert.equal(getBoolInput('flag', true), true));
});

test('getBoolInput rejects garbage', () => {
  withEnv('INPUT_FLAG', 'maybe', () => {
    assert.throws(() => getBoolInput('flag'), /must be a boolean/);
  });
});

test('getIntInput parses numbers and enforces bounds', () => {
  withEnv('INPUT_COUNT', '42', () => {
    assert.equal(getIntInput('count'), 42);
    assert.throws(() => getIntInput('count', { max: 10 }), /between/);
  });

  withEnv('INPUT_COUNT', '4.5', () => {
    assert.throws(() => getIntInput('count'), /must be an integer/);
  });

  withEnv('INPUT_COUNT', '', () => {
    assert.equal(getIntInput('count', { defaultValue: 7 }), 7);
  });
});

test('setOutput writes a multi-line heredoc', () => {
  const file = path.join(os.tmpdir(), `grok-review-output-${randomUUID()}`);
  const previous = process.env.GITHUB_OUTPUT;
  process.env.GITHUB_OUTPUT = file;

  try {
    setOutput('verdict', 'clean');
    setOutput('comment-url', 'https://example.com/a(b)');

    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /^verdict<<ghadelimiter_/m);
    assert.match(text, /\nclean\n/);
    assert.ok(text.includes('https://example.com/a(b)'));
  } finally {
    if (previous === undefined) delete process.env.GITHUB_OUTPUT;
    else process.env.GITHUB_OUTPUT = previous;
    fs.rmSync(file, { force: true });
  }
});
