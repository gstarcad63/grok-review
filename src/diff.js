import { matchesAny } from './glob.js';

/**
 * Turn GitHub's per-file patches into one prompt-ready diff, with filters,
 * per-file limits and an overall character budget.
 */
export function buildDiffContext(
  files,
  { maxChars = 60000, perFileChars = 12000, ignore = [] } = {},
) {
  const included = [];
  const skipped = [];
  let text = '';

  for (const file of files) {
    const filename = file.filename;

    if (matchesAny(filename, ignore)) {
      skipped.push({ filename, reason: 'ignored' });
      continue;
    }

    if (!file.patch) {
      skipped.push({
        filename,
        reason: file.status === 'removed' ? 'no patch available' : 'binary or too large',
      });
      continue;
    }

    const header = `--- FILE: ${filename} (${file.status ?? 'modified'}, +${file.additions ?? 0}/-${file.deletions ?? 0}) ---\n`;
    let patch = file.patch;
    let truncated = false;

    if (patch.length > perFileChars) {
      patch = patch.slice(0, perFileChars);
      truncated = true;
    }

    let chunk = `${header}${patch}${truncated ? '\n[... patch truncated ...]' : ''}\n\n`;

    if (text.length + chunk.length > maxChars) {
      const remaining = maxChars - text.length - header.length - 64;

      if (remaining < 200) {
        skipped.push({ filename, reason: 'diff budget reached' });
        continue;
      }

      patch = patch.slice(0, remaining);
      truncated = true;
      chunk = `${header}${patch}\n[... truncated to fit diff budget ...]\n\n`;

      if (text.length + chunk.length > maxChars) {
        skipped.push({ filename, reason: 'diff budget reached' });
        continue;
      }
    }

    text += chunk;
    included.push({
      filename,
      status: file.status ?? 'modified',
      additions: file.additions ?? 0,
      deletions: file.deletions ?? 0,
      truncated,
    });
  }

  return {
    text,
    included,
    skipped,
    chars: text.length,
  };
}
