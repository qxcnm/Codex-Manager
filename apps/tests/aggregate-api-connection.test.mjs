import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "../node_modules/typescript/lib/typescript.js";

async function loadModule(path) {
  const source = await readFile(new URL(`../src/lib/${path}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
}

const {
  connectionFeedback, connectionHint, connectionMetrics, connectionRejection, connectionResult,
} = await loadModule("aggregate-api-connection");
const { getAppErrorMessage, unwrapRpcPayload } = await loadModule("api/transport-errors");
const t = (key) => key;
const api = { id: "a", modelSlugs: ["catalog-slug"], lastTestAt: 20, lastTestStatus: "success" };
const privateDetail = "https://fixture.invalid/path?token=synthetic-private Authorization: Bearer fixture";
const probeError = `provider=compatible; model=private-model; codex probe http_status=401; ${privateDetail}`;

function rejectedFeedback(payload) {
  try {
    unwrapRpcPayload(payload);
  } catch (error) {
    return connectionRejection(getAppErrorMessage(error));
  }
  assert.fail("Expected the real RPC transport to reject the payload");
}

test("missing routes and in-flight probes do not report an old success", () => {
  const missing = connectionFeedback({ ...api, modelSlugs: [] });
  assert.deepEqual(missing, { status: "missing" });
  assert.match(connectionHint(missing, t), /关联模型/);
  assert.deepEqual(connectionFeedback({ ...api, lastTestStatus: null }), { status: "untested" });
  assert.deepEqual(connectionFeedback(api, { previousTestAt: 19, feedback: { status: "testing" } }),
    { status: "testing" });
});

test("removing a tested upstream model does not mark the remaining model connected", () => {
  const attempt = { previousTestAt: 19, upstreamModel: "removed", feedback: { status: "success", testedAt: 20 } };
  assert.deepEqual(connectionFeedback({ ...api, probeModels: ["other"] }, attempt), { status: "untested" });
  assert.deepEqual(connectionFeedback({ ...api, probeModels: ["other", "removed"] }, attempt), attempt.feedback);
});

test("connection history without a model never confirms one of several probe models", () => {
  const multi = { ...api, probeModels: ["default", "alternate"] };
  assert.deepEqual(connectionFeedback(multi), { status: "untested" });
  assert.deepEqual(connectionFeedback({ ...multi, lastTestStatus: "failed", lastTestError: probeError }),
    { status: "untested" });
  const pick = { previousTestAt: 18, upstreamModel: "alternate", feedback: { status: "untested" } };
  assert.deepEqual(connectionFeedback(multi, pick), pick.feedback);
  const failed = { ...pick, feedback: { status: "failed" } };
  const history = { ...multi, lastTestStatus: "failed", lastTestError: probeError };
  assert.deepEqual(connectionFeedback(history, failed), failed.feedback);
  assert.equal(connectionFeedback({
    ...history, lastTestError: probeError.replace("private-model", "alternate"),
  }, failed).httpStatus, 401);
  assert.equal(connectionFeedback({ ...api, probeModels: ["single"] }).status, "success");
});

test("live success retains HTTP and zero latency over stale or same-second list refreshes", () => {
  const feedback = connectionResult(api.id, {
    id: "a", ok: true, statusCode: 200, latencyMs: 0, testedAt: 21, message: privateDetail,
  });
  const attempt = { previousTestAt: 20, feedback };
  assert.deepEqual(feedback, { status: "success", httpStatus: 200, latencyMs: 0, testedAt: 21 });
  assert.equal(connectionMetrics(feedback), "HTTP 200 · 0 ms");
  const history = { ...api, lastTestStatus: "failed", lastTestError: probeError };
  assert.deepEqual(connectionFeedback(history, attempt), feedback);
  assert.deepEqual(connectionFeedback({ ...history, lastTestAt: 21 }, attempt), feedback);
  assert.deepEqual(connectionFeedback({ ...history, lastTestAt: 22 }, attempt),
    { status: "failed", testedAt: 22, httpStatus: 401 });
  assert.deepEqual(connectionResult("b", { id: "a", ok: true }), { status: "unknown" });
});

test("ok:false rejected by transport only borrows details from a newer failed history", () => {
  const result = { id: "a", ok: false, testedAt: 21, latencyMs: 53, statusCode: null, message: probeError };
  const feedback = rejectedFeedback({ result });
  assert.deepEqual(feedback, { status: "failed" });
  const attempt = { previousTestAt: 20, feedback };
  const history = { ...api, lastTestStatus: "failed", lastTestError: probeError };
  assert.deepEqual(connectionFeedback(api, attempt), feedback);
  assert.deepEqual(connectionFeedback(history, attempt), feedback);
  assert.deepEqual(connectionFeedback({ ...api, lastTestAt: 21 }, attempt), feedback);
  const refreshed = connectionFeedback({ ...history, lastTestAt: 21 }, attempt);
  assert.deepEqual(refreshed, { status: "failed", testedAt: 21, httpStatus: 401 });
  assert.match(connectionHint(refreshed, t), /密钥和模型访问权限/);
  // Also tolerate clients that return a structured failure directly.
  assert.deepEqual(connectionResult("a", result), { ...refreshed, latencyMs: 53 });
});

test("business errors, missing routes and uncertain delivery remain distinct and safe", () => {
  for (const [payload, status] of [
    [{ result: { error: `aggregate api has no enabled model catalog V2 route ${privateDetail}` } }, "missing"],
    [{ error: { message: privateDetail } }, "request-error"],
    [{ result: { error: `rpc_result_unknown: aggregateApi/testConnection ${privateDetail}` } }, "unknown"],
  ]) {
    const feedback = rejectedFeedback(payload);
    assert.deepEqual(feedback, { status });
    assert.deepEqual(connectionFeedback(api, { previousTestAt: 20, feedback }), feedback);
    const refreshed = connectionFeedback({ ...api, lastTestAt: 21 }, { previousTestAt: 20, feedback });
    assert.equal(refreshed.status, status === "unknown" ? "success" : status);
    assert.equal(connectionMetrics(feedback), "");
    assert.doesNotMatch(connectionHint(feedback, t), /fixture|private|Bearer/);
  }
});

test("only a service-generated HTTP status is extracted, not arbitrary body or URL numbers", () => {
  for (const [lastTestError, code] of [
    ["http_status=503", 503],
    [`provider=claude; model=hidden; claude probe http_status=429; ${privateDetail}; http_status=401`, 429],
    [`provider=gemini; model=hidden; gemini probe http_status=403`, 403],
    [`${privateDetail}&http_status=401`, undefined],
    ["http_status=5999", undefined],
    ["http_status=999", undefined],
    [null, undefined],
  ]) {
    const feedback = connectionFeedback({ ...api, lastTestStatus: "failed", lastTestError });
    assert.deepEqual(feedback, { status: "failed", testedAt: 20, httpStatus: code });
    assert.equal(connectionMetrics(feedback), code ? `HTTP ${code}` : "");
  }
});

test("all feedback hints and new actions have English, Korean and Russian translations", async () => {
  const hints = ["missing", "request-error", "unknown"].map((status) => connectionHint({ status }, t));
  for (const httpStatus of [401, 429, 500, undefined]) {
    hints.push(connectionHint({ status: "failed", httpStatus }, t));
  }
  for (const locale of ["en", "ko", "ru"]) {
    const messages = await loadModule(`i18n/messages/sections/${locale}-aggregate-api`);
    const catalog = messages[`${locale.toUpperCase()}_AGGREGATE_API_MESSAGES`];
    for (const key of [...hints, "去关联模型", "测试结果未知", "所选模型路由已失效，请重新选择后测试。", "可选择已启用路由的上游模型，默认按优先级选择。点击「测试路由」会发送真实请求。"]) {
      assert.ok(catalog[key]?.trim() && catalog[key] !== key, `${locale}: ${key}`);
    }
  }
});
