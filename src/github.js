const DEFAULT_API_URL = 'https://api.github.com';

export class GitHubClient {
  constructor({ token, owner, repo, apiUrl = DEFAULT_API_URL, fetchImpl = fetch }) {
    if (!token) throw new Error('A GitHub token is required');
    if (!owner || !repo) throw new Error('Repository owner and name are required');

    this.token = token;
    this.owner = owner;
    this.repo = repo;
    this.apiUrl = apiUrl.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
  }

  async request(path, { method = 'GET', body } = {}) {
    const url = path.startsWith('http') ? path : `${this.apiUrl}${path}`;
    const response = await this.fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'grok-review',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }

    if (!response.ok) {
      const message = typeof data === 'object' && data?.message
        ? data.message
        : String(text || response.statusText).slice(0, 300);
      const err = new Error(`GitHub API ${method} ${path} failed (${response.status}): ${message}`);
      err.status = response.status;
      throw err;
    }

    return data;
  }

  async paginate(path, maxItems = 100) {
    const items = [];
    const separator = path.includes('?') ? '&' : '?';

    for (let page = 1; items.length < maxItems; page += 1) {
      const batch = await this.request(`${path}${separator}per_page=100&page=${page}`);
      if (!Array.isArray(batch) || batch.length === 0) break;

      items.push(...batch);
      if (batch.length < 100) break;
    }

    return items.slice(0, maxItems);
  }

  getPull(number) {
    return this.request(`/repos/${this.owner}/${this.repo}/pulls/${number}`);
  }

  listPullFiles(number, maxFiles = 100) {
    return this.paginate(`/repos/${this.owner}/${this.repo}/pulls/${number}/files`, maxFiles);
  }

  listIssueComments(number) {
    return this.paginate(`/repos/${this.owner}/${this.repo}/issues/${number}/comments`, 300);
  }

  listReviewComments(number) {
    return this.paginate(`/repos/${this.owner}/${this.repo}/pulls/${number}/comments`, 300);
  }

  createReview(number, { commitId, body, comments }) {
    return this.request(`/repos/${this.owner}/${this.repo}/pulls/${number}/reviews`, {
      method: 'POST',
      body: { commit_id: commitId, body, event: 'COMMENT', comments },
    });
  }

  deleteReviewComment(commentId) {
    return this.request(`/repos/${this.owner}/${this.repo}/pulls/comments/${commentId}`, {
      method: 'DELETE',
    });
  }

  createComment(number, body) {
    return this.request(`/repos/${this.owner}/${this.repo}/issues/${number}/comments`, {
      method: 'POST',
      body: { body },
    });
  }

  updateComment(commentId, body) {
    return this.request(`/repos/${this.owner}/${this.repo}/issues/comments/${commentId}`, {
      method: 'PATCH',
      body: { body },
    });
  }
}
