import { normalizeSeverity } from './severity.js';

export const MARKER = '<!-- grok-review -->';
export const INLINE_MARKER = '<!-- grok-review-inline -->';

const MAX_COMMENT_CHARS = 60000;

const SEVERITY_BADGE = {
  critical: '🔴',
  high: '🟠',
  medium: '🟡',
  low: '🔵',
};

function asText(value) {
  if (typeof value === 'string') return value.trim();
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeTableCell(value) {
  return escapeHtml(value).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
}

function normalizeConfidence(value) {
  const confidence = asText(value).toLowerCase();
  return ['high', 'medium', 'low'].includes(confidence) ? confidence : '';
}

function sliceBalanced(source, start) {
  const open = source[start];
  const close = open === '{' ? '}' : ']';

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === open) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }

  return null;
}

/**
 * Pull the first parseable JSON object or array out of a model response,
 * tolerating markdown fences and commentary around it.
 */
export function extractJson(text) {
  const source = String(text ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');

  for (let i = 0; i < source.length; i += 1) {
    if (source[i] !== '{' && source[i] !== '[') continue;

    const candidate = sliceBalanced(source, i);
    if (!candidate) continue;

    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      // Not the JSON we are looking for; keep scanning.
    }
  }

  throw new Error('Model response did not contain JSON');
}

export function parseReview(text) {
  let data;
  try {
    data = JSON.parse(extractJson(text));
  } catch (err) {
    throw new Error(`Could not parse the model response as JSON: ${err.message}`);
  }

  if (Array.isArray(data)) data = { summary: '', findings: data };
  if (!data || typeof data !== 'object') throw new Error('Model response was not a JSON object');

  const findings = [];
  const seen = new Set();
  const rawFindings = Array.isArray(data.findings) ? data.findings : [];

  for (const item of rawFindings) {
    if (!item || typeof item !== 'object') continue;

    const file = asText(item.file).replace(/^\.\//, '');
    if (!file) continue;

    const lineValue = Number(item.line);
    const line = Number.isInteger(lineValue) && lineValue > 0 ? lineValue : null;
    const title = asText(item.title) || asText(item.detail).slice(0, 80) || 'Issue';
    const dedupeKey = `${file}:${line ?? ''}:${title.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    findings.push({
      severity: normalizeSeverity(item.severity),
      file,
      line,
      title,
      detail: asText(item.detail),
      suggestion: asText(item.suggestion),
      confidence: normalizeConfidence(item.confidence),
    });
  }

  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);

  return { summary: asText(data.summary), findings };
}

export function formatChars(value) {
  const chars = Number(value) || 0;
  return chars < 1000 ? String(chars) : `${(chars / 1000).toFixed(1)}k`;
}

function location(finding, { owner, repo, headSha, serverUrl = 'https://github.com' }) {
  const label = (finding.line ? `${finding.file}:${finding.line}` : finding.file).replace(/`/g, "'");

  if (!owner || !repo || !headSha) return `\`${label}\``;

  const filePath = finding.file.split('/').map(encodeURIComponent).join('/');
  const suffix = finding.line ? `#L${finding.line}` : '';
  return `[\`${label}\`](${serverUrl}/${owner}/${repo}/blob/${headSha}/${filePath}${suffix})`;
}

function clamp(text, max = MAX_COMMENT_CHARS) {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 80)}\n\n_review truncated to fit GitHub's comment limit_`;
}

