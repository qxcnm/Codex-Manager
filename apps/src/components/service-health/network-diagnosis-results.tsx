"use client";

import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useI18n } from "@/lib/i18n/provider";
import type { ConnectionStages, DnsAnswer, HttpCheck, NetworkDiagnosis, NetworkLink, NetworkStep, NetworkTarget } from "@/types/service-health";

const sources: Record<DnsAnswer["source"], string> = {
  system: "系统解析", resolver: "网络 DNS", dnspod: "DNSPod", alidns: "阿里 DNS",
  google: "Google", cloudflare: "Cloudflare", custom: "自定义 DoH",
};
const routes: Record<HttpCheck["route"], string> = {
  direct: "直连", global: "全局代理", system: "系统代理", account: "账号代理", pool: "代理池",
};
const states: Record<NetworkStep["state"], string> = {
  ok: "成功", partial: "部分响应", empty: "无记录", failed: "失败", timeout: "超时",
  blocked: "非公网地址，已跳过", skipped: "未检测",
};
const verdicts: Record<NetworkTarget["verdict"], [string, string]> = {
  consistent: ["解析一致", "系统解析与参考源有重合。"],
  insufficient: ["证据不足", "缺少可比较的参考结果，可更换 DoH 后复测。"],
  fake_ip: ["疑似 Fake-IP", "可能由 TUN 接管解析，请结合代理链路判断。"],
  non_public: ["非公网地址", "请核对内网解析、hosts 或代理设置。"],
  system_failed: ["系统解析失败", "请检查服务器的 DNS 配置，代理也可能在远端解析。"],
  mismatch: ["解析有差异", "CDN 调度、缓存或代理均可能造成差异，建议换源复测。"],
  persistent_mismatch: ["持续解析异常", "三轮中至少两家 DoH 返回相同的参考地址，系统地址始终不同。两组地址直连均失败，暂时无法区分 DNS 干扰和网络阻断。"],
  suspected_pollution: ["疑似 DNS 污染", "三轮解析持续分歧，系统地址连接失败，参考地址通过 TLS。请核对 DNS 和本地覆盖。"],
};

function Step({ step }: { step: NetworkStep }) {
  const { t } = useI18n();
  const failed = step.state === "failed" || step.state === "timeout";
  return <span className={failed ? "text-destructive" : step.state === "ok" ? "text-foreground" : "text-muted-foreground"}>
    {t(states[step.state])}{step.state !== "skipped" && step.state !== "blocked" && ` · ${step.elapsedMs} ms`}
  </span>;
}

function HttpStatus({ check }: { check: HttpCheck }) {
  const { t } = useI18n();
  if (check.statusCode == null) return <>HTTPS {t(states[check.state])}</>;
  return <>HTTP {check.statusCode}{check.probe === "cloudflare_trace" && !check.trace &&
    <span className="text-destructive"> · {t(check.state === "timeout" ? "超时" : "未获得有效 Trace")}</span>}</>;
}

export function HttpResult({ check }: { check: HttpCheck }) {
  const { t } = useI18n();
  return <span className="inline-flex flex-wrap items-center gap-x-2">
    {t(routes[check.route])}
    {check.statusCode != null ? <span className="tabular-nums"><HttpStatus check={check} /> · {check.elapsedMs} ms</span> : <Step step={check} />}
    {check.trace && <span className="text-muted-foreground">
      {t("出口地区 {region} · 节点 {colo}", { region: check.trace.location, colo: check.trace.colo })}
      {" · "}{check.trace.http} · {check.trace.tls}
    </span>}
  </span>;
}

const negativeVerdicts: Record<NetworkDiagnosis["negativeCheck"]["verdict"], string> = {
  expected: "网络 DNS 对两个随机 .invalid 域名均返回不存在，未发现泛解析迹象。",
  suspected_hijack: "两个随机 .invalid 域名均返回 IP。请排查网关重定向、过滤策略或代理接管。",
  fake_ip: "随机 .invalid 域名返回 Fake-IP 段地址，可能由代理接管。",
  inconclusive: "网络 DNS 未对两个随机 .invalid 域名给出明确结果，无法判断是否劫持。",
  skipped: "未找到网络 DNS，已跳过劫持检查。",
};

