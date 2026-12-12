function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readStringField(payload: unknown, key: string, fallback = ""): string {
  const source = asRecord(payload);
  const value = source?.[key];
  return typeof value === "string" ? value.trim() : fallback;
}

function readBooleanField(payload: unknown, key: string, fallback = false): boolean {
  const source = asRecord(payload);
  const value = source?.[key];
  return typeof value === "boolean" ? value : fallback;
}

function readNumberField(payload: unknown, key: string, fallback = 0): number {
  const source = asRecord(payload);
  const value = source?.[key];
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function readStringArrayField(payload: unknown, key: string): string[] {
  const source = asRecord(payload);
  const value = source?.[key];
  return Array.isArray(value)
    ? value
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean)
    : [];
}

export interface AccountImportError {
  index: number;
  message: string;
}

export interface AccountImportResult {
  canceled?: boolean;
  total?: number;
  created?: number;
  updated?: number;
  failed?: number;
  errors?: AccountImportError[];
  fileCount?: number;
  directoryPath?: string;
  contents?: string[];
  importedAccountIds?: string[];
  usageRefreshAccountIds?: string[];
  queuedUsageRefreshAccountIds?: string[];
}

export interface AccountExportResult {
  canceled?: boolean;
  exported?: number;
  outputDir?: string;
}

export interface DeleteUnavailableFreeResult {
  deleted?: number;
}

export interface DeleteAccountsByStatusesResult {
  scanned?: number;
  deleted?: number;
  skippedStatus?: number;
  targetStatuses?: string[];
  deletedAccountIds?: string[];
}

export interface AccountWarmupItemResult {
  accountId: string;
  accountName: string;
  ok: boolean;
  message: string;
}

export interface AccountWarmupResult {
  requested?: number;
  succeeded?: number;
  failed?: number;
  results?: AccountWarmupItemResult[];
}

export interface AccountTestStartResult {
  testId?: string;
  started?: boolean;
  model?: string;
}

export function readAccountImportResult(payload: unknown): AccountImportResult {
  const source = asRecord(payload);
  const optionalIds = (key: string, alias: string) => {
    if (!source || (!Array.isArray(source[key]) && !Array.isArray(source[alias]))) {
      return undefined;
    }
    return [...new Set([...readStringArrayField(source, key), ...readStringArrayField(source, alias)])];
  };
  const errors = Array.isArray(source?.errors)
    ? source.errors
        .map((item) => {
          const entry = asRecord(item);
          if (!entry) {
            return null;
          }
          return {
            index: readNumberField(entry, "index"),
            message: readStringField(entry, "message"),
          };
        })
        .filter((item): item is AccountImportError => Boolean(item))
    : [];

  return {
    canceled: readBooleanField(payload, "canceled"),
    total: readNumberField(payload, "total"),
    created: readNumberField(payload, "created"),
    updated: readNumberField(payload, "updated"),
    failed: readNumberField(payload, "failed"),
    errors,
    fileCount: readNumberField(payload, "fileCount"),
    directoryPath: readStringField(payload, "directoryPath"),
    contents: readStringArrayField(payload, "contents"),
    importedAccountIds: readStringArrayField(payload, "importedAccountIds").concat(
      readStringArrayField(payload, "imported_account_ids")
    ),
    usageRefreshAccountIds: optionalIds("usageRefreshAccountIds", "usage_refresh_account_ids"),
    queuedUsageRefreshAccountIds: optionalIds(
      "queuedUsageRefreshAccountIds", "queued_usage_refresh_account_ids",
    ),
  };
}

export function readAccountExportResult(payload: unknown): AccountExportResult {
  return {
    canceled: readBooleanField(payload, "canceled"),
    exported: readNumberField(payload, "exported"),
    outputDir: readStringField(payload, "outputDir"),
  };
}

export function readDeleteUnavailableFreeResult(
  payload: unknown
): DeleteUnavailableFreeResult {
  return {
    deleted: readNumberField(payload, "deleted"),
  };
}

export function readDeleteAccountsByStatusesResult(
  payload: unknown
): DeleteAccountsByStatusesResult {
  return {
    scanned: readNumberField(payload, "scanned"),
    deleted: readNumberField(payload, "deleted"),
    skippedStatus: readNumberField(payload, "skippedStatus"),
    targetStatuses: readStringArrayField(payload, "targetStatuses"),
    deletedAccountIds: readStringArrayField(payload, "deletedAccountIds"),
  };
}

