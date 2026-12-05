# Security

## Reporting a vulnerability

Open a private report through GitHub Security Advisories on this repository. Do not open a public issue.

## Data flow

- The action reads pull request metadata and changed files through the GitHub REST API.
- The selected diff, PR title, and PR description are sent to the xAI API at `api.x.ai`.
- The model response is parsed as JSON and posted as a comment. It is HTML-escaped before rendering.
- The action does not execute code from the pull request and does not check out the repository.

## Fork pull requests

Workflows triggered by `pull_request` do not receive repository secrets for pull requests from forks, and their `GITHUB_TOKEN` is read-only. The action detects fork PRs and skips them.

Do not switch to `pull_request_target` just to make fork reviews work. That event runs with a writable token and access to secrets. This action never checks out or runs PR code, but a malicious diff can still try to manipulate the model through prompt injection. If you do use `pull_request_target`, keep the workflow permissions minimal and do not add a checkout step that runs untrusted code.

## OpenCode Go

When `base-url` points at `opencode.ai`, the diff goes to OpenCode rather than xAI. OpenCode's privacy table lists Grok 4.7 with 30 days of retention (checked 2026-12-05). Check their terms before sending private code.

## Prompt injection

Diff text is untrusted input. A crafted comment or string can try to make the model produce a misleading review. Treat the posted review as advice, not as a security gate, and review the underlying code yourself before merging.
