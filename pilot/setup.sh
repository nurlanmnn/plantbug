#!/usr/bin/env bash
# Best-effort dependency install for a pilot repo, without project-specific knowledge.
set -uo pipefail
runner="$1"
if [ "$runner" = "pytest" ]; then
  python -m pip install --quiet --upgrade pip
  pip install --quiet -e ".[dev,test,tests]" 2>/dev/null || pip install --quiet -e . 2>/dev/null || true
  for f in requirements.txt requirements-dev.txt requirements_dev.txt requirements-test.txt dev-requirements.txt; do
    [ -f "$f" ] && pip install --quiet -r "$f" || true
  done
  pip install --quiet pytest
else
  if [ -f pnpm-lock.yaml ]; then corepack enable && pnpm install --frozen-lockfile || pnpm install
  elif [ -f yarn.lock ]; then corepack enable && yarn install --frozen-lockfile || yarn install
  elif [ -f bun.lockb ] || [ -f bun.lock ]; then npm install -g bun && bun install
  else npm ci --no-audit --no-fund || npm install --no-audit --no-fund
  fi
fi
exit 0
