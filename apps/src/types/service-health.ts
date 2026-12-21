export interface OpenAIStatus {
  checkedAt: number;
  indicator: string | null;
  description?: string | null;
  pageUpdatedAt?: string | null;
  components: Array<{
    name: string;
    status: string | null;
    id?: string | null;
    updatedAt?: string | null;
  }> | null;
}

export type ServiceHealthSource = "local";

export interface NetworkDiagnosisInput {
  international: boolean;
  includeConfigured: boolean;
  customDoh?: string;
}

export interface NetworkStep {
  state: "ok" | "partial" | "empty" | "failed" | "timeout" | "blocked" | "skipped";
  elapsedMs: number;
}

export interface DnsAnswer extends NetworkStep {
  source: "system" | "resolver" | "dnspod" | "alidns" | "cloudflare" | "google" | "custom";
  route: "direct" | "system" | "global";
  addresses: string[];
}

export interface HttpCheck extends NetworkStep {
  route: "direct" | "system" | "global" | "account" | "pool";
  probe: "site_root" | "cloudflare_trace";
  trace?: { location: string; colo: string; http: string; tls: string };
  statusCode: number | null;
}

export interface ConnectionStages {
  tcp: NetworkStep;
  tls: NetworkStep;
}

export interface NetworkLink extends ConnectionStages {
  address: string;
}

export interface NetworkTarget {
  host: string;
  port: number;
  configured: boolean;
  bypassed: boolean;
  dohDisagreement: boolean;
  samples: DnsAnswer[][];
  verdict: "consistent" | "insufficient" | "system_failed" | "fake_ip" | "non_public" | "mismatch" | "persistent_mismatch" | "suspected_pollution";
  links: NetworkLink[];
  referenceLink: NetworkLink | null;
  directHttps: HttpCheck;
  sameExitIp: boolean | null;
  proxy: (ConnectionStages & { https: HttpCheck }) | null;
}

export interface NetworkDiagnosis {
  negativeCheck: {
    verdict: "expected" | "suspected_hijack" | "fake_ip" | "inconclusive" | "skipped";
    addresses: string[];
  };
  checkedAt: number;
  targets: NetworkTarget[];
  globalProxy: boolean;
  proxyChecks: HttpCheck[];
  accountProxies: number;
  invalidProxies: number;
  skippedUpstreams: number;
}

export type ServiceHealthProvider = "codex" | "claude" | "unknown";

export type ServiceHealthRegion =
  | "unknown"
  | "apac"
  | "europe"
  | "north_america"
  | "south_america"
  | "middle_east"
  | "africa"
  | "oceania";

export type ServiceHealthSymptom = "unavailable" | "slow" | "rate_limited" | "errors";

export type ServiceHealthCoverage = "this_deployment";

export type ServiceHealthScope = "insufficient_data";

export type ServiceHealthStatus = "unknown" | "healthy" | "degraded";

export interface ServiceHealthProviderSummary {
  provider: ServiceHealthProvider;
  status: ServiceHealthStatus;
  sampleCount: number;
  successCount: number;
  rateLimitedCount: number;
  upstreamErrorCount: number;
  localErrorCount: number;
  networkErrorCount: number;
  unknownErrorCount: number;
  availabilityPercent: number | null;
  avgFirstResponseMs: number | null;
  p95FirstResponseMs: number | null;
  activeReportCount: number;
  reporterCount: number;
  sourceCount: number;
  regions: ServiceHealthRegion[];
}

export interface ServiceHealthReportInput {
  provider: ServiceHealthProvider;
  symptom: ServiceHealthSymptom;
  region: ServiceHealthRegion;
}

export interface ServiceHealthReport extends ServiceHealthReportInput {
  id: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

export interface ServiceHealthSummary {
  source: ServiceHealthSource;
  coverage: ServiceHealthCoverage;
  windowStart: number;
  windowEnd: number;
  updatedAt: number;
  sampled: boolean;
  sampleLimit: 2000;
  sampleCount: number;
  sourceCount: number;
  regionCount: number;
  scope: ServiceHealthScope;
  providers: ServiceHealthProviderSummary[];
  myReports: ServiceHealthReport[];
}

export interface ServiceHealthReportResult {
  report: ServiceHealthReport;
}

export interface ServiceHealthActionResult {
  ok: true;
}
