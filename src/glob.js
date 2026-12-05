const SPECIAL = /[.*+?^${}()|[\]\\]/;

function escapeChar(ch) {
  return SPECIAL.test(ch) ? `\\${ch}` : ch;
}

/**
 * Convert a small gitignore-style glob to an anchored RegExp.
 * Supported: `*`, `**`, `?`, and patterns without a slash match at any depth.
 */
export function globToRegExp(pattern) {
  let p = String(pattern ?? '').trim().replace(/\\/g, '/');
  if (!p) return null;

  const rooted = p.startsWith('/');
  if (rooted) p = p.slice(1);
  if (p.endsWith('/')) p += '**';

  let out = '';
  for (let i = 0; i < p.length; i += 1) {
    const ch = p[i];

    if (ch === '*') {
      if (p[i + 1] === '*') {
        if (p[i + 2] === '/') {
          out += '(?:[^/]+/)*';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += escapeChar(ch);
    }
  }

  const prefix = rooted || p.includes('/') ? '' : '(?:[^/]+/)*';
  return new RegExp(`^${prefix}${out}$`);
}

export function matchesAny(filePath, patterns = []) {
  const path = String(filePath ?? '').replace(/\\/g, '/');

  return patterns.some((pattern) => {
    const regex = globToRegExp(pattern);
    return regex ? regex.test(path) : false;
  });
}
