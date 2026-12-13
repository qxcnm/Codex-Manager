import { useId } from "react";

/** Decorative only. Keep the status and counts in ordinary accessible HTML. */
export function GatewayIllustration() {
  const foil = useId();
  return (
    <svg aria-hidden="true" className="gateway-illustration" viewBox="0 0 300 94" fill="none">
      <defs>
        <linearGradient id={foil} x1="0" y1="0" x2="0.85" y2="1">
          <stop stopColor="var(--chip-ink)" stopOpacity=".85" />
          <stop offset="1" stopColor="var(--chip-accent)" stopOpacity=".24" />
        </linearGradient>
      </defs>
      <g className="gateway-wiring" stroke="var(--chip-ink)" strokeWidth="1" opacity=".37">
        <path d="M0 54h65l24-15h57m-132 31h78l28-16h38M55 12h61l29 17h31M190 34h38l28-16h44M204 49h38l34 20h24M209 59h22l36 21h33" />
        <path d="M100 88l36-21h31M219 0l-32 19M40 6l36 21h35M241 39h39l20-12" strokeDasharray="3 4" />
      </g>
      <g className="gateway-wiring" fill="var(--chip-accent)">
        <circle cx="65" cy="54" r="3" /><circle cx="116" cy="12" r="2" />
        <circle cx="256" cy="18" r="3" /><circle cx="231" cy="59" r="2" />
        <circle cx="120" cy="54" r="2.5" />
      </g>
      <g className="gateway-motif gateway-leaves" fill="var(--chip-accent)" opacity=".62">
        <path d="M36 69Q84 48 120 6Q90 53 36 69M79 47Q74 23 48 14Q55 32 79 47M91 39Q120 27 134 35Q117 44 91 39M66 56Q90 54 113 75Q80 69 66 56" />
        <path d="M207 94Q233 57 300 39Q239 60 207 94M240 66Q245 30 275 16Q265 42 240 66M254 58Q287 57 299 82Q283 69 254 58" />
      </g>
      <g className="gateway-motif gateway-dial" stroke="var(--chip-accent)" opacity=".7">
        <circle cx="174" cy="46" r="67" strokeDasharray="1 5" strokeWidth="7" />
        <circle cx="174" cy="46" r="74" opacity=".5" />
      </g>
      <g className="gateway-motif gateway-ribbons" stroke="var(--chip-ink)">
        {[0, 6, 12, 18, 24, 30, 36].map((y) => (
          <path key={y} d={`M0 ${74 + y}C92 ${-46 + y} 202 ${137 - y} 300 ${8 + y}`} opacity=".38" />
        ))}
      </g>
      <g className="gateway-motif gateway-orbit" stroke="var(--chip-accent)" transform="rotate(-12 174 45)">
        <ellipse cx="174" cy="45" rx="98" ry="31" opacity=".65" />
        <ellipse cx="174" cy="45" rx="109" ry="36" opacity=".4" strokeDasharray="2 5" />
        <circle cx="272" cy="45" r="4" fill="var(--chip-ink)" />
      </g>
      {[26, 13, 0].map((offset) => (
        <g key={offset} transform={`translate(0 ${offset})`} strokeLinejoin="round">
          <path d="m124 31 50 26 50-26v6l-50 26-50-26z" fill="var(--chip-base)" stroke="var(--chip-accent)" />
          <path d="m124 31 50-26 50 26-50 26z" fill="var(--chip-base)" stroke="var(--chip-ink)" />
          <path d="m124 31 50-26 50 26-50 26z" fill={`url(#${foil})`} opacity={offset ? 0.45 : 1} />
          <path d="m174 57 50-26v6l-50 26z" fill="var(--chip-accent)" opacity=".45" />
          <path d="m134 39 4 2m3 1.5 4 2" stroke="var(--chip-ink)" strokeWidth="1.8" />
        </g>
      ))}
      <path d="m157 31 17-9 17 9-17 9z" fill="var(--chip-base)" stroke="var(--chip-ink)" strokeWidth="2" />
      <path d="m166 31 8-4 8 4-8 4z" fill="var(--chip-accent)" />
    </svg>
  );
}
