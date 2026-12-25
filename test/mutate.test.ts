import { describe, expect, it } from "vitest";
import { applyMutation, isNoOp, locate, syntaxError, touchesRanges } from "../src/mutate.js";

const SRC = `function f(x) {
  if (x >= 50) {
    return x * 0.9;
  }
  return x;
}
`;

describe("locate", () => {
  it("finds an exact snippet and its lines", () => {
    const { found } = locate(SRC, "    return x * 0.9;");
    expect(found).toMatchObject({ startLine: 3, endLine: 3 });
  });

  it("tolerates indentation the model got wrong", () => {
    const { found, snippet } = locate(SRC, "if (x >= 50) {\n      return x * 0.9;");
    expect(found?.startLine).toBe(2);
    expect(snippet).toBe("if (x >= 50) {\n    return x * 0.9;");
  });

  it("rejects snippets that appear twice or not at all", () => {
    expect(locate(SRC, "return").reason).toMatch(/more than once/);
    expect(locate(SRC, "nope()").reason).toMatch(/not found/);
  });
});

describe("applyMutation and touchesRanges", () => {
  it("replaces only the located snippet", () => {
    const { found, snippet } = locate(SRC, "x >= 50");
    const out = applyMutation(SRC, found!, snippet!, "x > 50");
    expect(out).toContain("if (x > 50) {");
    expect(touchesRanges(found!, [{ start: 2, end: 2 }])).toBe(true);
    expect(touchesRanges(found!, [{ start: 5, end: 6 }])).toBe(false);
  });
});

describe("isNoOp", () => {
  const noOp = (before: string, after: string, file: string) => isNoOp(before, after, file, ".");

  it("treats comment and whitespace edits as no-ops", async () => {
    expect(await noOp("a = 1 // one", "a  =  1 // uno", "x.ts")).toBe(true);
    expect(await noOp("/**\n * over 50\n */\nf();", "/**\n * at least 50\n */\nf();", "x.ts")).toBe(true);
    expect(await noOp("const x = <p>\n  hi\n</p>;", "const x = <p>\n      hi\n</p>;", "x.tsx")).toBe(true);
    expect(await noOp("a = 1  # one", "a = 1", "x.py")).toBe(true);
    expect(await noOp("a >= 1", "a > 1", "x.ts")).toBe(false);
    expect(await noOp("a >= 1", "a > 1", "x.py")).toBe(false);
  });

  it("counts whitespace and comment markers inside strings as changes", async () => {
    expect(await noOp('k + ": "', 'k + ":"', "x.ts")).toBe(false);
    expect(await noOp("`${a} ${b}`", "`${a}${b}`", "x.ts")).toBe(false);
    expect(await noOp("/a b/.test(s)", "/ab/.test(s)", "x.js")).toBe(false);
    expect(await noOp("const x = <p>a b</p>;", "const x = <p>ab</p>;", "x.tsx")).toBe(false);
    expect(await noOp('f("a //b")', 'f("a //c")', "x.ts")).toBe(false);
    expect(await noOp('k + ": "', 'k + ":"', "x.py")).toBe(false);
    expect(await noOp('c = "#fff"', 'c = "#000"', "x.py")).toBe(false);
  });

  it("notices whitespace that changes what the code does", async () => {
    expect(await noOp("if a:\n    b()\n    c()\n", "if a:\n    b()\nc()\n", "x.py")).toBe(false);
    expect(await noOp("function f() { return 1; }", "function f() { return\n1; }", "x.ts")).toBe(false);
  });

  it("leaves code that doesn't parse to syntaxError", async () => {
    expect(await noOp("f(1);", "f(1;", "x.ts")).toBe(false);
    expect(await noOp("f(1)", "f(1", "x.py")).toBe(false);
  });
});

describe("syntaxError", () => {
  it("accepts valid TypeScript and Python", async () => {
    expect(await syntaxError("a.ts", "const x: number = 1;", ".")).toBeUndefined();
    expect(await syntaxError("a.tsx", "const x = <div>{1}</div>;", ".")).toBeUndefined();
    expect(await syntaxError("a.py", "def f():\n    return 1\n", ".")).toBeUndefined();
  });

  it("flags broken TypeScript and Python", async () => {
    expect(await syntaxError("a.ts", "const x = f(1;", ".")).toBeDefined();
    expect(await syntaxError("a.py", "def f(:\n", ".")).toBeDefined();
  });
});
