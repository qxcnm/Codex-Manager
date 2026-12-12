"use client";

import { useId } from "react";
import { CircleCheck, CircleX, LoaderCircle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  connectionHint,
  connectionMetrics,
  type ConnectionFeedback,
} from "@/lib/aggregate-api-connection";
import { useI18n } from "@/lib/i18n/provider";
import { formatTsFromSeconds } from "@/lib/utils/usage";

type Props = {
  feedback: ConnectionFeedback;
  ready: boolean;
  hasRoutes: boolean;
  onTest: () => void;
};

export function ConnectionTest({ feedback, ready, hasRoutes, onTest }: Props) {
  const { t } = useI18n();
  const detailsId = useId();
  const { status, testedAt } = feedback;
  const testing = status === "testing";
  const metrics = connectionMetrics(feedback);
  const hint = connectionHint(feedback, t);

  return (
    <div role="status" className="min-w-44 max-w-64 space-y-1 text-xs whitespace-normal">
      <div className="flex flex-wrap items-center gap-1.5">
        {status === "success" && <Badge><CircleCheck />{t("已连通")}</Badge>}
        {status === "untested" && <Badge variant="secondary">{t("未测试")}</Badge>}
        {status === "unknown" && <Badge variant="outline">{t("测试结果未知")}</Badge>}
        {(status === "failed" || status === "request-error") && (
          <Badge variant="destructive">
            <CircleX />{status === "failed" ? t("失败") : t("请求失败")}
          </Badge>
        )}
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={!ready || !hasRoutes || testing}
          aria-busy={testing}
          aria-describedby={detailsId}
          onClick={onTest}
        >
          {testing && <LoaderCircle className="animate-spin" />}
          {testing ? t("测试中...") : t("测试路由")}
        </Button>
      </div>
      <div id={detailsId} className="space-y-0.5 text-muted-foreground empty:hidden">
        {metrics && <div className="font-mono tabular-nums text-foreground">{metrics}</div>}
        {testedAt !== undefined && <div className="tabular-nums">{formatTsFromSeconds(testedAt)}</div>}
        {hint && <div>{hint}</div>}
        {!ready && <div>{t("服务未连接")}</div>}
      </div>
    </div>
  );
}
