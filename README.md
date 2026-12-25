# plantbug 🪲

**Your agent's tests pass. Do they test anything?**

plantbug plants a few realistic bugs in the lines your PR changed, reruns your tests, and tells you which bugs slipped through. It's built for code written by AI agents (Claude Code, Codex, Cursor), where the same model writes the code *and* the tests and a green suite no longer proves much.

![plantbug on a demo PR: the tests pass, then plantbug shows three planted bugs they miss](https://raw.githubusercontent.com/nurlanmnn/plantbug/main/docs/demo.gif)

<sub>A real run with Claude Haiku 5.5 on [`examples/demo-ts`](examples/demo-ts), with the bug stories shortened to fit.</sub>

Works today for TypeScript/JavaScript (Vitest, Jest) and Python (pytest) as a CLI, a GitHub Action and an agent skill. In a [pilot](#pilot) on 18 public PRs that look agent-written, the PRs' own tests missed 56 of 120 planted bugs. A check cost about half a cent and took about 30 seconds.

## What you get

One comment on your PR:

````markdown
### 🪲 plantbug: your tests caught 5 of 8 planted bugs

**Missed 1: auth check skipped** (src/api/invoices.ts:42)
```diff
- if (!user.canView(invoice)) throw new ForbiddenError();
+ // check removed
```
In production, any logged-in user could read any invoice. No test failed.

**Missed 2: off-by-one in pagination** (src/api/list.ts:17)
```diff
- const end = start + pageSize;
+ const end = start + pageSize + 1;
```
In production, every page would repeat the first item of the next page.

**Missed 3: error swallowed** (src/jobs/sync.py:88)
...

<sub>8 bugs planted · 2m 41s · $0.0030 · claude-haiku-5-5</sub>
````

It leads with the bugs, not a score, and shows at most 3, ranked by risk. It never blocks your merge unless you turn that on.

## Why

- **Agents grade their own homework.** Tests written by the same model share its blind spots. They often assert what the code *does*, not what it *should* do.
- **Coverage is the wrong signal.** Coverage says a line ran. It doesn't say a test would fail if that line were wrong.
- **Reviewers can't read 40 new tests by eye.** They need one trustworthy answer: would these tests catch a bug?

Mutation testing answers exactly that, but classic tools are slow, noisy, and need a different engine per language. plantbug uses an LLM to write a handful of *realistic* bugs for just the changed lines, in any language, including "requirement bugs" that break what the PR description promised.

## How it works

1. **Read the diff.** Find the changed functions, the tests that touch them, and the PR description (the task the agent was given).
2. **Plant bugs.** One model call plans 5 to 10 bugs: a skipped auth check, an off-by-one, a swallowed error, a wrong default.
3. **Filter the noise.** Drop bugs that don't compile and bugs that change nothing. A build failure never counts as a catch.
4. **Run only the relevant tests** on each bug, in a throwaway git worktree, in parallel, with a time limit.
5. **Report.** One PR comment with the missed bugs, each as a small diff and a one-line "in production this would…" story.
6. **Fix (optional).** Hand the missed bugs to your coding agent with the prompt plantbug writes, and it adds the missing tests. A new test only counts if it passes on the original code, fails on the bug, and leaves the source untouched, so the agent can't game it.

Mutants are cached by a hash of the diff, so re-running CI gives the same verdict.

## Quick start

See it work first, with no API key and nothing to set up:

```bash
npx plantbug demo
```

### CLI

In your repo, on your feature branch, with dependencies installed:

```bash
export ANTHROPIC_API_KEY=...       # or OPENAI_API_KEY, or run Ollama locally
npx plantbug check
```

It compares your branch with `main` (or `master`) and finds your test runner by itself. Needs Node 20 or newer and git. Useful options:

| Option | What it does |
|---|---|
| `--diff <ref>` | Branch to compare against, if it isn't `main` or `master`. Uncommitted and untracked files count too. |
| `--description-file <f>` | The PR description, so plantbug can plant bugs that break what it promises. Defaults to your commit messages. |
| `--count <n>` | How many bugs to plant (default 8) |
| `--provider`, `--model` | `anthropic` (default, `claude-haiku-5-5`), `openai` (`gpt-6-luna`), or `ollama` with `--model` |
| `--test-command "<cmd>"` | Your own test command. `{files}` becomes the relevant test files. |
| `--fail-below <percent>` | Exit 1 when the tests catch less than this share |
| `--all`, `--json`, `--verbose` | Every missed bug, machine-readable output, or progress details |
| `--fix-prompt` | Print the missed bugs as instructions for your coding agent |

There are TypeScript and Python demos in [`examples/`](examples/).

### GitHub Action

```yaml
# .github/workflows/plantbug.yml
name: plantbug
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  plantbug:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - run: npm ci   # or however your CI installs dependencies, e.g. pip install -r requirements.txt
      - uses: nurlanmnn/plantbug@v1
        with:
          api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          # provider: openai                    # then pass secrets.OPENAI_API_KEY as api-key
          # test-command: npm test -- {files}   # optional, auto-detected for vitest, jest and pytest
          # fail-below: 70                      # optional, comment-only by default
```

It posts one comment per PR and updates it on every push. The result also goes to the job summary, and the `score` output holds the percent caught. Other inputs: `provider` (`anthropic`, `openai`, `ollama`), `model`, `base-url`, `count`, `timeout`, `base`, `description-file`, `working-directory`.

### Agent skill

[`skills/plantbug/SKILL.md`](skills/plantbug/SKILL.md) teaches Claude Code, Codex or Cursor to run plantbug before opening a PR, add tests for the bugs it missed (without touching the source), and re-run to confirm. Install it with:

```bash
npx skills add nurlanmnn/plantbug
```

Or copy the `skills/plantbug` folder into your agent's skills directory, for example `.claude/skills/` in your repo.

### Hand the gaps to your agent

```bash
npx plantbug check --fix-prompt
```

This prints the missed bugs as instructions for a coding agent, with the rules that keep it honest. The PR comment includes the same prompt in a fold. plantbug caches the planted bugs per source diff, so after the agent adds tests, a re-run plants the same bugs and shows whether the new tests catch them. If the agent edits the source instead, the diff changes and fresh bugs are planted.

## Works well with `tdd`

plantbug pairs naturally with the `tdd` skill in [Matt Pocock's skills](https://github.com/mattpocock/skills). `tdd` gets your agent to write tests first; plantbug checks afterwards that those tests would actually catch a bug. Write the test, write the code, then let plantbug try to break it.

## v1 scope

| | v1 | Later |
|---|---|---|
| Languages | TypeScript, Python | Go, Rust, Java, Ruby |
| Test runners | Jest, Vitest (npm/pnpm), pytest, any `test-command` | more auto-detection |
| Where it runs | CLI, GitHub Action, agent skill | GitLab, pre-push hook |
| Bugs | LLM-written, scoped to changed lines | Stryker, PIT, mutmut, cargo-mutants as an extra layer |
| Models | Your own key: Anthropic, OpenAI, or local via Ollama | |

The bar for v1 was **under 5 minutes and under $0.05 per PR**, with at least 8 of 10 flagged bugs being ones that deserve a test. The pilot below met it, except that one PR with a slow test suite took about 6 minutes.

## Pilot

We tried plantbug with Claude Haiku 5.5 on 22 public, merged PRs in TypeScript and Python. 18 ran. The other 4 had install problems, failing tests or a very slow suite.

- **Tests:** the PRs' own tests caught 64 of 120 planted bugs and missed 56.
- **Speed and cost:** the median check took 27 seconds and cost $0.005. 17 of 18 finished in under 5 minutes.
- **Usefulness:** plantbug would have flagged 41 of the missed bugs in PR comments, and 39 were judged worth a test.

What this doesn't show:

- **The grading isn't independent.** Claude judged which flagged bugs were worth a test, and no independent person has checked it. The missed bugs that weren't flagged weren't graded.
- **The PRs only look agent-written.** We picked them on that basis and didn't confirm it with their authors.
- **There's no human baseline.** We didn't run human-written PRs, so this doesn't say agents write worse tests than people.

## Principles

- **Quiet by default.** At most 3 missed bugs per comment. Noise kills tools like this.
- **Comment, don't block.** Failing the check below a threshold is opt-in.
- **Your key, your CI.** No hosted service. Your code never leaves your machine or CI runner, except to the model provider you choose.
- **No telemetry.** MIT licensed.

## Known limits

- **PRs from forks** don't get the repo's secrets on GitHub, so there's no API key to use. Maintainers can run plantbug on a schedule or by hand for those.
- plantbug runs your test suite with modified code. Run it only where you'd run your own tests.

## How it compares

| | Any language | Only changed lines | Realistic LLM bugs | PR comment | Agent fix loop | License |
|---|---|---|---|---|---|---|
| **plantbug** | ✅ (TS + Python in v1) | ✅ | ✅ | ✅ | ✅ | MIT |
| [StrykerJS](https://github.com/stryker-mutator/stryker-js), [PIT](https://github.com/hcoles/pitest), [mutmut](https://github.com/boxed/mutmut) | one each | incremental modes | ❌ | ❌ | ❌ | Apache / MIT |
| [mutahunter](https://github.com/codeintegrity-ai/mutahunter) | ✅ | ❌ | ✅ | ❌ | ❌ | AGPL |

## Contributing

It's early, so the most useful thing right now is ideas and real examples: an agent-written PR where the tests passed but missed a bug. Open an issue with a link.

## License

[MIT](LICENSE)
