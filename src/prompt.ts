import type { ChangedFile, MutantSpec } from "./types.js";

/** Bump when the prompt changes, so cached plans from older prompts are not reused. */
export const PROMPT_VERSION = 2;

export const PLAN_SYSTEM = `You are plantbug, a mutation-testing assistant. You plant small, realistic bugs in code that was just changed, so a team can see whether its tests would notice.

Good bugs are the ones a tired engineer or a coding agent might really ship:
- breaking a requirement the PR description states (the most valuable kind)
- off-by-one and boundary mistakes, inverted or dropped conditions
- skipped authorization or validation checks
- swallowed or wrongly handled errors, wrong default values
- wrong field, argument order, or unit

Rules:
- Only change lines marked with ">" in the listings. Unmarked lines are context.
- "original" must be copied exactly from the file, without the line-number prefix, and must appear only once in that file. Prefer one to three full lines.
- "mutated" must still parse and run. Never introduce syntax errors, undefined names, or type errors.
- Never write a bug that changes nothing observable, such as editing a comment, renaming a local variable, or reordering independent statements. If you can't find enough real bugs, return fewer. Never include one you think is a no-op or not worth testing.
- Prefer bugs in behavior a user or caller would notice over cosmetic changes such as label text, version strings, or help messages.
- Each bug must be different from the others. Spread them across the changed code.
- Do not touch test files.`;

export interface PromptInput {
  description: string;
  diff: string;
  files: { file: ChangedFile; content: string }[];
  count: number;
}

const MAX_FULL_FILE_LINES = 600;
const CONTEXT_LINES = 40;

/** A numbered listing of a file with changed lines marked ">". Large files show only the area around changes. */
export function listing(file: ChangedFile, content: string): string {
  const lines = content.split("\n");
  const changed = (n: number) => file.ranges.some((r) => n >= r.start && n <= r.end);
  const show = (n: number) =>
    lines.length <= MAX_FULL_FILE_LINES || file.ranges.some((r) => n >= r.start - CONTEXT_LINES && n <= r.end + CONTEXT_LINES);
  const width = String(lines.length).length;
  const out: string[] = [];
  let skipped = false;
  lines.forEach((text, i) => {
    const n = i + 1;
    if (!show(n)) {
      skipped = true;
      return;
    }
    if (skipped) {
      out.push("   ...");
      skipped = false;
    }
    out.push(`${changed(n) ? ">" : " "} ${String(n).padStart(width)} | ${text}`);
  });
  return out.join("\n");
}

export function planPrompt(input: PromptInput): string {
  const sections = [
    `Plant up to ${input.count} bugs in the changed code below.`,
    `## What this change is supposed to do\n\n${input.description.trim() || "(No description given. Infer the intent from the diff, the commit messages and the names in the code.)"}`,
    `## Diff\n\n\`\`\`diff\n${input.diff.trim()}\n\`\`\``,
    ...input.files.map(
      ({ file, content }) => `## ${file.path}\n\n\`\`\`\n${listing(file, content)}\n\`\`\``,
    ),
  ];
  return sections.join("\n\n");
}

export const JUDGE_SYSTEM = `You judge whether two versions of a code snippet behave differently. Answer "equivalent" only when no input, state, or caller could ever observe a difference. If behavior can differ for any input, answer "different".`;

export function judgePrompt(m: MutantSpec, context: string): string {
  return [
    `File: ${m.file}`,
    `## Surrounding code\n\n\`\`\`\n${context}\n\`\`\``,
    `## Original\n\n\`\`\`\n${m.original}\n\`\`\``,
    `## Changed\n\n\`\`\`\n${m.mutated}\n\`\`\``,
  ].join("\n\n");
}
