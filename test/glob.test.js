import test from 'node:test';
import assert from 'node:assert/strict';

import { matchesAny } from '../src/glob.js';

test('lockfile patterns match at any depth', () => {
  assert.equal(matchesAny('package-lock.json', ['package-lock.json']), true);
  assert.equal(matchesAny('web/package-lock.json', ['package-lock.json']), true);
  assert.equal(matchesAny('package-lock.json.bak', ['package-lock.json']), false);
});

test('rooted directory patterns do not match nested folders', () => {
  assert.equal(matchesAny('dist/app.js', ['dist/**']), true);
  assert.equal(matchesAny('src/dist/app.js', ['dist/**']), false);
});

test('double-star prefixes match at any depth', () => {
  assert.equal(matchesAny('app.min.js', ['**/*.min.js']), true);
  assert.equal(matchesAny('assets/js/app.min.js', ['**/*.min.js']), true);
  assert.equal(matchesAny('app.js', ['**/*.min.js']), false);
});

test('single star does not cross directories', () => {
  assert.equal(matchesAny('src/a.js', ['src/*.js']), true);
  assert.equal(matchesAny('src/deep/a.js', ['src/*.js']), false);
});

test('question mark matches exactly one character', () => {
  assert.equal(matchesAny('a1.txt', ['a?.txt']), true);
  assert.equal(matchesAny('a12.txt', ['a?.txt']), false);
});

test('patterns without a slash match nested paths', () => {
  assert.equal(matchesAny('readme.md', ['*.md']), true);
  assert.equal(matchesAny('docs/readme.md', ['*.md']), true);
});

test('windows separators are normalized', () => {
  assert.equal(matchesAny('src\\nested\\a.js', ['**/*.js']), true);
});

test('empty patterns are ignored', () => {
  assert.equal(matchesAny('a.js', ['', '   ']), false);
});
