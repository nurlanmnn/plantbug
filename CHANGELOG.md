# Changelog

## 1.0.1

- New: `npx plantbug demo` shows plantbug working on a tiny sample project, with no API key or setup.
- A missing API key now says which key to set and where to get one.
- Missing Vitest or Jest is reported before the model call, not after.
- Fix: changed files are no longer missed when the branch's diff is larger than 1 MB. Before, plantbug could report "No changed source files" and pass.
- Fix: bugs that only change the spaces inside a string (`": "` to `":"`), or Python indentation, are now tested instead of being dropped as "changes nothing".
- Diffs over 400,000 characters are sent to the model without the non-source files.

## 1.0.0

First release.

- `plantbug check`: plants LLM-written bugs in a branch's changed lines, reruns the relevant tests, and reports the bugs they miss. TypeScript/JavaScript (Vitest, Jest) and Python (pytest), or any `--test-command`.
- Models: Anthropic (default `claude-haiku-5-5`), OpenAI or any OpenAI-compatible server, and Ollama. Bring your own key.
- GitHub Action: one PR comment, updated on each push, plus a job summary and a `score` output. Comment-only unless you set `fail-below`.
- `--fix-prompt` and an agent skill (`skills/plantbug`) to hand missed bugs to a coding agent.
- Planned bugs are cached per source diff, so re-runs check the same bugs.
