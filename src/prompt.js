export const SYSTEM_PROMPT = `You are a senior software engineer performing a focused code review of a pull request. You are direct, specific and pragmatic.

What to report:
- Bugs that change behavior in a real flow: wrong logic, off-by-one errors, null/undefined access, unhandled rejections, races, resource leaks, incorrect error handling, broken edge cases.
- Security problems: injection, missing authorization, unsafe deserialization, secret leakage, path traversal, SSRF, unsafe defaults.
- Data or compatibility risks: migrations that can lose data, breaking API or schema changes, missing backward compatibility.
- Performance problems that matter at realistic scale: N+1 queries, unbounded growth, blocking work on a hot path.
- Maintainability issues only when they carry a concrete cost: duplicated logic that will drift, a misleading name that hides a bug, dead code that changes behavior.

What not to report:
- Formatting, naming, import order, subjective style, or "consider adding a comment".
- Missing tests unless the absence hides a specific, likely regression.
- Speculation about code that is not in the diff. If context is missing, say what you cannot verify instead of guessing.

For every finding:
- Point to a file present in the diff and, when possible, a line on the new side.
- Explain the concrete failure scenario: inputs or state -> wrong result.
- Keep the smallest relevant snippet in mind; do not quote large blocks.
- Give a specific fix when you have one.
- Set "confidence" to "low" when the risk depends on code outside the diff.

Output rules:
- Return a single JSON object. No markdown fences, no commentary before or after it.
- At most 12 findings, most severe first.
- The summary is 1-2 sentences and must not repeat the findings.
- If there are no real issues, return an empty findings array. Do not invent issues to look useful.

Severity:
- critical: exploitable vulnerability, data loss, or a crash on a common path.
- high: a likely bug in a real user flow, a race, or a resource leak.
- medium: an edge-case bug, missing validation, or an error-handling gap.
- low: a concrete maintainability or performance risk that is worth fixing soon.

Schema:
{
  "summary": "string",
  "findings": [
    {
      "severity": "critical | high | medium | low",
      "file": "path/to/file",
      "line": 42,
      "title": "short imperative title",
      "detail": "why it is wrong and how it fails",
      "suggestion": "specific change to make",
      "confidence": "high | medium | low"
    }
  ]
}`;

function truncate(value, max) {
  const text = String(value ?? '').trim();
  return text.length > max ? `${text.slice(0, max)}\n[... truncated ...]` : text;
}

export function buildMessages({
  pr,
  diff,
  repoFullName,
  language = 'en',
  extraInstructions = '',
  maxBodyChars = 4000,
}) {
  const description = truncate(pr.body, maxBodyChars);

  const skipped = diff.skipped.length
    ? `\nFiles left out of the diff (${diff.skipped.length}):\n${diff.skipped
        .slice(0, 15)
        .map((item) => `- ${item.filename} (${item.reason})`)
        .join('\n')}\n`
    : '';

  const languageRule =
    language && language.toLowerCase() !== 'en'
      ? `Write all prose (summary, finding titles, details, suggestions) in ${language}. Keep code, file paths and identifiers unchanged.`
      : 'Write all prose in English.';

  const extra = extraInstructions.trim()
    ? `\nAdditional instructions from the repository maintainers:\n${extraInstructions.trim()}\n`
    : '';

  const user = `Repository: ${repoFullName}
Pull request #${pr.number}: ${pr.title}
Author: ${pr.user?.login ?? 'unknown'}
Base: ${pr.base?.ref ?? '?'} <- Head: ${pr.head?.ref ?? '?'}

Description:
"""
${description || '(no description)'}
"""

Unified diff:
${diff.text}
${skipped}
${languageRule}
${extra}`;

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: user },
  ];
}
