import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

async function loadHelper(name) {
  const url = new URL(`../src/lib/utils/${name}.ts`, import.meta.url);
  const { outputText } = ts.transpileModule(await readFile(url, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
}

const { validateCustomApiKey, userCanOwnApiKey } = await loadHelper("api-key-config");
const { validateQuotaLimit, formatQuotaLimitValue, resolveQuotaLimitUnit } =
  await loadHelper("api-key-quota");

test("custom keys accept auto-generation, any prefix and Rust Unicode trimming", () => {
  assert.deepEqual(validateCustomApiKey(" \t\u0085"), { value: null, error: null });
  assert.deepEqual(validateCustomApiKey("\u0085x\u3000"), { value: "x", error: null });
  assert.equal(validateCustomApiKey("\ufeffabc").value, "\ufeffabc");
  for (const invalid of ["a b", "a\u00a0b", "a\tb", "a\nb", "a\0", "\u007fb", "a\u0080b"]) {
    assert.deepEqual(validateCustomApiKey(invalid), { value: null, error: "whitespace" });
  }
});

test("custom key limit counts UTF-8 bytes after trimming, not JS code units", () => {
  const atLimit = "🔑".repeat(128);
  assert.equal(validateCustomApiKey(` ${atLimit} `).value, atLimit);
  assert.deepEqual(validateCustomApiKey(atLimit + "x"), { value: null, error: "length" });
  assert.equal(validateCustomApiKey("x".repeat(512)).error, null);
  assert.equal(validateCustomApiKey("x".repeat(513)).error, "length");
});

test("only active non-admin users are eligible for key distribution", () => {
  assert.equal(userCanOwnApiKey({ role: "member", status: "active" }), true);
  assert.equal(userCanOwnApiKey({ role: "member", status: "disabled" }), false);
  for (const role of ["admin", "system_admin"]) {
    assert.equal(userCanOwnApiKey({ role, status: "active" }), false);
  }
});

test("quota preserves decimal K/M inputs, truncating only sub-token fractions", () => {
  for (const [value, unit, tokens] of [
    [" ", "k", null], [".5", "k", 500], ["1.", "m", 1_000_000],
    [" 1.001 ", "k", 1_001], ["0.0000019", "m", 1], ["000.9999999", "m", 999_999],
  ]) {
    assert.deepEqual(validateQuotaLimit(value, unit), { tokens, error: null });
  }
});

test("invalid quota must not become unlimited or a different positive limit", () => {
  for (const value of ["-1", "1e3", "1..2", ".", "1,000", "12.3k", "1 2", "Infinity"]) {
    assert.deepEqual(validateQuotaLimit(value, "k"), { tokens: null, error: "format" });
  }
  for (const value of ["0", "0.0009", "9007199254740.992", "9".repeat(400)]) {
    assert.deepEqual(validateQuotaLimit(value, "k"), { tokens: null, error: "range" });
  }
});

test("switching quota units round-trips token counts through the safe integer boundary", () => {
  assert.equal(resolveQuotaLimitUnit(999_999), "k");
  assert.equal(resolveQuotaLimitUnit(1_000_001), "m");
  for (const tokens of [null, 1, 1_001, 999_999, 1_000_001, Number.MAX_SAFE_INTEGER]) {
    for (const unit of ["k", "m"]) {
      const formatted = formatQuotaLimitValue(tokens, unit);
      assert.deepEqual(validateQuotaLimit(formatted, unit), { tokens, error: null });
    }
  }
});