export function groupInlineFindings(findings, included) {
  const byPath = new Map();
  for (const file of included ?? []) {
    if (file?.filename) byPath.set(file.filename, file);
  }

  const groups = [];
  const byKey = new Map();
  let skipped = 0;

  for (const finding of findings ?? []) {
    const file = byPath.get(finding?.file);
    if (!file || !finding.line || !file.newLines?.has(finding.line)) {
      skipped += 1;
      continue;
    }

    const key = `${finding.file}:${finding.line}`;
    let group = byKey.get(key);
    if (!group) {
      group = { path: finding.file, line: finding.line, findings: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.findings.push(finding);
  }

  return { groups, skipped };
}

export function renderInlineComment(findings) {
  const lines = [INLINE_MARKER, ''];

  for (const finding of findings) {
    lines.push(
      `#### ${SEVERITY_BADGE[finding.severity]} ${finding.severity}: ${escapeHtml(finding.title)}`,
      '',
    );
    if (finding.detail) lines.push(escapeHtml(finding.detail), '');
    if (finding.suggestion) lines.push(`**Suggested fix:** ${escapeHtml(finding.suggestion)}`, '');
  }

  return clamp(lines.join('\n'));
}

function appendInlineFooter(lines, inlinePosted, inlineSkipped) {
  if (inlinePosted) lines.push(`<sub>${inlinePosted} inline comment(s) posted</sub>`);
  if (inlineSkipped) lines.push(`<sub>${inlineSkipped} finding(s) could not be placed inline</sub>`);
}

export function renderComment({ review, meta }) {
  const { summary, findings } = review;
  const {
    model,
    runUrl = '',
    reviewedFiles = 0,
    diffChars = 0,
    skippedFiles = 0,
    inlinePosted = 0,
    inlineSkipped = 0,
  } = meta;

  const lines = [MARKER, ''];

  if (findings.length === 0) {
    lines.push('### ✅ Grok review: no blocking issues found', '');
    if (summary) lines.push(escapeHtml(summary), '');
    lines.push(
      `<sub>${reviewedFiles} file(s) reviewed · ${formatChars(diffChars)} diff chars · ${escapeHtml(model)}</sub>`,
      '',
    );
    if (skippedFiles) {
      lines.push(`<sub>${skippedFiles} file(s) skipped (ignored, binary, or over budget)</sub>`);
    }
    appendInlineFooter(lines, inlinePosted, inlineSkipped);
    return clamp(lines.join('\n'));
  }

  lines.push(`### Grok review: ${findings.length} finding${findings.length === 1 ? '' : 's'}`, '');
  if (summary) lines.push(escapeHtml(summary), '');

  lines.push('| # | Severity | Location | Finding |', '| --- | --- | --- | --- |');
  findings.forEach((finding, index) => {
    lines.push(
      `| ${index + 1} | ${SEVERITY_BADGE[finding.severity]} ${finding.severity} | ${location(finding, meta)} | ${escapeTableCell(finding.title)} |`,
    );
  });
  lines.push('');

  findings.forEach((finding, index) => {
    lines.push(`#### ${index + 1}. ${SEVERITY_BADGE[finding.severity]} ${escapeHtml(finding.title)}`, '');

    const confidence = finding.confidence && finding.confidence !== 'high'
      ? ` · ${finding.confidence} confidence`
      : '';
    lines.push(`**Location:** ${location(finding, meta)}${confidence}`, '');

    if (finding.detail) lines.push(escapeHtml(finding.detail), '');
    if (finding.suggestion) lines.push(`**Suggested fix:** ${escapeHtml(finding.suggestion)}`, '');
  });

  const footer = [
    `${reviewedFiles} file(s) reviewed`,
    `${formatChars(diffChars)} diff chars`,
    escapeHtml(model),
  ];
  lines.push(`<sub>${footer.join(' · ')}${runUrl ? ` · [run](${runUrl})` : ''}</sub>`);
  if (skippedFiles) {
    lines.push('', `<sub>${skippedFiles} file(s) skipped (ignored, binary, or over budget)</sub>`);
  }
  appendInlineFooter(lines, inlinePosted, inlineSkipped);

  return clamp(lines.join('\n'));
}

export function findStickyComment(comments, marker = MARKER) {
  let found = null;

  for (const comment of comments) {
    if (typeof comment?.body === 'string' && comment.body.includes(marker)) found = comment;
  }

  return found;
}