export function readAccountWarmupResult(payload: unknown): AccountWarmupResult {
  const source = asRecord(payload);
  const results = Array.isArray(source?.results)
    ? source.results
        .map((item) => {
          const entry = asRecord(item);
          if (!entry) {
            return null;
          }
          return {
            accountId: readStringField(entry, "accountId"),
            accountName: readStringField(entry, "accountName"),
            ok: readBooleanField(entry, "ok"),
            message: readStringField(entry, "message"),
          };
        })
        .filter((item): item is AccountWarmupItemResult => Boolean(item))
    : [];

  return {
    requested: readNumberField(payload, "requested"),
    succeeded: readNumberField(payload, "succeeded"),
    failed: readNumberField(payload, "failed"),
    results,
  };
}

export function readAccountTestStartResult(payload: unknown): AccountTestStartResult {
  return {
    testId: readStringField(payload, "testId"),
    started: readBooleanField(payload, "started"),
    model: readStringField(payload, "model"),
  };
}

export function readApiKeySecret(payload: unknown): string {
  return readStringField(payload, "key");
}

const MAX_IMPORT_RPC_BODY_BYTES = 4 * 1024 * 1024;
const MAX_IMPORT_ERROR_ITEMS = 50;

export function splitImportContents(contents: string[], limit = MAX_IMPORT_RPC_BODY_BYTES): string[][] {
  const encoder = new TextEncoder();
  const overhead = encoder.encode(JSON.stringify({ contents: [] })).length;
  const batches: string[][] = [];
  let current: string[] = [];
  let bytes = overhead;
  for (const content of contents) {
    // Include JSON escaping, UTF-8 and separators without copying the previous items.
    const size = encoder.encode(JSON.stringify(content)).length;
    if (overhead + size > limit) {
      throw new Error("单条导入内容过大，请拆分后重试");
    }
    if (current.length && bytes + 1 + size > limit) {
      batches.push(current);
      current = [];
      bytes = overhead;
    }
    bytes += size + (current.length ? 1 : 0);
    current.push(content);
  }
  if (current.length) batches.push(current);
  return batches;
}

export function mergeAccountImportResults(results: AccountImportResult[]): AccountImportResult {
  const errors: AccountImportError[] = [];
  const imported = new Set<string>();
  const candidates = new Set<string>();
  const queued = new Set<string>();
  let total = 0, created = 0, updated = 0, failed = 0;
  for (const result of results) {
    for (const error of result.errors ?? []) {
      if (errors.length >= MAX_IMPORT_ERROR_ITEMS) break;
      errors.push({ ...error, index: total + error.index });
    }
    total += result.total ?? 0;
    created += result.created ?? 0;
    updated += result.updated ?? 0;
    failed += result.failed ?? 0;
    for (const id of result.importedAccountIds ?? []) imported.add(id);
    for (const id of result.usageRefreshAccountIds ?? []) candidates.add(id);
    for (const id of result.queuedUsageRefreshAccountIds ?? []) queued.add(id);
  }
  return {
    total, created, updated, failed, errors,
    importedAccountIds: [...imported],
    usageRefreshAccountIds: results.some((r) => r.usageRefreshAccountIds !== undefined)
      ? [...candidates] : undefined,
    queuedUsageRefreshAccountIds: results.some((r) => r.queuedUsageRefreshAccountIds !== undefined)
      ? [...queued] : undefined,
  };
}

export function accountImportNotice(
  result: AccountImportResult,
  t: (message: string, values?: Record<string, string | number>) => string,
) {
  const { total = 0, created = 0, updated = 0, failed = 0 } = result;
  const summary = t("导入完成：共{total}，新增{created}，更新{updated}，失败{failed}", {
    total, created, updated, failed,
  });
  const queued = result.queuedUsageRefreshAccountIds?.length;
  const candidates = result.usageRefreshAccountIds?.length ?? 0;
  const partialQueue = queued !== undefined && queued > 0 && queued < candidates;
  const detail = partialQueue
    ? t("已加入用量刷新队列：{count}/{total}，其余可手动刷新", { count: queued, total: candidates })
    : queued
      ? t("已加入用量刷新队列：{count}", { count: queued })
      : queued === 0 && candidates > 0
        ? t("未新增自动刷新任务，可手动刷新用量")
        : "";
  // Never echo a raw parsing or database error: it may include imported credentials.
  const first = result.errors?.[0];
  let failure = "";
  if (failed && first && first.index > 0) {
    const reason = first.message.startsWith("invalid JSON") ? t("JSON 格式错误")
      : first.message.startsWith("missing field:") ? t("缺少必要的凭据字段")
      : first.message.startsWith("unable to resolve account id") ? t("无法识别账号 ID")
      : t("导入失败");
    failure = t("第 {index} 条：{reason}", { index: first.index, reason });
  }
  const level = failed && !created && !updated ? "error" : failed || partialQueue ? "warning" : "success";
  return { level, message: [summary, failure, detail].filter(Boolean).join(" · ") } as const;
}
