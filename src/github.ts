import { readFile } from "node:fs/promises";
import { COMMENT_MARKER } from "./report.js";
import type { MutantResult } from "./types.js";

export interface PullRequestContext {
  owner: string;
  repo: string;
  number: number;
  body: string;
  title: string;
  baseRef: string;
  headSha: string;
  fromFork: boolean;
  serverUrl: string;
  apiUrl: string;
}

interface PullRequestEvent {
  pull_request?: {
    number: number;
    title?: string;
    body?: string | null;
    base: { ref: string; repo: { full_name: string } };
    head: { sha: string; repo: { full_name: string } | null };
  };
}

/** The pull request this GitHub Actions run is for, or undefined outside a pull_request event. */
export async function pullRequestContext(env = process.env): Promise<PullRequestContext | undefined> {
  if (!env.GITHUB_EVENT_PATH || !env.GITHUB_REPOSITORY) return undefined;
  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, "utf8")) as PullRequestEvent;
  const pr = event.pull_request;
  if (!pr) return undefined;
  const [owner, repo] = env.GITHUB_REPOSITORY.split("/");
  return {
    owner,
    repo,
    number: pr.number,
    title: pr.title ?? "",
    body: pr.body ?? "",
    baseRef: pr.base.ref,
    headSha: pr.head.sha,
    fromFork: pr.head.repo?.full_name !== pr.base.repo.full_name,
    serverUrl: env.GITHUB_SERVER_URL ?? "https://github.com",
    apiUrl: env.GITHUB_API_URL ?? "https://api.github.com",
  };
}

export function prDescription(ctx: PullRequestContext): string {
  return [ctx.title, ctx.body].filter(Boolean).join("\n\n");
}

/** Link a missed bug to its line in the PR's head commit. */
export function lineLink(ctx: PullRequestContext): (m: MutantResult) => string | undefined {
  return (m) =>
    `${ctx.serverUrl}/${ctx.owner}/${ctx.repo}/blob/${ctx.headSha}/${m.file.split("/").map(encodeURIComponent).join("/")}${m.line ? `#L${m.line}` : ""}`;
}

async function gh<T>(ctx: PullRequestContext, token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${ctx.apiUrl}${path}`, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const hint = res.status === 403 ? " Give the workflow `permissions: pull-requests: write`." : "";
    throw new Error(`GitHub ${method} ${path} failed: ${res.status} ${(await res.text()).slice(0, 300)}${hint}`);
  }
  return (await res.json()) as T;
}

/** Create the plantbug comment on the PR, or update the one from an earlier run so there is only ever one. */
export async function upsertComment(ctx: PullRequestContext, token: string, markdown: string): Promise<string> {
  const base = `/repos/${ctx.owner}/${ctx.repo}/issues`;
  for (let page = 1; page <= 10; page++) {
    const comments = await gh<{ id: number; body?: string; html_url: string }[]>(
      ctx,
      token,
      "GET",
      `${base}/${ctx.number}/comments?per_page=100&page=${page}`,
    );
    const mine = comments.find((c) => c.body?.includes(COMMENT_MARKER));
    if (mine) {
      const updated = await gh<{ html_url: string }>(ctx, token, "PATCH", `${base}/comments/${mine.id}`, { body: markdown });
      return updated.html_url;
    }
    if (comments.length < 100) break;
  }
  const created = await gh<{ html_url: string }>(ctx, token, "POST", `${base}/${ctx.number}/comments`, { body: markdown });
  return created.html_url;
}
