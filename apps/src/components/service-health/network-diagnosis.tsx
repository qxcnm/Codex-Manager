"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { LoaderCircle, Network, ScanLine } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { serviceHealthClient } from "@/lib/api/service-health-client";
import { getAppErrorMessage } from "@/lib/api/transport";
import { useI18n } from "@/lib/i18n/provider";
import { HttpResult, NegativeResult, TargetDetails } from "./network-diagnosis-results";
import type { NetworkDiagnosisInput } from "@/types/service-health";

export function NetworkDiagnosisPanel({ addr, enabled }: { addr?: string | null; enabled: boolean }) {
  const { t, locale } = useI18n();
  const [international, setInternational] = useState(false);
  const [includeConfigured, setIncludeConfigured] = useState(true);
  const [custom, setCustom] = useState("");
  const diagnosis = useMutation({
    mutationFn: (input: NetworkDiagnosisInput) => serviceHealthClient.diagnose(input, addr),
    retry: false,
    gcTime: 0,
  });
  const { data, isPending } = diagnosis;
  const message = diagnosis.isError ? getAppErrorMessage(diagnosis.error) : "";
  const errors = [
    ["health_invalid_doh", "请输入公网 HTTPS 域名地址，使用默认端口且不含凭据、参数或片段。"],
    ["health_diagnosis_busy", "其他诊断正在运行，请稍后再试。"],
    ["health_diagnosis_timeout", "诊断超时，请稍后重试。"],
    ["health_storage_unavailable", "无法读取上游配置，请检查存储或关闭附加检测。"],
  ];
  const error = errors.find(([key]) => message.includes(key))?.[1];
  const Icon = isPending ? LoaderCircle : ScanLine;
  return (
    <Card className="glass-card min-w-0" aria-busy={isPending}>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <CardTitle className="flex items-center gap-2"><Network className="size-4" />{t("网络链路诊断")}</CardTitle>
          <CardDescription>{t("仅管理员可见。服务端对比直连和代理的 DNS、TCP、TLS 与 HTTPS，不调用模型。")}</CardDescription>
        </div>
        <Button size="sm" variant="outline" disabled={!enabled || isPending} onClick={() => diagnosis.mutate({
          international, includeConfigured, customDoh: custom.trim() || undefined,
        })}>
          <Icon data-icon="inline-start" className={isPending ? "animate-spin" : undefined} />
          {t(isPending ? "检测中…" : data ? "重新检测" : "开始检测")}
        </Button>
      </CardHeader>
      <CardContent className="min-w-0 space-y-3">
        <label className="flex w-fit items-center gap-2 text-xs"><Checkbox disabled={isPending} checked={international}
          onCheckedChange={(value) => { diagnosis.reset(); setInternational(value); }} />
          {t("同时查询 Cloudflare 和 Google")}</label>
        <details className="text-xs">
          <summary className="w-fit cursor-pointer text-muted-foreground">{t("检测选项")}</summary>
          <div className="mt-3 grid gap-3">
            <label className="flex items-center gap-2"><Checkbox disabled={isPending} checked={includeConfigured}
              onCheckedChange={(value) => { diagnosis.reset(); setIncludeConfigured(value); }} />
              {t("附加检测已配置的上游、账号代理和代理池")}</label>
            <label className="grid max-w-lg gap-1.5">{t("自定义 DoH")}
              <Input type="url" autoComplete="off" disabled={isPending} value={custom} maxLength={512}
                placeholder="https://example.org/dns-query" onChange={(e) => { diagnosis.reset(); setCustom(e.target.value); }} />
            </label>
            <span className="text-muted-foreground">{t("仅对三个官方域名查询 DNSPod 和阿里 DNS 等参考源。自定义 DoH 仅直连，需使用无密钥的公网 HTTPS 地址。")}</span>
          </div>
        </details>
        {diagnosis.isError && <Alert variant="destructive"><AlertDescription>{error ? t(error) : message}</AlertDescription></Alert>}
        {data && <div className="min-w-0">
          <div className="mb-2 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground" role="status">
            <span>{t("检测时间 {time}", { time: new Date(data.checkedAt * 1000).toLocaleTimeString(locale) })}</span>
            <span>{t(data.globalProxy ? "已配置全局代理" : "未配置全局代理")}</span>
          </div>
          <NegativeResult check={data.negativeCheck} />
          {data.targets.map((target, index) => <TargetDetails key={index} target={target} />)}
          {diagnosis.variables?.includeConfigured && <div className="grid gap-2 border-t py-2 text-xs">
            <span>{t("账号代理抽测 {tested}/{total}，代理池检测 {pool} 条，目标为 chat.openai.com/cdn-cgi/trace。", {
              tested: data.proxyChecks.filter((check) => check.route === "account").length,
              total: data.accountProxies,
              pool: data.proxyChecks.filter((check) => check.route === "pool").length,
            })}</span>
            {data.proxyChecks.map((check, i) => <div key={i} className="flex gap-2"><span>#{i + 1}</span><HttpResult check={check} /></div>)}
            {data.invalidProxies > 0 && <span className="text-destructive">{t("代理配置无效 {count} 个", { count: data.invalidProxies })}</span>}
            {data.skippedUpstreams > 0 && <span>{t("跳过 {count} 个非 HTTPS 域名或超出数量限制的上游。", { count: data.skippedUpstreams })}</span>}
          </div>}
          <p className="text-xs text-muted-foreground">{t("展开域名查看详情。HTTP 状态码仅说明收到了响应，不能证明模型可用或请求被限流。")}</p>
        </div>}
      </CardContent>
    </Card>
  );
}
