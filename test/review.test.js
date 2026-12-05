import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MARKER,
  INLINE_MARKER,
  extractJson,
  groupInlineFindings,
  parseReview,
  renderComment,
  renderInlineComment,
  findStickyComment,
} from '../src/review.js';

const meta = {
  model: 'grok-4.3',
  owner: 'acme',
  repo: 'app',
  headSha: 'abc123',
  serverUrl: 'https://github.com',
  runUrl: 'https://github.com/acme/app/actions/runs/1',
  reviewedFiles: 2,
  diffChars: 1200,
  skippedFiles: 1,
};

const sample = {
  summary: 'The retry path can double-charge a user.',
  findings: [
    {
      severity: 'low',
      file: 'src/ui.js',
      line: 9,
      title: 'Misleading flag name',
      detail: 'The flag is read as a string.',
      suggestion: 'Rename it to isEnabled.',
      confidence: 'medium',
    },
    {
      severity: 'critical',
      file: 'src/pay.js',
      line: 42,
      title: 'Retry can double-charge',
      detail: 'A timeout retries a non-idempotent request.',
      suggestion: 'Reuse the idempotency key on retry.',
      confidence: 'high',
    },
    {
      severity: 'critical',
      file: 'src/pay.js',
      line: 42,
      title: 'Retry can double-charge',
      detail: 'duplicate',
    },
  ],
};

test('parses JSON wrapped in a markdown fence', () => {
  const review = parseReview(`\`\`\`json\n${JSON.stringify(sample)}\n\`\`\``);

  assert.equal(review.summary, sample.summary);
  assert.equal(review.findings.length, 2);
  assert.equal(review.findings[0].severity, 'critical');
  assert.equal(review.findings[1].severity, 'low');
});

test('ignores commentary around the JSON object', () => {
  const review = parseReview(`Here is the review:\n${JSON.stringify(sample)}\nDone.`);
  assert.equal(review.findings.length, 2);
});

test('accepts a bare array of findings', () => {
  const review = parseReview('[{"severity":"high","file":"a.js","title":"x"}]');

  assert.equal(review.findings.length, 1);
  assert.equal(review.findings[0].severity, 'high');
  assert.equal(review.findings[0].line, null);
});

test('normalizes unknown severity and drops entries without a file', () => {
  const review = parseReview(
    '{"findings":[{"severity":"urgent","file":"./a.js","title":"x"},{"severity":"high","title":"no file"}]}',
  );

  assert.equal(review.findings.length, 1);
  assert.equal(review.findings[0].severity, 'medium');
  assert.equal(review.findings[0].file, 'a.js');
});

test('rejects a response that is not JSON', () => {
  assert.throws(() => parseReview('I could not review this.'), /did not contain JSON/);
});

test('extractJson handles braces inside strings', () => {
  assert.deepEqual(JSON.parse(extractJson('text {"a":"}","b":{"c":1}} tail')), {
    a: '}',
    b: { c: 1 },
  });
});

test('extractJson skips bracketed prose before the object', () => {
  assert.deepEqual(JSON.parse(extractJson('Findings [1-2] follow: {"a":1}')), { a: 1 });
});

