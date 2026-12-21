"use client";

import { ChevronRight, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Card } from "@/components/ui/card";
import { appClient } from "@/lib/api/app-client";
import { getAppErrorMessage, isTauriRuntime } from "@/lib/api/transport";
import { useI18n } from "@/lib/i18n/provider";
import type { OpenAIStatus } from "@/types/service-health";

const source = "https://status.openai.com/";
const healthy = ["运行正常", "bg-emerald-500"];
const maintenance = ["维护中", "bg-sky-500"];
const overall = new Map([
  ["none", healthy],
  ["minor", ["轻微异常", "bg-amber-500"]],
  ["major", ["重大异常", "bg-orange-500"]],
  ["critical", ["严重异常", "bg-red-500"]],
  ["maintenance", maintenance],
]);
const components = new Map([
  ["operational", healthy],
  ["degraded_performance", ["性能下降", "bg-amber-500"]],
  ["partial_outage", ["部分中断", "bg-orange-500"]],
  ["major_outage", ["大范围中断", "bg-red-500"]],
  ["under_maintenance", maintenance],
]);

function Status({ value, global = false }: { value: string | null; global?: boolean }) {
  const { t } = useI18n();
  const [label, color] = (global ? overall : components).get(value ?? "") ??
    [global && value === null ? "总体状态暂不可用" : "状态未知", "bg-muted-foreground"];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span className={`size-2 rounded-full ${color}`} />
      {t(label)}
    </span>
  );
}

function OfficialLink({ path = "" }: { path?: string }) {
  const url = source + path;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-primary hover:underline"
      onClick={(event) => {
        if (!isTauriRuntime()) return;
        event.preventDefault();
        void appClient.openExternalUrl(url).catch((error) => toast.error(getAppErrorMessage(error)));
      }}>
      {path ? path.split("/").at(-1) : "status.openai.com"} <ExternalLink className="size-3" />
    </a>
  );
}

function StatusDetails({ data, item }: {
  data: OpenAIStatus;
  item?: NonNullable<OpenAIStatus["components"]>[number];
}) {
  const { t, locale } = useI18n();
  const name = item ? item.name : t("总体");
  const value = item ? item.status : data.indicator;
  const updated = item ? item.updatedAt : data.pageUpdatedAt;
  const missing = t("未提供");
  const status = <Status global={!item} value={value} />;
  const rows: [string, React.ReactNode][] = [
    [t("官方状态"), status],
    [t("原始值"), <code key="raw" className="rounded bg-muted px-2 py-1">{item ? "status" : "status.indicator"} = {value || missing}</code>],
    item ? [t("组件 ID"), item.id || missing] : [t("官方说明"), data.description || missing],
    [t(item ? "组件更新时间" : "状态页更新时间"),
      updated && Number.isFinite(Date.parse(updated))
        ? <time key="updated" dateTime={updated} title={updated}>{new Date(updated).toLocaleString(locale)}</time>
        : missing],
    [t("本服务查询时间"), new Date(data.checkedAt * 1000).toLocaleString(locale)],
    [t("官方接口"), <OfficialLink key="source" path={item ? "api/v2/components.json" : "api/v2/status.json"} />],
  ];
  return (
    <Dialog>
      <DialogTrigger className={`group flex cursor-pointer rounded-md text-left text-xs transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring ${
        item ? "h-full w-full flex-col justify-between gap-1 px-2 py-1.5" : "items-center gap-2 bg-muted/60 px-2 py-1"
      }`}>
        <span className="inline-flex items-center gap-1 font-medium">
          {name}<ChevronRight className="size-3 text-muted-foreground group-hover:text-primary" />
        </span>
        {status}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("OpenAI 官方服务状态")} · {name}</DialogTitle>
          <DialogDescription>{t("数据由 OpenAI 发布，无法验证当前网络或账号的实际可用性。")}</DialogDescription>
        </DialogHeader>
        <dl className="divide-y text-sm">
          {rows.map(([label, detail]) => (
            <div key={label} className="flex items-center justify-between gap-4 py-3">
              <dt className="shrink-0 text-muted-foreground">{label}</dt>
              <dd className="min-w-0 text-right break-all select-text">{detail}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}

export function OfficialStatusPanel({ data, pending }: { data?: OpenAIStatus; pending: boolean }) {
  const { t, locale } = useI18n();
  return (
    <Card className="glass-card px-4" data-testid="official-status">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="font-semibold">{t("OpenAI 官方服务状态")}</h3>
          {data && <StatusDetails data={data} />}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {data && <span>{t("查询于 {time}", { time: new Date(data.checkedAt * 1000).toLocaleString(locale) })}</span>}
          <OfficialLink />
        </div>
      </div>
      {data?.components?.length ? (
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-1 border-t pt-1">
          {data.components.map((item) => (
            <li key={item.name}>
              <StatusDetails data={data} item={item} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground" role="status">
          {pending ? t("正在查询官方状态…") : t("未能获取官方组件状态，无法据此判断服务是否异常。")}
        </p>
      )}
    </Card>
  );
}
