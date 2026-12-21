# Demos

Two tiny repos where an agent added a feature with tests that pass but miss real bugs. Each has:

- `before/`: the code on `main`
- `after/`: the code on the feature branch, with a weak test
- `PR.md`: the PR description
- `mutants.json`: a prepared set of planted bugs, so the demo runs without an API key

| Demo | Feature | Weak test misses |
|---|---|---|
| `demo-ts` | Discount codes (Vitest) | the $50 boundary, unknown codes being rejected, FREESHIP not discounting |
| `demo-py` | Partial refunds (pytest) | the admin check, the refund cap |

The end-to-end tests in `test/e2e.test.ts` build these repos in a temp folder and run plantbug on them. To try one by hand:

```bash
npm install && npm run build
tmp=$(mktemp -d) && cd "$tmp" && git init -q -b main
cp -r /path/to/plantbug/examples/demo-ts/before/. . && git add -A && git commit -qm initial
git checkout -qb feature && cp -r /path/to/plantbug/examples/demo-ts/after/. . && git add -A && git commit -qm "Add discount codes"
ln -s /path/to/plantbug/node_modules node_modules

# With the prepared bugs (no API key needed):
node /path/to/plantbug/dist/cli.js check --diff main --mutants /path/to/plantbug/examples/demo-ts/mutants.json

# With a real model planning the bugs:
node /path/to/plantbug/dist/cli.js check --diff main --description-file /path/to/plantbug/examples/demo-ts/PR.md
```
