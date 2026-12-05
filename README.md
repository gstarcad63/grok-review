# grok-review

A GitHub Action that reviews a pull request with Grok and posts one prioritized comment.

No dependencies. No build step. No checkout. The action reads the diff through the GitHub API, sends it to `api.x.ai`, validates the returned JSON, and keeps one comment up to date as the pull request changes.

## Quick start

1. Create an xAI API key at [console.x.ai](https://console.x.ai), or an OpenCode Go key in the [OpenCode Console](https://opencode.ai/console). Add it as a repository secret named `XAI_API_KEY` or `OPENCODE_API_KEY`.
2. Add `.github/workflows/grok-review.yml`:

```yaml
name: Grok review

on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]

permissions:
  contents: read
  pull-requests: write

concurrency:
  group: grok-review-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  review:
    if: github.event.pull_request.draft == false
    runs-on: ubuntu-latest
    steps:
      - uses: <owner>/grok-review@v0.1.0
        with:
          api-key: ${{ secrets.XAI_API_KEY }}
```

Replace `<owner>` with the account or organization that hosts this repository. The action is not listed on the Marketplace, so reference the repository directly.

### OpenCode Go

If you already subscribe to OpenCode Go, you can run the action through its OpenAI-compatible endpoint. No xAI key is needed.

1. Create a personal API key in the [OpenCode Console](https://opencode.ai/console).
2. Add it as a repository secret named `OPENCODE_API_KEY`.
3. Point the action at Go:

```yaml
- uses: <owner>/grok-review@v0.1.0
  with:
    api-key: ${{ secrets.OPENCODE_API_KEY }}
    base-url: https://opencode.ai/inference/go/openai/v1
    model: grok-4.7
```

The action sends its own `User-Agent` and a stable `x-opencode-session` header per pull request, which Go asks clients to provide. Usage counts against your Go allowance at the published Grok 4.7 rates, $2 per 1M input tokens and $6 per 1M output tokens (checked 2026-12-05). Use a personal key, keep it in a repository secret, and do not share a workflow that exposes it.

## Example output

Illustrative output. A real comment links every location to the reviewed commit.

```markdown
<!-- grok-review -->

### Grok review: 2 findings

The retry helper is shared by two callers, so one failed upload can consume the other caller's retry budget.

| # | Severity | Location | Finding |
| --- | --- | --- | --- |
| 1 | 🔴 critical | `src/pay.js:42` | Retry can double-charge |
| 2 | 🟠 high | `src/upload.js:18` | Shared counter skips uploads |

#### 1. 🔴 Retry can double-charge

**Location:** `src/pay.js:42`

A timeout after the charge succeeds retries a non-idempotent request, so the customer can be charged twice.

**Suggested fix:** Send the same idempotency key on every attempt.

#### 2. 🟠 Shared counter skips uploads

**Location:** `src/upload.js:18`

Both callers decrement one module-level counter. A failure in one path leaves the other with no retries.

**Suggested fix:** Move the counter into the upload context.

<sub>3 file(s) reviewed · 8.4k diff chars · grok-4.3 · [run](https://github.com/acme/app/actions/runs/1)</sub>
```

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `api-key` | none | Bearer token for the Grok endpoint. Required in practice. |
| `model` | `grok-4.3` | Model ID. Use `grok-4.7` with OpenCode Go. |
| `github-token` | `${{ github.token }}` | Token used to read the PR and write the comment. Needs `pull-requests: write`. |
| `max-diff-chars` | `60000` | Character budget for the diff sent to the model. |
| `max-files` | `50` | Maximum changed files fetched from the GitHub API. |
| `ignore` | lockfiles, minified files, `dist/**`, `vendor/**` | Comma-separated glob patterns. Patterns without `/` match at any depth. |
| `severity-threshold` | `low` | Lowest severity included in the comment. |
| `fail-on` | `none` | Fail the job when a finding at or above this severity exists. |
| `comment-on-clean` | `true` | Post a short comment when nothing is found. |
| `language` | `en` | Language for the review prose, for example `zh-CN`. |
| `extra-instructions` | empty | Extra review instructions appended to the prompt. |
| `base-url` | `https://api.x.ai/v1` | xAI API base URL. |
| `fail-on-error` | `false` | Fail the job when the action itself errors. |

## Outputs

| Output | Description |
| --- | --- |
| `findings` | Number of findings in the posted review. |
| `verdict` | `clean`, `findings`, or `skipped`. |
| `comment-url` | URL of the review comment, when one was posted. |

## How it works

1. Read the pull request from `GITHUB_EVENT_PATH`. Skip drafts, fork PRs, and titles containing `[skip grok]`.
2. Fetch the changed files through the GitHub REST API.
3. Drop lockfiles, generated files, binaries, and ignored paths. Cap each patch and the total diff size.
4. Ask Grok for a JSON review with severity, file, line, detail, and a suggested fix.
5. Validate the JSON, drop unknown severities and low-confidence duplicates, sort by severity.
6. Create or update one comment marked `<!-- grok-review -->`.
7. Optionally fail the job when a finding reaches `fail-on`.

## Design notes

**Zero dependencies.** The action uses Node's built-in `fetch` and test runner. There is no lockfile, no bundler, and no `dist/` to audit. The whole action is a few hundred lines.

**No checkout.** The action never runs repository code. The runner stays clean and untrusted branches never execute.

**One sticky comment.** Review noise is the main failure mode of AI review bots. This action updates a single comment instead of adding one per push.

**Fail open by default.** An xAI outage leaves the check green. Set `fail-on-error: true` if a missing review should block merges.

**Bounded input.** The diff budget is enforced before the request, not after a failed one. Truncated patches are marked, and skipped files are counted in the comment.

## Security and privacy

- Fork PRs are skipped because `pull_request` does not expose secrets there.
- The selected diff, PR title, and PR description are sent to the xAI API.
- The action does not check out or execute pull request code.
- Model output is untrusted text. It is HTML-escaped and truncated before posting.
- Do not use this on repositories whose code cannot be shared with a third-party API.

See [SECURITY.md](SECURITY.md) for the full notes, including why `pull_request_target` is a trap.

## Limitations

- Summary comment only. Inline comments are on the roadmap.
- The model sees the diff, not the whole repository. Cross-file findings are limited to what the diff shows.
- Large PRs are truncated. The comment reports how many files were skipped.
- A review is advice, not a gate. Enable `fail-on` only after testing it on your repository.

## Test locally

`scripts/live-test.mjs` builds a review from a fixture diff and prints the comment. It needs a key, but no GitHub.

```bash
API_KEY=... BASE_URL=https://opencode.ai/inference/go/openai/v1 MODEL=grok-4.7 node scripts/live-test.mjs
```

For xAI, omit `BASE_URL` and `MODEL`:

```bash
API_KEY=... node scripts/live-test.mjs
```

## Development

```bash
npm test
```

Node 20 or newer. There is nothing to install.

The test suite covers glob matching, diff budgeting, JSON extraction, API retries, rendering, and one end-to-end run of the action with fake GitHub and xAI servers.

## Roadmap

- Inline comments mapped to diff hunks.
- `.grok-review.yml` for per-repository settings.
- Incremental review of only the new commits on `synchronize`.
- A small public benchmark of review quality.

## License

MIT. See [LICENSE](LICENSE).
