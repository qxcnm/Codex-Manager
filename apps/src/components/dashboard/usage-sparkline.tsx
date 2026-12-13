import type { DashboardTokenUsage } from "@/types/dashboard";

// Average equal time slices so a month of hourly samples still fits a 72px strip.
export function UsageSparkline({
  points,
  metric,
}: {
  points: { usage: DashboardTokenUsage }[];
  metric: "totalTokens" | "requestCount";
}) {
  if (points.length < 2) return null;
  const count = Math.min(points.length, 24);
  const values = Array.from({ length: count }, (_, index) => {
    const start = Math.floor(index * points.length / count);
    const end = Math.floor((index + 1) * points.length / count);
    let total = 0;
    for (let i = start; i < end; i++) total += points[i].usage[metric];
    return total / (end - start);
  });
  const max = Math.max(...values);
  if (max <= 0) return null;

  const line = values.map((value, i) => `${1 + i * 70 / (count - 1)},${15 - value * 14 / max}`).join(" ");
  return (
    <svg className="usage-sparkline" aria-hidden="true" viewBox="0 0 72 16" preserveAspectRatio="none">
      <polygon points={`1,16 ${line} 71,16`} fill="currentColor" opacity="0.12" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
