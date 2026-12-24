import type { AggregateApi, AggregateApiTestResult } from "@/types/api-key";

export type ConnectionFeedback = {
  status: "missing" | "untested" | "testing" | "success" | "failed" | "request-error" | "unknown";
  testedAt?: number;
  latencyMs?: number;
  httpStatus?: number;
  routeUnavailable?: boolean;
};

export type ConnectionAttempt = {
  previousTestAt: number;
  upstreamModel?: string;
  feedback: ConnectionFeedback;
};

// Accept only the service's probe prefix or the storage fallback. Model names,
// URLs and the upstream response body must never be copied into feedback.
function probeHttpStatus(message: string | null) {
  const match = /^(?:provider=[\w-]+; model=[^;\r\n]+; (?:codex|claude|gemini) probe )?http_status=([1-5]\d{2})(?:;|$)/.exec(message ?? "");
  return match ? Number(match[1]) : undefined;
}

export function connectionResult(apiId: string, result: AggregateApiTestResult): ConnectionFeedback {
  if (result.id !== apiId) return { status: "unknown" };
  const code = result.statusCode;
  return {
    status: result.ok ? "success" : "failed",
    testedAt: result.testedAt > 0 ? result.testedAt : undefined,
    latencyMs: Number.isSafeInteger(result.latencyMs) && result.latencyMs >= 0
      ? result.latencyMs : undefined,
    httpStatus: code !== null && Number.isInteger(code) && code >= 100 && code <= 599
      ? code : result.ok ? undefined : probeHttpStatus(result.message),
  };
}

export function connectionRejection(message: string): ConnectionFeedback {
  if (message.includes("rpc_result_unknown:")) return { status: "unknown" };
  if (message.includes("aggregate api has no enabled model catalog V2 route")) {
    return { status: "missing" };
  }
  if (message.includes("selected aggregate api model route is unavailable")) {
    return { status: "request-error", routeUnavailable: true };
  }
  // unwrapRpcPayload rejects an ok:false probe without an error field this way.
  return { status: message === "操作失败" ? "failed" : "request-error" };
}

export function connectionFeedback(api: AggregateApi, attempt?: ConnectionAttempt): ConnectionFeedback {
  if (attempt?.feedback.status === "testing") return attempt.feedback;
  if (!api.modelSlugs.length) return { status: "missing" };

  // Preflight errors do not write a probe result. A concurrent list refresh
  // cannot confirm these requests, even if a different test updated the row.
  const live = attempt?.feedback;
  if (live?.status === "missing" || live?.status === "request-error") return live;
  // A background refresh can remove the selected model and change the picker
  // back to the default. Its result must not follow the new selection.
  if (attempt?.upstreamModel && !api.probeModels.includes(attempt.upstreamModel)) {
    return { status: "untested" };
  }
  // Persisted results belong to the connection. With multiple models, only
  // supplement a live failure if the service identifies the same model.
  if (api.probeModels?.length > 1) {
    const failedModel = /^provider=[\w-]+; model=([^;\r\n]+); /.exec(api.lastTestError ?? "")?.[1];
    if (live?.status !== "failed" || !failedModel || failedModel !== attempt?.upstreamModel) {
      return live ?? { status: "untested" };
    }
  }

  // A rejected probe can lose its details in transport. Only newer persisted
  // history can fill them in; saving is best-effort and timestamps are seconds.
  const testedAt = api.lastTestAt ?? 0;
  const status = api.lastTestStatus;
  if (status !== "failed" && status !== "success") {
    return live ?? { status: "untested" };
  }
  if (live?.status === "failed" && !live.testedAt && status !== "failed") return live;
  if (attempt && testedAt <= Math.max(attempt.previousTestAt, attempt.feedback.testedAt ?? 0)) {
    return attempt.feedback;
  }
  return {
    status,
    testedAt: testedAt > 0 ? testedAt : undefined,
    httpStatus: status === "failed" ? probeHttpStatus(api.lastTestError) : undefined,
  };
}

export function connectionHint({ status, httpStatus, routeUnavailable }: ConnectionFeedback, t: (key: string) => string) {
  if (status === "missing") return t("请先关联模型或启用已有路由。");
  if (routeUnavailable) return t("所选模型路由已失效，请重新选择后测试。");
  if (status === "unknown") return t("请先核对最近的测试结果，避免重复请求。");
  if (status === "request-error") return t("请检查服务连接和聚合 API 配置。");
  if (status !== "failed") return "";
  if (httpStatus === 401 || httpStatus === 403) return t("请检查上游密钥和模型访问权限。");
  if (httpStatus === 429) return t("请检查上游配额和请求频率。");
  if (httpStatus && httpStatus >= 500) return t("上游服务异常，请稍后再试。");
  return t("请检查上游地址、密钥和模型路由。");
}

export function connectionMetrics({ httpStatus, latencyMs }: ConnectionFeedback) {
  return [httpStatus && `HTTP ${httpStatus}`, latencyMs !== undefined && `${latencyMs} ms`]
    .filter(Boolean).join(" · ");
}
