import { describe, expect, it } from "vitest";
import { parseDiff } from "../src/git.js";

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 111..222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -3,0 +4,2 @@ export function a() {
+  const x = 1;
+  return x;
@@ -10 +12 @@ export function b() {
-  return 1;
+  return 2;
@@ -20,3 +22,0 @@ export function c() {
-  gone();
-  gone();
-  gone();
diff --git a/src/new.py b/src/new.py
new file mode 100644
index 000..333
--- /dev/null
+++ b/src/new.py
@@ -0,0 +1,3 @@
+def f():
+    return 1
+
diff --git a/old.ts b/old.ts
deleted file mode 100644
--- a/old.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-a
-b
`;

describe("parseDiff", () => {
  it("collects the changed line ranges of each file's new version", () => {
    expect(parseDiff(DIFF)).toEqual([
      { path: "src/a.ts", isNew: false, ranges: [{ start: 4, end: 5 }, { start: 12, end: 12 }] },
      { path: "src/new.py", isNew: true, ranges: [{ start: 1, end: 3 }] },
    ]);
  });
});