export function NegativeResult({ check }: { check: NetworkDiagnosis["negativeCheck"] }) {
  const { t } = useI18n();
  return <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
    {check.verdict === "suspected_hijack" && <Badge variant="destructive">{t("疑似 DNS 劫持")}</Badge>}
    <span>{t(negativeVerdicts[check.verdict])}</span>
    {check.addresses.length > 0 && <code className="break-all">{check.addresses.join(", ")}</code>}
  </div>;
}

function Stages({ link, tunnel = false }: { link: ConnectionStages; tunnel?: boolean }) {
  const { t } = useI18n();
  return <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
    <span>{tunnel ? t("TCP 隧道") : "TCP"} <Step step={link.tcp} /></span>
    <span>TLS <Step step={link.tls} /></span>
  </div>;
}

function LinkRow({ link }: { link: NetworkLink }) {
  return <div className="space-y-0.5">
    <code className="break-all text-muted-foreground">{link.address}</code>
    <Stages link={link} />
  </div>;
}

function DirectSummary({ links }: { links: NetworkLink[] }) {
  const { t } = useI18n();
  // Display TCP and TLS from the same address, preferring a completed handshake.
  const link = links.find((item) => item.tls.state === "ok")
    ?? links.find((item) => item.tcp.state === "ok")
    ?? links[0];
  const label = (step?: NetworkStep) => {
    if (!step || step.state === "skipped" || step.state === "blocked") return "—";
    return step.state === "ok" ? `${step.elapsedMs} ms` : t(states[step.state]);
  };
  return <span className="flex gap-3 tabular-nums text-muted-foreground">
    <span className="min-w-20">TCP {label(link?.tcp)}</span>
    <span className="min-w-20">TLS {label(link?.tls)}</span>
  </span>;
}

function AnswerCell({ answer }: { answer?: DnsAnswer }) {
  const { t } = useI18n();
  if (!answer) return <span className="text-muted-foreground">—</span>;
  return <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
    {answer.route !== "direct" && <span className="text-muted-foreground">{t(routes[answer.route])}</span>}
    <Step step={answer} />
    {answer.addresses.length > 0 && <div className="flex w-full flex-wrap gap-x-2 text-muted-foreground">
      {answer.addresses.map((address) => <code key={address} className="break-all">{address}</code>)}
    </div>}
  </div>;
}

function Comparison({ target, round, first }: { target: NetworkTarget; round: DnsAnswer[]; first: boolean }) {
  const { t } = useI18n();
  const { proxy } = target;
  const rows = (Object.keys(sources) as DnsAnswer["source"][]).filter((source) =>
    round.some((answer) => answer.source === source));
  return <Table className="table-fixed text-xs [&_td]:border-t [&_td]:whitespace-normal [&_th]:whitespace-normal">
    <TableHeader><TableRow>
      <TableHead className="w-28">{t("检测项")}</TableHead>
      <TableHead>{t("直连")}</TableHead>
      <TableHead>{t("代理")}</TableHead>
    </TableRow></TableHeader>
    <TableBody>
      {first && <>
        <TableRow>
          <TableCell>HTTPS</TableCell>
          <TableCell><HttpResult check={target.directHttps} /></TableCell>
          <TableCell>{proxy ? <HttpResult check={proxy.https} />
            : t(target.bypassed ? "按上游规则绕过代理" : "未匹配代理，已跳过")}</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>TCP / TLS</TableCell>
          <TableCell className="space-y-1.5">{target.links.length
            ? target.links.map((link) => <LinkRow key={link.address} link={link} />)
            : t("未检测")}</TableCell>
          <TableCell>{proxy ? <Stages link={proxy} tunnel /> : "—"}</TableCell>
        </TableRow>
        {target.referenceLink && <TableRow>
          <TableCell>{t("参考地址验证")}</TableCell>
          <TableCell><LinkRow link={target.referenceLink} /></TableCell>
          <TableCell>—</TableCell>
        </TableRow>}
      </>}
      {rows.map((source) => {
        const direct = round.find((a) => a.source === source && a.route === "direct");
        const throughProxy = round.find((a) => a.source === source && a.route !== "direct");
        return <TableRow key={source}>
          <TableCell>{t(sources[source])}</TableCell>
          <TableCell><AnswerCell answer={direct} /></TableCell>
          <TableCell>{source === "system" && proxy ? t("代理端 DNS 不可观测")
            : source === "system" ? "—"
            : !throughProxy && first && source !== "resolver" && source !== "custom"
              ? t("未匹配代理，已跳过") : <AnswerCell answer={throughProxy} />}</TableCell>
        </TableRow>;
      })}
    </TableBody>
  </Table>;
}

