"use client";

export type QuotaLimitUnit = "k" | "m";

export const QUOTA_LIMIT_REFERENCE_PRICE_USD_PER_1K_TOKENS = 0.01;

const QUOTA_LIMIT_UNIT_MULTIPLIERS: Record<QuotaLimitUnit, number> = {
  k: 1_000,
  m: 1_000_000,
};

type QuotaLimitResult =
  | { tokens: number | null; error: null }
  | { tokens: null; error: "format" | "range" };

export function validateQuotaLimit(
  value: string,
  unit: QuotaLimitUnit,
): QuotaLimitResult {
  const input = value.trim();
  if (!input) return { tokens: null, error: null };
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(input)) {
    return { tokens: null, error: "format" };
  }

  // Shift the decimal point before truncation: Math.floor(1.001 * 1000) loses a token.
  const places = unit === "m" ? 6 : 3;
  const [whole, fraction = ""] = input.split(".");
  const tokens = Number(whole + fraction.slice(0, places).padEnd(places, "0"));
  if (!Number.isSafeInteger(tokens) || tokens < 1) {
    return { tokens: null, error: "range" };
  }
  return { tokens, error: null };
}

export function resolveQuotaLimitUnit(tokens?: number | null): QuotaLimitUnit {
  const normalized =
    typeof tokens === "number" && Number.isFinite(tokens) ? tokens : 0;
  return normalized >= QUOTA_LIMIT_UNIT_MULTIPLIERS.m ? "m" : "k";
}

export function formatQuotaLimitValue(
  tokens: number | null | undefined,
  unit = resolveQuotaLimitUnit(tokens),
): string {
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens <= 0) {
    return "";
  }
  const places = unit === "m" ? 6 : 3;
  const digits = String(tokens).padStart(places + 1, "0");
  const fraction = digits.slice(-places).replace(/0+$/, "");
  return digits.slice(0, -places) + (fraction ? "." + fraction : "");
}

export function estimateQuotaLimitUsd(tokens: number | null | undefined): number {
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens <= 0) {
    return 0;
  }
  return (tokens / 1_000) * QUOTA_LIMIT_REFERENCE_PRICE_USD_PER_1K_TOKENS;
}

export function formatQuotaLimitUsd(value: number | null | undefined): string {
  const normalized =
    typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: normalized > 0 && normalized < 1 ? 4 : 2,
  }).format(normalized);
}
