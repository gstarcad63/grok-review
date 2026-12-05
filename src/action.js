import fs from 'node:fs';
import {
  getInput,
  getIntInput,
  getBoolInput,
  setOutput,
  notice,
  warning,
  error,
  appendSummary,
} from './inputs.js';
import { GitHubClient } from './github.js';
import { buildDiffContext } from './diff.js';
import { buildMessages } from './prompt.js';
import { chat } from './grok.js';
import {
  INLINE_MARKER,
  findStickyComment,
  groupInlineFindings,
  parseReview,
  renderComment,
  renderInlineComment,
} from './review.js';
import { isSeverity, meetsThreshold } from './severity.js';

const DEFAULT_IGNORE = [
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'Cargo.lock',
  'poetry.lock',
  'go.sum',
  'composer.lock',
  '*.min.js',
  '*.min.css',
  '*.map',
  '*.snap',
  'dist/**',
  'build/**',
  'vendor/**',
  'node_modules/**',
];

const SKIP_MARKER = /\[skip grok\]/i;

function readEvent() {
  const eventPath = process.env.GITHUB_EVENT_PATH;

  if (!eventPath || !fs.existsSync(eventPath)) {
    throw new Error('GITHUB_EVENT_PATH is not set. This action must run in a GitHub Actions workflow.');
  }

  return JSON.parse(fs.readFileSync(eventPath, 'utf8'));
}

