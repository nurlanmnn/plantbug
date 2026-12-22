# Changelog

## 1.0.0

First release.

- `plantbug check`: plants LLM-written bugs in a branch's changed lines, reruns the relevant tests, and reports the bugs they miss. TypeScript/JavaScript (Vitest, Jest) and Python (pytest), or any `--test-command`.
- Models: Anthropic (default `claude-haiku-5-5`), OpenAI or any OpenAI-compatible server, and Ollama. Bring your own key.
- GitHub Action: one PR comment, updated on each push, plus a job summary and a `score` output. Comment-only unless you set `fail-below`.
- `--fix-prompt` and an agent skill (`skills/plantbug`) to hand missed bugs to a coding agent.
- Planned bugs are cached per source diff, so re-runs check the same bugs.
