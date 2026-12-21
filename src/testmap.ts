import { readFile } from "node:fs/promises";
import path from "node:path";

export type Language = "ts" | "py" | "other";

const JS_EXT = /\.(?:[cm]?[jt]sx?)$/;

export function languageOf(file: string): Language {
  if (JS_EXT.test(file)) return "ts";
  if (file.endsWith(".py")) return "py";
  return "other";
}

export function isTestFile(file: string): boolean {
  const base = path.posix.basename(file);
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(base)) return true;
  if (/(?:^|\/)__tests__\//.test(file) && JS_EXT.test(base)) return true;
  if (/^test_.*\.py$/.test(base) || /_test\.py$/.test(base)) return true;
  if (base === "conftest.py") return false;
  return false;
}

/**
 * Test helpers, fixtures and self-check scripts. Bugs planted there test the
 * tests, not the product, so they are never mutation targets.
 */
export function isTestSupport(file: string): boolean {
  if (isTestFile(file)) return true;
  const parts = file.split("/");
  const dirs = parts.slice(0, -1);
  if (dirs.some((d) => /^(?:tests?|__tests__|testing|fixtures|__fixtures__|__mocks__|e2e|cypress|playwright)$/i.test(d))) return true;
  const base = parts[parts.length - 1];
  return /^(?:conftest|selftest|self_test)\.py$/.test(base) || /\.(?:stories|pw|e2e|cy)\.[cm]?[jt]sx?$/.test(base);
}

/** The parts of a path's file name that tests usually repeat: `src/auth/session.ts` -> `session`. */
function stem(file: string): string {
  return path.posix.basename(file).replace(/\.[^.]+$/, "").replace(/\.(?:test|spec)$/, "").replace(/^test_|_test$/g, "");
}

const JS_IMPORT = /(?:import\s[^'"]*?from\s*|import\s*\(\s*|require\s*\(\s*|import\s+|export\s[^'"]*?from\s*)['"]([^'"]+)['"]/g;
const PY_IMPORT = /^[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import[ \t]+(\([^)]*\)|[^\n#]+)|import[ \t]+([^\n#]+))/gm;

/** Resolve a relative JS/TS import specifier to candidate repo paths. */
function resolveJs(fromFile: string, spec: string): string[] {
  if (!spec.startsWith(".")) return [];
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
  const noExt = joined.replace(/\.(?:[cm]?js|jsx)$/, "");
  const out = [joined];
  for (const base of [joined, noExt]) {
    for (const ext of [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"]) {
      out.push(base + ext, `${base}/index${ext}`);
    }
  }
  return out;
}

/** Python module names a file can be imported as: `src/pkg/mod.py` -> `pkg.mod`, `src.pkg.mod`. */
export function pythonModules(file: string): string[] {
  const noExt = file.replace(/\.py$/, "").replace(/\/__init__$/, "");
  const dotted = noExt.split("/").join(".");
  const names = new Set([dotted]);
  for (const prefix of ["src.", "lib.", "app."]) {
    if (dotted.startsWith(prefix)) names.add(dotted.slice(prefix.length));
  }
  return [...names];
}

function pyImportsModule(source: string, modules: string[]): boolean {
  for (const m of source.matchAll(PY_IMPORT)) {
    const imported: string[] = [];
    if (m[1]) {
      imported.push(m[1]);
      for (const name of m[2].replace(/[()]/g, "").split(",")) {
        const n = name.trim().split(/\s+as\s+/)[0];
        if (n && n !== "*") imported.push(`${m[1]}.${n}`);
      }
    } else if (m[3]) {
      for (const name of m[3].split(",")) imported.push(name.trim().split(/\s+as\s+/)[0]);
    }
    if (imported.some((i) => modules.includes(i))) return true;
  }
  return false;
}

/**
 * Map each changed source file to the test files that exercise it: tests that
 * import it, tests named after it, and tests changed in the same diff.
 */
export async function mapTests(
  root: string,
  allFiles: string[],
  changedSources: string[],
  changedTests: string[],
): Promise<Map<string, string[]>> {
  const tests = allFiles.filter(isTestFile);
  const contents = new Map<string, string>();
  await Promise.all(
    tests.map(async (t) => {
      contents.set(t, await readFile(path.join(root, t), "utf8").catch(() => ""));
    }),
  );

  const result = new Map<string, string[]>();
  for (const src of changedSources) {
    const lang = languageOf(src);
    const found = new Set<string>();
    const srcStem = stem(src);
    const modules = lang === "py" ? pythonModules(src) : [];
    for (const t of tests) {
      if (languageOf(t) !== lang) continue;
      const body = contents.get(t) ?? "";
      if (stem(t) === srcStem) {
        found.add(t);
        continue;
      }
      if (lang === "ts") {
        for (const m of body.matchAll(JS_IMPORT)) {
          if (resolveJs(t, m[1]).includes(src)) {
            found.add(t);
            break;
          }
        }
      } else if (lang === "py" && pyImportsModule(body, modules)) {
        found.add(t);
      }
    }
    // Tests changed in the same PR are very likely about this change.
    for (const t of changedTests) if (languageOf(t) === lang) found.add(t);
    result.set(src, [...found].sort());
  }
  return result;
}
