const USER_AGENT = 'grok-review/0.2.0';

function parseRetryAfter(value) {
  if (!value) return null;

  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);

  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function extractContent(message) {
  const content = message?.content;
  if (typeof content === 'string') return content;

  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text ?? ''))
      .join('');
  }

  return '';
}

export async function chat({
  apiKey,
  baseUrl = 'https://api.x.ai/v1',
  model,
  messages,
  maxTokens,
  temperature,
  sessionId,
  timeoutMs = 180000,
  maxRetries = 3,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  if (!apiKey) throw new Error('An xAI API key is required');
  if (!model) throw new Error('A model ID is required');

  const url = `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`;
  const payload = { model, messages };
  if (Number.isFinite(maxTokens)) payload.max_tokens = maxTokens;
  if (Number.isFinite(temperature)) payload.temperature = temperature;

  let lastError;

  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': USER_AGENT,
          ...(sessionId ? { 'x-opencode-session': sessionId } : {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const raw = await response.text();

      if (!response.ok) {
        const err = new Error(
          `xAI API ${response.status}: ${raw.slice(0, 400) || response.statusText}`,
        );
        err.status = response.status;
        err.retryable = response.status === 429 || response.status >= 500;
        err.retryAfter = parseRetryAfter(response.headers.get('retry-after'));
        throw err;
      }

      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        throw new Error('xAI API returned a non-JSON response');
      }

      const content = extractContent(data?.choices?.[0]?.message).trim();
      if (!content) throw new Error('xAI API returned an empty message');

      return {
        content,
        usage: data?.usage ?? null,
        model: data?.model ?? model,
      };
    } catch (err) {
      lastError = err;

      const retryable = err.retryable ?? (err.name === 'AbortError' || err instanceof TypeError);
      if (attempt >= maxRetries || !retryable) throw err;

      const backoff = 1000 * 2 ** (attempt - 1);
      await sleep(Math.min(err.retryAfter ?? backoff, 30000));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}
