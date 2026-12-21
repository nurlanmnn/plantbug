---
name: plantbug
description: Check that the tests you wrote would catch real bugs in the code you changed, and strengthen them where they wouldn't. Use before opening or updating a pull request that changes TypeScript, JavaScript or Python code, or when asked whether the tests are any good.
---

# plantbug: check that your tests catch bugs

Passing tests only prove something if they would fail when the code is wrong. plantbug plants a few realistic bugs in the lines you changed, runs the relevant tests against each one, and reports which bugs no test noticed. Your job is to close those gaps before a reviewer sees the PR.

## When to run it

- After you finish a change and its tests pass, before you open or push the pull request.
- When the user asks whether the tests are good enough, or asks you to run plantbug.

Skip it when the change has no TypeScript, JavaScript or Python source changes (docs, config, tests only).

## Steps

1. **Make sure the tests pass.** plantbug refuses to run on a failing suite.

2. **Run plantbug** from the repository root, comparing against the branch the PR will merge into:

   ```bash
   npx plantbug check --diff main --json > /tmp/plantbug.json
   ```

   - Use the real base branch if it isn't `main`.
   - If the PR or task has a description, pass it so plantbug can plant bugs that break what was promised: `--description-file <file>` or `--description "<text>"`.
   - It needs a model: `ANTHROPIC_API_KEY` set or an `ant auth login` profile, or `--provider ollama --model <name>` for a local model. If none is available, tell the user and stop. Don't guess results.
   - If test detection fails, pass the project's command: `--test-command "npm test -- {files}"`.

3. **Read the result.** In the JSON, `summary.missed` lists the bugs no test caught, riskiest first. Each has `file`, `line`, `original`, `mutated`, `title` and `story` (what would go wrong in production). `invalid` and `equivalent` bugs are noise plantbug already filtered out. Ignore them.

4. **Close each gap with a test.** For every missed bug, write or strengthen a test that passes on the current code and would fail if `original` were replaced by `mutated`. Follow these rules strictly:
   - **Never change source files** in this step. Only add or edit tests. If a missed bug reveals a real bug in the code, stop and tell the user instead.
   - **Test behavior, not implementation.** Assert what the code is supposed to do (from the task, the PR description and the function's contract). Don't copy expressions or constants from the implementation into the test.
   - **Cover the boundary or case the bug exposes.** For example, if `>= 50` became `> 50`, test exactly 50. If an error was swallowed, assert that the error is raised.
   - If a missed bug isn't worth a test (the behavior is intentionally unspecified, or it's purely cosmetic), don't write one. Note why for the user.

5. **Re-run the same command.** plantbug caches the planted bugs per source diff, so the re-run plants the same bugs and shows whether your new tests catch them. Only tests changed, so the cache still applies. Repeat step 4 at most once more for anything still missed.

6. **Report to the user** in a few lines:
   - the score before and after, e.g. "plantbug: tests caught 2 of 6 planted bugs, now 6 of 6"
   - the tests you added, one line each
   - any missed bug you chose not to test, and why

## Tips

- `npx plantbug check --diff main --fix-prompt` prints the missed bugs as plain-text instructions, which is handy when you're handing the work to another agent.
- This pairs well with test-first workflows such as the `tdd` skill in Matt Pocock's skills (github.com/mattpocock/skills). `tdd` gets the tests written first, and plantbug checks afterwards that they would catch a real bug.
- Don't chase 100%. A missed bug is worth a test when its `story` describes something a user or the business would care about.