test('renders the marker, table, links and footer', () => {
  const body = renderComment({ review: parseReview(JSON.stringify(sample)), meta });

  assert.ok(body.startsWith(MARKER));
  assert.match(body, /### Grok review: 2 findings/);
  assert.match(body, /🔴 critical/);
  assert.match(
    body,
    /https:\/\/github\.com\/acme\/app\/blob\/abc123\/src\/pay\.js#L42/,
  );
  assert.match(body, /1\.2k diff chars/);
  assert.match(body, /\[run\]\(https:\/\/github\.com\/acme\/app\/actions\/runs\/1\)/);
});

test('escapes HTML and table pipes from the model', () => {
  const body = renderComment({
    review: {
      summary: '<script>alert(1)</script>',
      findings: [
        {
          severity: 'high',
          file: 'a.js',
          line: 1,
          title: 'a | b',
          detail: '<b>bad</b>',
          suggestion: 'use <safe>',
        },
      ],
    },
    meta,
  });

  assert.doesNotMatch(body, /<script>/);
  assert.match(body, /&lt;script&gt;/);
  assert.match(body, /a \\\| b/);
  assert.doesNotMatch(body, /<b>bad<\/b>/);
});

test('renders a clean review without the findings table', () => {
  const body = renderComment({
    review: { summary: 'Nothing to flag.', findings: [] },
    meta,
  });

  assert.match(body, /no blocking issues found/);
  assert.match(body, /Nothing to flag\./);
  assert.doesNotMatch(body, /\| # \|/);
});

test('clamps comments to GitHub size limits', () => {
  const body = renderComment({
    review: {
      summary: 's',
      findings: [
        { severity: 'low', file: 'a.js', line: 1, title: 't', detail: 'x'.repeat(70000) },
      ],
    },
    meta,
  });

  assert.ok(body.length <= 60000, `comment was ${body.length} chars`);
  assert.match(body, /truncated/);
});

test('groups inline findings by file and line inside the reviewed diff', () => {
  const included = [
    { filename: 'src/pay.js', newLines: new Set([2, 10]) },
    { filename: 'src/ui.js', newLines: new Set([3]) },
  ];
  const findings = [
    { file: 'src/pay.js', line: 2, title: 'first' },
    { file: 'src/pay.js', line: 2, title: 'second' },
    { file: 'src/pay.js', line: 99, title: 'outside' },
    { file: 'src/missing.js', line: 2, title: 'missing file' },
    { file: 'src/ui.js', line: null, title: 'missing line' },
    { file: 'src/ui.js', line: 3, title: 'third' },
  ];

  const { groups, skipped } = groupInlineFindings(findings, included);

  assert.equal(skipped, 3);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0], {
    path: 'src/pay.js',
    line: 2,
    findings: [findings[0], findings[1]],
  });
  assert.deepEqual(groups[1], {
    path: 'src/ui.js',
    line: 3,
    findings: [findings[5]],
  });
});

test('renders an inline comment with a marker and escaped prose', () => {
  const body = renderInlineComment([
    {
      severity: 'high',
      title: 'a <b> & c',
      detail: '<script>alert(1)</script>',
      suggestion: 'use <safe>',
    },
    { severity: 'low', title: 'second', detail: 'details', suggestion: '' },
  ]);

  assert.ok(body.startsWith(INLINE_MARKER));
  assert.match(body, /🟠 high/);
  assert.match(body, /a &lt;b&gt; &amp; c/);
  assert.match(body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(body, /<script>/);
  assert.match(body, /\*\*Suggested fix:\*\* use &lt;safe&gt;/);
  assert.match(body, /🔵 low/);
});

test('clamps inline comments to GitHub size limits', () => {
  const body = renderInlineComment([
    { severity: 'low', title: 't', detail: 'x'.repeat(70000), suggestion: '' },
  ]);

  assert.ok(body.length <= 60000, `inline comment was ${body.length} chars`);
  assert.ok(body.startsWith(INLINE_MARKER));
  assert.match(body, /truncated/);
});

test('renders inline footer counts only when nonzero', () => {
  const review = { summary: '', findings: [] };
  const base = renderComment({ review, meta });

  assert.doesNotMatch(base, /inline comment/);
  assert.equal(
    renderComment({ review, meta: { ...meta, inlinePosted: 0, inlineSkipped: 0 } }),
    base,
  );

  const findings = parseReview(JSON.stringify(sample));
  assert.equal(
    renderComment({
      review: findings,
      meta: { ...meta, inlinePosted: 0, inlineSkipped: 0 },
    }),
    renderComment({ review: findings, meta }),
  );

  const withCounts = renderComment({
    review,
    meta: { ...meta, inlinePosted: 2, inlineSkipped: 1 },
  });
  assert.match(withCounts, /<sub>2 inline comment\(s\) posted<\/sub>/);
  assert.match(withCounts, /<sub>1 finding\(s\) could not be placed inline<\/sub>/);

  const withFindings = renderComment({
    review: parseReview(JSON.stringify(sample)),
    meta: { ...meta, inlinePosted: 1, inlineSkipped: 0 },
  });
  assert.match(withFindings, /<sub>1 inline comment\(s\) posted<\/sub>/);
});

test('findStickyComment returns the most recent marked comment', () => {
  const comments = [
    { id: 1, body: 'human comment' },
    { id: 2, body: `${MARKER}\nfirst` },
    { id: 3, body: `${MARKER}\nsecond` },
  ];

  assert.equal(findStickyComment(comments).id, 3);
  assert.equal(findStickyComment([{ id: 1, body: 'hi' }]), null);
});