function parseList(value) {
  return String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function skipped(reason) {
  notice(`Skipping Grok review: ${reason}`);
  setOutput('verdict', 'skipped');
  setOutput('findings', 0);
}

export async function run() {
  const failOnError = getBoolInput('fail-on-error', false);

  try {
    await reviewPullRequest();
  } catch (err) {
    error(`Grok review failed: ${err?.message ?? err}`);
    if (failOnError) throw err;
  }
}

async function reviewPullRequest() {
  const event = readEvent();
  const pr = event.pull_request;

  if (!pr) {
    skipped('the workflow was not triggered by a pull_request event');
    return;
  }
  if (pr.draft) {
    skipped('the pull request is a draft');
    return;
  }
  if (!pr.head?.repo || pr.head.repo.fork) {
    skipped('pull requests from forks do not receive secrets or a writable token');
    return;
  }
  if (SKIP_MARKER.test(pr.title ?? '')) {
    skipped('the title contains [skip grok]');
    return;
  }

  const apiKey = getInput('api-key');
  if (!apiKey) {
    throw new Error('The api-key input is empty. Add XAI_API_KEY or OPENCODE_API_KEY as a repository secret.');
  }

  const repoFullName = process.env.GITHUB_REPOSITORY ?? '';
  const [owner, repo] = repoFullName.split('/');
  if (!owner || !repo) {
    throw new Error('GITHUB_REPOSITORY is not set. This action must run in a GitHub Actions workflow.');
  }

  const githubToken = getInput('github-token') || process.env.GITHUB_TOKEN || '';
  if (!githubToken) {
    throw new Error('A GitHub token is required. Set the github-token input or GITHUB_TOKEN.');
  }

  const model = getInput('model') || 'grok-4.3';
  const baseUrl = getInput('base-url') || 'https://api.x.ai/v1';
  const sessionId = /opencode\.ai/i.test(baseUrl)
    ? `grok-review-${owner}-${repo}-${pr.number}`.replace(/[^a-zA-Z0-9_.-]/g, '-')
    : '';
  const language = getInput('language') || 'en';
  const extraInstructions = getInput('extra-instructions');
  const commentOnClean = getBoolInput('comment-on-clean', true);
  const inlineComments = getBoolInput('inline-comments', false);

  const maxDiffChars = getIntInput('max-diff-chars', {
    defaultValue: 60000,
    min: 2000,
    max: 400000,
  });
  const maxFiles = getIntInput('max-files', { defaultValue: 50, min: 1, max: 300 });

  const ignoreInput = parseList(getInput('ignore'));
  const ignore = ignoreInput.length > 0 ? ignoreInput : DEFAULT_IGNORE;

  const thresholdInput = (getInput('severity-threshold') || 'low').toLowerCase();
  let threshold = 'low';
  if (isSeverity(thresholdInput)) {
    threshold = thresholdInput;
  } else {
    warning(`Unknown severity-threshold "${thresholdInput}", using "low"`);
  }

  const failOnInput = (getInput('fail-on') || 'none').toLowerCase();
  let failOn = 'none';
  if (failOnInput === 'none' || isSeverity(failOnInput)) {
    failOn = failOnInput;
  } else {
    warning(`Unknown fail-on value "${failOnInput}", disabling failure`);
  }

  const client = new GitHubClient({ token: githubToken, owner, repo });
  const pull = await client.getPull(pr.number);
  const files = await client.listPullFiles(pr.number, maxFiles);
  const diff = buildDiffContext(files, { maxChars: maxDiffChars, ignore });

  if (diff.chars === 0) {
    notice('No reviewable diff was found (all files ignored, binary, or empty).');
    setOutput('verdict', 'skipped');
    setOutput('findings', 0);
    return;
  }

  const messages = buildMessages({
    pr: pull,
    diff,
    repoFullName,
    language,
    extraInstructions,
  });

  const result = await chat({ apiKey, baseUrl, model, messages, sessionId });
  const parsed = parseReview(result.content);
  const findings = parsed.findings.filter((finding) => meetsThreshold(finding.severity, threshold));

  const serverUrl = process.env.GITHUB_SERVER_URL || 'https://github.com';
  const runUrl = process.env.GITHUB_RUN_ID
    ? `${serverUrl}/${repoFullName}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : '';

  const headSha = pull.head?.sha ?? pr.head?.sha ?? '';
  const comments = await client.listIssueComments(pr.number);
  const existing = findStickyComment(comments);

  let inlinePosted = 0;
  let inlineSkipped = 0;

  if (inlineComments) {
    const { groups, skipped: skippedInline } = groupInlineFindings(findings, diff.included);
    inlineSkipped = skippedInline;

    const author = existing?.user?.login ?? '';
    let stale = [];
    if (author) {
      try {
        const reviewComments = await client.listReviewComments(pr.number);
        stale = reviewComments.filter(
          (comment) => comment.body?.includes(INLINE_MARKER) && comment.user?.login === author,
        );
      } catch (err) {
        warning(`Could not list inline comments: ${err?.message ?? err}`);
      }
    }

    let posted = false;
    if (groups.length > 0) {
      if (!headSha) {
        warning('Could not post inline comments: the pull request head SHA is missing.');
      } else {
        try {
          await client.createReview(pr.number, {
            commitId: headSha,
            body: INLINE_MARKER,
            comments: groups.map((group) => ({
              path: group.path,
              line: group.line,
              side: 'RIGHT',
              body: renderInlineComment(group.findings),
            })),
          });
          inlinePosted = groups.length;
          posted = true;
        } catch (err) {
          warning(`Could not post inline comments: ${err?.message ?? err}`);
        }
      }
    }

    if (groups.length === 0 || posted) {
      for (const comment of stale) {
        try {
          await client.deleteReviewComment(comment.id);
        } catch (err) {
          warning(`Could not delete inline comment ${comment.id}: ${err?.message ?? err}`);
        }
      }
    }
  }

  const meta = {
    model: result.model || model,
    owner,
    repo,
    headSha,
    serverUrl,
    runUrl,
    reviewedFiles: diff.included.length,
    diffChars: diff.chars,
    skippedFiles: diff.skipped.length,
    inlinePosted,
    inlineSkipped,
  };

  const shouldComment = findings.length > 0 || commentOnClean || Boolean(existing);

  let commentUrl = '';
  if (shouldComment) {
    const body = renderComment({ review: { summary: parsed.summary, findings }, meta });

    if (existing) {
      const updated = await client.updateComment(existing.id, body);
      commentUrl = updated?.html_url ?? existing.html_url ?? '';
    } else {
      const created = await client.createComment(pr.number, body);
      commentUrl = created?.html_url ?? '';
    }
  }

  setOutput('findings', findings.length);
  setOutput('verdict', findings.length > 0 ? 'findings' : 'clean');
  setOutput('comment-url', commentUrl);

  const summaryLines = ['## Grok review', ''];
  summaryLines.push(findings.length === 0 ? 'No issues found.' : `${findings.length} finding(s).`);
  if (commentUrl) summaryLines.push('', `[View the review comment](${commentUrl})`);

  if (result.usage) {
    const input = result.usage.prompt_tokens ?? 0;
    const output = result.usage.completion_tokens ?? 0;
    summaryLines.push('', `<sub>Tokens: ${input} in / ${output} out</sub>`);
  }

  appendSummary(summaryLines.join('\n'));

  if (failOn !== 'none') {
    const blocking = findings.filter((finding) => meetsThreshold(finding.severity, failOn));
    if (blocking.length > 0) {
      error(`${blocking.length} finding(s) at or above "${failOn}" severity`);
      process.exitCode = 1;
    }
  }
}
