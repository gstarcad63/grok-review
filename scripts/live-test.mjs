import { buildDiffContext } from '../src/diff.js';
import { buildMessages } from '../src/prompt.js';
import { chat } from '../src/grok.js';
import { parseReview, renderComment } from '../src/review.js';

const apiKey = process.env.API_KEY || process.env.XAI_API_KEY || process.env.OPENCODE_API_KEY;
if (!apiKey) {
  console.error('Set API_KEY (or XAI_API_KEY / OPENCODE_API_KEY) first.');
  process.exit(1);
}

const baseUrl = (process.env.BASE_URL || 'https://api.x.ai/v1').replace(/\/+$/, '');
const model = process.env.MODEL || 'grok-4.3';
const isOpenCode = /opencode\.ai/i.test(baseUrl);

const files = [
  {
    filename: 'src/files.js',
    status: 'modified',
    additions: 9,
    deletions: 1,
    patch: `@@ -1,6 +1,14 @@
 import path from 'node:path';
+import fs from 'node:fs/promises';
 
-export function userFile(baseDir, name) {
-  return path.join(baseDir, name);
+export function userFile(baseDir, name) {
+  return path.join(baseDir, name);
+}
+
+export async function readUserFile(baseDir, name) {
+  const target = userFile(baseDir, name);
+  return fs.readFile(target, 'utf8');
 }
`,
  },
  {
    filename: 'src/retry.js',
    status: 'modified',
    additions: 12,
    deletions: 3,
    patch: `@@ -1,10 +1,19 @@
-export async function withRetry(fn, retries) {
-  return fn();
+export async function withRetry(fn, retries = 3) {
+  let lastError;
+  for (let attempt = 0; attempt < retries; attempt += 1) {
+    try {
+      return await fn();
+    } catch (error) {
+      lastError = error;
+    }
+  }
+  throw lastError;
 }
+
+export function parseCount(value) {
+  return Number.parseInt(value, 10);
+}
`,
  },
];

const pr = {
  number: 1,
  title: 'Add user file reader and retry helper',
  body: 'Two small helpers for the upload flow.',
  user: { login: 'local' },
  base: { ref: 'main' },
  head: { ref: 'demo' },
};

const diff = buildDiffContext(files, { maxChars: 20000, ignore: [] });
const messages = buildMessages({ pr, diff, repoFullName: 'local/demo' });

const result = await chat({
  apiKey,
  baseUrl,
  model,
  messages,
  sessionId: isOpenCode ? 'grok-review-local-demo' : '',
});

const review = parseReview(result.content);
const body = renderComment({
  review,
  meta: {
    model: result.model || model,
    owner: '',
    repo: '',
    headSha: '',
    reviewedFiles: diff.included.length,
    diffChars: diff.chars,
    skippedFiles: diff.skipped.length,
  },
});

console.log(`Endpoint: ${baseUrl}`);
console.log(`Model: ${result.model || model}`);
if (result.usage) {
  console.log(
    `Tokens: ${result.usage.prompt_tokens ?? 0} in / ${result.usage.completion_tokens ?? 0} out`,
  );
}
console.log(`Findings: ${review.findings.length}`);
console.log('');
console.log(body);
