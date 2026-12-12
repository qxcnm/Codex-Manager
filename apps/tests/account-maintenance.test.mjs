import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import ts from "../node_modules/typescript/lib/typescript.js";

const appsRoot = path.resolve(import.meta.dirname, "..");
const sourcePath = path.join(
  appsRoot,
  "src",
  "lib",
  "api",
  "account-maintenance.ts"
);

async function loadAccountMaintenanceModule() {
  const source = await fs.readFile(sourcePath, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: sourcePath,
  });

  const tempDir = await fs.mkdtemp(
    path.join(os.tmpdir(), "codexmanager-account-maintenance-")
  );
  const tempFile = path.join(tempDir, "account-maintenance.mjs");
  await fs.writeFile(tempFile, compiled.outputText, "utf8");
  return import(pathToFileURL(tempFile).href);
}

const accountMaintenance = await loadAccountMaintenanceModule();

test("readAccountImportResult 统一清洗导入结果与错误列表", () => {
  const result = accountMaintenance.readAccountImportResult({
    canceled: false,
    total: "3",
    created: 2,
    updated: 1,
    failed: 0,
    fileCount: "3",
    directoryPath: " C:/imports ",
    contents: [" a ", "b", 1],
    imported_account_ids: [" acc-1 ", "", 1],
    usage_refresh_account_ids: [" acc-2 ", "", 1],
    errors: [{ index: "2", message: " invalid " }, null],
  });

  assert.equal(result.total, 3);
  assert.equal(result.created, 2);
  assert.equal(result.updated, 1);
  assert.equal(result.fileCount, 3);
  assert.equal(result.directoryPath, "C:/imports");
  assert.deepEqual(result.contents, ["a", "b"]);
  assert.deepEqual(result.importedAccountIds, ["acc-1"]);
  assert.deepEqual(result.usageRefreshAccountIds, ["acc-2"]);
  assert.deepEqual(result.errors, [{ index: 2, message: "invalid" }]);
});

test("readAccountImportResult 保留旧服务缺少刷新账号字段的语义", () => {
  const legacyResult = accountMaintenance.readAccountImportResult({
    imported_account_ids: ["acc-1"],
  });
  const currentResult = accountMaintenance.readAccountImportResult({
    imported_account_ids: ["acc-1"],
    usage_refresh_account_ids: [],
  });

  assert.equal(legacyResult.usageRefreshAccountIds, undefined);
  assert.deepEqual(currentResult.usageRefreshAccountIds, []);
});

test("readAccountExportResult 与 readDeleteUnavailableFreeResult 对齐数字字段", () => {
  const exportResult = accountMaintenance.readAccountExportResult({
    canceled: true,
    exported: "4",
    outputDir: " C:/exports ",
  });
  assert.equal(exportResult.canceled, true);
  assert.equal(exportResult.exported, 4);
  assert.equal(exportResult.outputDir, "C:/exports");

  const deleteResult = accountMaintenance.readDeleteUnavailableFreeResult({
    deleted: "6",
  });
  assert.equal(deleteResult.deleted, 6);

  const cleanupResult = accountMaintenance.readDeleteAccountsByStatusesResult({
    scanned: "9",
    deleted: 4,
    skippedStatus: "5",
    targetStatuses: [" banned ", "limited", 1],
    deletedAccountIds: [" acc-1 ", "acc-2"],
  });
  assert.equal(cleanupResult.scanned, 9);
  assert.equal(cleanupResult.deleted, 4);
  assert.equal(cleanupResult.skippedStatus, 5);
  assert.deepEqual(cleanupResult.targetStatuses, ["banned", "limited"]);
  assert.deepEqual(cleanupResult.deletedAccountIds, ["acc-1", "acc-2"]);
});

test("readApiKeySecret 统一读取 secret 字段", () => {
  const secret = accountMaintenance.readApiKeySecret({
    key: " secret-value ",
  });
  assert.equal(secret, "secret-value");
});

test("导入按 JSON 实际字节精确分批，首条或后续单条超限都不能发送", () => {
  const { splitImportContents } = accountMaintenance;
  const items = ['中文😀', '"\\\n', 'last'];
  const limit = Buffer.byteLength(JSON.stringify({ contents: items.slice(0, 2) }));
  assert.deepEqual(splitImportContents(items, limit), [items.slice(0, 2), ['last']]);
  assert.equal(splitImportContents(items, limit - 1)[0].length, 1);
  assert.deepEqual(splitImportContents([]), []);
  assert.throws(() => splitImportContents(['x'.repeat(limit)], limit), /过大/);
  assert.throws(() => splitImportContents(['ok', '中'.repeat(limit)], limit), /过大/);
});

test("合并按条目而不是文件偏移错误编号，并区分缺失、未入队和已入队", () => {
  const { readAccountImportResult: read, mergeAccountImportResults: merge } = accountMaintenance;
  assert.equal(merge([read({})]).queuedUsageRefreshAccountIds, undefined);
  assert.deepEqual(merge([read({ queued_usage_refresh_account_ids: [] })]).queuedUsageRefreshAccountIds, []);
  const result = merge([
    read({ total: 3, created: 3, imported_account_ids: ['b','a','c'],
      usage_refresh_account_ids: ['b','a'], queued_usage_refresh_account_ids: ['b'] }),
    read({ total: 2, updated: 1, failed: 1, importedAccountIds: ['a'],
      usageRefreshAccountIds: ['a'], queuedUsageRefreshAccountIds: ['b','a'],
      errors: [{index: 2, message: 'invalid'}] }),
  ]);
  assert.deepEqual(result.importedAccountIds, ['b', 'a', 'c']);
  assert.deepEqual(result.usageRefreshAccountIds, ['b', 'a']);
  assert.deepEqual(result.queuedUsageRefreshAccountIds, ['b', 'a']);
  assert.deepEqual(result.errors, [{index: 5, message: 'invalid'}]);
});

test("导入结果区分未上报、未排队、已排队和部分失败", () => {
  const t = (message, values) => message.replace(/\{(\w+)\}/g, (_, name) => values[name]);
  const notice = (input) => accountMaintenance.accountImportNotice(input, t);
  const result = { total: 2, created: 1, failed: 1, usageRefreshAccountIds: ["id"] };
  assert.equal(notice(result).level, "warning");
  assert.equal(notice({ total: 2, failed: 2 }).level, "error");
  assert.doesNotMatch(notice(result).message, /刷新/);
  assert.match(notice({ ...result, queuedUsageRefreshAccountIds: [] }).message, /手动刷新/);
  assert.match(notice({ ...result, queuedUsageRefreshAccountIds: ["id"] }).message, /队列：1/);
});

test("部分排队给出分母，失败项只提示位置和受控原因", () => {
  const t = (message, values) => message.replace(/\{(\w+)\}/g, (_, name) => values[name]);
  const result = accountMaintenance.accountImportNotice({
    total: 3, created: 2, failed: 1,
    usageRefreshAccountIds: ["a", "b"], queuedUsageRefreshAccountIds: ["b"],
    errors: [{ index: 2, message: "invalid JSON array: private-data" }],
  }, t);
  assert.equal(result.level, "warning");
  assert.match(result.message, /第 2 条：JSON 格式错误/);
  assert.match(result.message, /队列：1\/2/);
  assert.doesNotMatch(result.message, /private-data/);
});
