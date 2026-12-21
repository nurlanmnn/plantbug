import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { MutantPlanSchema, type MutantPlan } from "./types.js";

export function cacheKey(parts: (string | number)[]): string {
  const h = createHash("sha256");
  for (const p of parts) h.update(String(p)).update("\0");
  return h.digest("hex").slice(0, 32);
}

function cacheDir(root: string): string {
  return path.join(root, ".plantbug", "cache");
}

/**
 * Plans are cached by a hash of the diff, description, model and prompt, so
 * re-running on the same change gives the same bugs and the same verdict.
 */
export async function loadPlan(root: string, key: string): Promise<MutantPlan | undefined> {
  try {
    const raw = await readFile(path.join(cacheDir(root), `${key}.json`), "utf8");
    return MutantPlanSchema.parse(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export async function savePlan(root: string, key: string, plan: MutantPlan): Promise<void> {
  const dir = cacheDir(root);
  await mkdir(dir, { recursive: true });
  // Keep the cache out of the user's commits without asking them to edit .gitignore.
  await writeFile(path.join(root, ".plantbug", ".gitignore"), "*\n");
  await writeFile(path.join(dir, `${key}.json`), JSON.stringify(plan, null, 2));
}
