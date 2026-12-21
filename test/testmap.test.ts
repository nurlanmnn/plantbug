import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isTestFile, isTestSupport, mapTests, pythonModules } from "../src/testmap.js";

function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "plantbug-map-"));
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), body);
  }
  return dir;
}

describe("isTestFile", () => {
  it("recognises common test file names", () => {
    for (const f of ["a.test.ts", "src/a.spec.tsx", "src/__tests__/a.js", "tests/test_a.py", "a_test.py"]) {
      expect(isTestFile(f), f).toBe(true);
    }
    for (const f of ["src/a.ts", "conftest.py", "src/testing.py", "src/contest.ts"]) {
      expect(isTestFile(f), f).toBe(false);
    }
  });
});

describe("isTestSupport", () => {
  it("treats test helpers, fixtures and self-checks as tests", () => {
    for (const f of ["selftest.py", "tests/fixtures/sw-v3.js", "tests/support/pagination.py", "src/a.stories.tsx", "browser/papers.pw.ts"]) {
      expect(isTestSupport(f), f).toBe(true);
    }
    for (const f of ["src/a.ts", "app/api/route.ts", "oss/cli.py", "src/testing_utils_like_name.py"]) {
      expect(isTestSupport(f), f).toBe(false);
    }
  });
});

describe("pythonModules", () => {
  it("drops a src/ prefix", () => {
    expect(pythonModules("src/shop/refunds.py")).toEqual(["src.shop.refunds", "shop.refunds"]);
  });
});

describe("mapTests", () => {
  it("finds JS tests by import and by name", async () => {
    const files = {
      "src/discount.ts": "",
      "src/other.ts": "",
      "test/checkout.test.ts": "import { applyDiscount } from '../src/discount.js';",
      "test/discount.spec.ts": "",
      "test/other.test.ts": "import { x } from '../src/other';",
    };
    const root = repo(files);
    const map = await mapTests(root, Object.keys(files), ["src/discount.ts"], []);
    expect(map.get("src/discount.ts")).toEqual(["test/checkout.test.ts", "test/discount.spec.ts"]);
  });

  it("finds Python tests by import", async () => {
    const files = {
      "shop/refunds.py": "",
      "tests/test_flow.py": "import pytest\nfrom shop.accounts import User\nfrom shop.refunds import (\n    refund,\n)\n",
      "tests/test_pkg.py": "from shop import refunds\n",
      "tests/test_other.py": "import shop.accounts\n",
    };
    const root = repo(files);
    const map = await mapTests(root, Object.keys(files), ["shop/refunds.py"], []);
    expect(map.get("shop/refunds.py")).toEqual(["tests/test_flow.py", "tests/test_pkg.py"]);
  });
});
