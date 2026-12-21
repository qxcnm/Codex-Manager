import type {
  OpenAIStatus,
  NetworkDiagnosis,
  NetworkDiagnosisInput,
  ServiceHealthActionResult,
  ServiceHealthReportInput,
  ServiceHealthReportResult,
  ServiceHealthSummary,
} from "@/types/service-health";
import { invoke, withAddr } from "./transport";

export const serviceHealthClient = {
  officialStatus(addr?: string | null): Promise<OpenAIStatus> {
    return invoke<OpenAIStatus>(
      "service_health_official_status",
      withAddr(addr === undefined ? {} : { addr: addr || null }),
      { retries: 0, timeoutMs: 9_000 },
    );
  },

  diagnose(input: NetworkDiagnosisInput, addr?: string | null): Promise<NetworkDiagnosis> {
    return invoke<NetworkDiagnosis>(
      "service_health_diagnose",
      withAddr({ ...input, ...(addr === undefined ? {} : { addr: addr || null }) }),
      { retries: 0, timeoutMs: 22_000 },
    );
  },

  summary(
    addr?: string | null,
  ): Promise<ServiceHealthSummary> {
    return invoke<ServiceHealthSummary>(
      "service_health_summary",
      withAddr({
        ...(addr === undefined ? {} : { addr: addr || null }),
      }),
    );
  },

  report(
    input: ServiceHealthReportInput,
    addr?: string | null,
  ): Promise<ServiceHealthReportResult> {
    return invoke<ServiceHealthReportResult>(
      "service_health_report",
      withAddr({ ...input, ...(addr === undefined ? {} : { addr: addr || null }) }),
      { retries: 0 },
    );
  },

  resolve(id: string, addr?: string | null): Promise<ServiceHealthActionResult> {
    return invoke<ServiceHealthActionResult>(
      "service_health_resolve",
      withAddr({ id, ...(addr === undefined ? {} : { addr: addr || null }) }),
      { retries: 0 },
    );
  },

};