export function TargetDetails({ target }: { target: NetworkTarget }) {
  const { t } = useI18n();
  const [label, advice] = verdicts[target.verdict];
  const localOnly = target.configured && target.verdict === "insufficient";
  const { directHttps, proxy } = target;
  const isTrace = directHttps.probe === "cloudflare_trace";
  const directFailed = directHttps.state !== "ok";
  const proxyFailed = proxy && proxy.https.state !== "ok";
  const linkFailed = target.links.some((link) =>
    [link.tcp, link.tls].some((step) => step.state === "failed" || step.state === "timeout"));
  const proxyOnlyDoh = target.samples[0].some((a) => a.route !== "direct" && a.state === "ok"
    && target.samples[0].some((d) => d.route === "direct" && d.source === a.source
      && ["failed", "timeout", "blocked"].includes(d.state)));
  return (
    <details className="group/target min-w-0 border-t py-2.5">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs">
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open/target:rotate-180" />
        <span className="min-w-0 break-all text-sm font-medium">{target.host}{target.port !== 443 && `:${target.port}`}</span>
        <Badge variant={["suspected_pollution", "system_failed"].includes(target.verdict) ? "destructive" : "secondary"}>
          {t(localOnly ? "仅系统解析" : label)}
        </Badge>
        {target.dohDisagreement && <Badge variant="outline">{t("DoH 结果有差异")}</Badge>}
        {isTrace && target.sameExitIp != null && <Badge variant="outline">
          {t(target.sameExitIp ? "出口 IP 相同" : "出口 IP 不同")}
        </Badge>}
        {(linkFailed || directFailed) && <Badge variant="outline">{t(directFailed ? "直连异常" : "部分直连异常")}</Badge>}
        {proxyFailed && <Badge variant="outline">{t("代理路径异常")}</Badge>}
        <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          <span>{t("直连")}</span><DirectSummary links={target.links} />
          <span className="min-w-20"><HttpStatus check={directHttps} /></span>
          <span className="min-w-36 text-right">{proxy
            ? <>{t(routes[proxy.https.route])} <HttpStatus check={proxy.https} /></>
            : t(target.bypassed ? "按上游规则绕过代理" : "未匹配代理，已跳过")}</span>
        </span>
      </summary>
      <div className="mt-2 grid min-w-0 gap-2 rounded-md bg-muted/50 p-3 text-xs leading-relaxed">
        <p>{t(localOnly ? "自建上游域名仅使用系统解析。" : advice)}{" "}
          {proxyFailed && proxy.https.statusCode == null && !directFailed ? t("直连有响应，代理未收到响应。请检查代理端口、认证和分流规则。")
            : directFailed && proxy?.https.state === "ok"
              ? t("代理路径已收到 HTTP 响应。请先确认出错的请求是否使用同一代理。")
              : (directFailed || linkFailed) && t("请检查失败环节的防火墙、证书或代理设置。")}
        </p>
        {proxyOnlyDoh && <p className="font-medium">{t("部分 DoH 仅通过代理查询成功。直连失败不代表这些 DNS 服务不可用。")}</p>}
        {target.dohDisagreement && <p>{t("不同 DoH 查询返回的同类地址没有交集。成功仅表示收到 DNS 答案，CDN 调度也会造成差异。")}</p>}
        {isTrace && <p><code>GET /cdn-cgi/trace</code>{" · "}{t("检测 ChatGPT 的 Cloudflare 链路。出口 IP 仅在服务端比较，结果不能证明 API 或模型可用。")}</p>}
        <Comparison target={target} round={target.samples[0]} first />
        {target.samples.length > 1 && <details>
          <summary className="w-fit cursor-pointer font-medium">{t("查看复测结果")}</summary>
          {target.samples.slice(1).map((round, index) => <div key={index} className="mt-2">
            <p className="font-medium">{t("第 {n} 次采样", { n: index + 2 })}</p>
            <Comparison target={target} round={round} first={false} />
          </div>)}
        </details>}
        <p className="text-muted-foreground">{t("直连仍可能经过 TUN。代理列的 DoH 只表示经代理查询的结果，隧道耗时包含代理协商。TCP/TLS 和 HTTPS 独立检测，结果可能不同。")}</p>
      </div>
    </details>
  );
}
