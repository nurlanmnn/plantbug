// Finds recent merged PRs written by coding agents in small TypeScript and
// Python repos, where the PR changed both source and tests. Prints candidates
// as JSON lines. Runs in GitHub Actions with the workflow's GITHUB_TOKEN.
const token = process.env.GITHUB_TOKEN;
const api = async (path) => {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
  });
  if (!res.ok) return undefined;
  return res.json();
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TEST = /(\.(test|spec)\.[cm]?[jt]sx?$|__tests__\/|(^|\/)test_[^/]*\.py$|_test\.py$)/;
const SRC = /\.([cm]?[jt]sx?|py)$/;
const queries = [
  "is:pr is:merged author:app/copilot-swe-agent language:TypeScript created:>2026-11-01",
  "is:pr is:merged author:app/copilot-swe-agent language:Python created:>2026-11-01",
  "is:pr is:merged author:app/openai-codex language:TypeScript created:>2026-11-01",
  "is:pr is:merged author:app/openai-codex language:Python created:>2026-11-01",
  'is:pr is:merged "Generated with Claude Code" language:TypeScript created:>2026-12-01',
  'is:pr is:merged "Generated with Claude Code" language:Python created:>2026-12-01',
];

const seen = new Set();
for (const q of queries) {
  for (const page of [1, 2]) {
    const res = await api(`/search/issues?q=${encodeURIComponent(q)}&per_page=50&page=${page}`);
    await sleep(2500);
    for (const it of res?.items ?? []) {
      const repo = it.repository_url.split("/repos/")[1];
      if (seen.has(repo)) continue;
      const meta = await api(`/repos/${repo}`);
      if (!meta || meta.fork || meta.archived || meta.size > 50_000) continue;
      const files = await api(`/repos/${repo}/pulls/${it.number}/files?per_page=100`);
      if (!files) continue;
      const tests = files.filter((f) => TEST.test(f.filename)).map((f) => f.filename);
      const srcs = files
        .filter((f) => SRC.test(f.filename) && !TEST.test(f.filename) && f.status !== "removed")
        .map((f) => f.filename);
      const changes = files.reduce((n, f) => n + f.changes, 0);
      if (!tests.length || !srcs.length || changes > 900 || srcs.length > 6) continue;
      // Root-level test setup we can drive without project-specific knowledge.
      const pkg = await api(`/repos/${repo}/contents/package.json`);
      const pyproject = await api(`/repos/${repo}/contents/pyproject.toml`);
      const reqs = await api(`/repos/${repo}/contents/requirements.txt`);
      let runner;
      if (pkg) {
        const body = Buffer.from(pkg.content, "base64").toString();
        runner = /"vitest"/.test(body) ? "vitest" : /"jest"/.test(body) ? "jest" : undefined;
      } else if (pyproject || reqs) {
        runner = "pytest";
      }
      if (!runner) continue;
      seen.add(repo);
      const pr = await api(`/repos/${repo}/pulls/${it.number}`);
      console.log(
        "CANDIDATE " +
          JSON.stringify({
            repo,
            pr: it.number,
            title: it.title.slice(0, 80),
            author: it.user.login,
            runner,
            stars: meta.stargazers_count,
            changes,
            src: srcs,
            tests,
            base: pr?.base?.sha,
            head: pr?.head?.sha,
          }),
      );
    }
  }
}
