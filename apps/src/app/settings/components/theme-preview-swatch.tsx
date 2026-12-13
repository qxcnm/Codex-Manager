import type { ThemeId } from "@/lib/appearance";

type ThemePreviewSwatchProps = {
  id: ThemeId;
  color: string;
};

const DARK_THEME_IDS = new Set<ThemeId>(["graphite", "cyberpunk", "orbit"]);
const THEME_PREVIEW_SURFACES = {
  tech: { shell: "#eef1f8", panel: "#ffffff", rail: "#202743", gateway: "#384abd", secondary: "#16ab98", rx: 3 },
  cyberpunk: { shell: "#110f1b", panel: "#1d192b", rail: "#191526", gateway: "#361a3c", secondary: "#ff62b9", rx: 0 },
  orbit: { shell: "#071420", panel: "#102639", rail: "#0b1f30", gateway: "#103853", secondary: "#b39bff", rx: 5 },
  paper: { shell: "#f2ecdf", panel: "#fffcf4", rail: "#f9f4e8", gateway: "#923f28", secondary: "#517061", rx: 1 },
  graphite: { shell: "#141415", panel: "#222224", rail: "#1b1b1c", gateway: "#3e352b", secondary: "#79d1b6", rx: 2 },
  grove: { shell: "#eaf1e8", panel: "#fbfdf7", rail: "#f2f7ee", gateway: "#174d3c", secondary: "#bb7134", rx: 6 },
  iris: { shell: "#e7e0fc", panel: "#fdfcff", rail: "#f8f6ff", gateway: "#553bc0", secondary: "#c54787", rx: 6 },
  mono: { shell: "#f6f6f5", panel: "#ffffff", rail: "#ffffff", gateway: "#171717", secondary: "#818181", rx: 0 },
} satisfies Record<ThemeId, {
  shell: string; panel: string; rail: string; gateway: string; secondary: string; rx: number;
}>;

function GatewayMark({ id }: { id: ThemeId }) {
  switch (id) {
    case "cyberpunk":
      return <path d="M108 23h25m-20 5-7 14m13-14-7 14m13-14-7 14m13-14-7 14" stroke="#ff62b9" strokeWidth="3" />;
    case "orbit":
      return <ellipse cx="120" cy="35" rx="17" ry="7" transform="rotate(-25 120 35)" stroke="#54dcfb" />;
    case "graphite":
      return <circle cx="120" cy="35" r="13" stroke="#eac27b" strokeWidth="3" strokeDasharray="1 3" />;
    case "grove":
      return <path d="M102 43Q120 19 134 24Q125 41 102 43M112 35Q100 31 99 23Q110 25 112 35" fill="#bce599" />;
    case "iris":
      return <path d="M92 31q18-15 28 1t20-7m-48 11q18-15 28 1t20-7m-48 11q18-15 28 1t20-7" stroke="#efaaff" strokeWidth="2" />;
    case "mono":
      return <path d="M101 24h34m-34 6h34m-34 6h34m-34 6h34" stroke="#aaa" strokeWidth="2" strokeDasharray="2 4" />;
    default:
      return null;
  }
}

export function ThemePreviewSwatch({ id, color }: ThemePreviewSwatchProps) {
  const { shell, panel, rail, gateway, secondary, rx } = THEME_PREVIEW_SURFACES[id];
  const isDark = DARK_THEME_IDS.has(id);
  const ink = isDark ? "#eff6ff" : "#20202c";
  const rule = id === "mono" ? ink : "none";
  return (
    <svg aria-hidden="true" className="size-full theme-miniature" viewBox="0 0 200 100" fill="none">
      <rect width="200" height="100" fill={shell} />
      <rect width="37" height="100" fill={rail} />
      <rect x="7" y="8" width="9" height="9" rx={rx} fill={color} />
      <rect x="4" y="25" width="29" height="8" rx={rx} fill={color} />
      {[40, 49, 58, 67, 76].map((y) => (
        <path key={y} d={`M8 ${y}h21`} stroke={id === "tech" ? "#fff" : ink} strokeWidth="2.5" opacity=".24" />
      ))}
      <path d="M46 10h36" stroke={id === "graphite" ? color : ink} opacity=".8" strokeWidth="4" />
      <path d="M173 10h18" stroke={color} strokeWidth="4" strokeLinecap={rx ? "round" : "butt"} />
      {id === "paper" && <path d="M46 14h146M46 16h146" stroke={secondary} strokeWidth=".5" />}
      <rect x="46" y="18" width="94" height="34" rx={rx} fill={gateway} />
      <path d="M53 28h33M53 42h9m5 0h9m5 0h9m5 0h9" stroke={isDark ? color : "#fff"} strokeWidth="3" />
      <GatewayMark id={id} />
      <path d="m110 34 10-6 10 6-10 6z m0 5 10 6 10-6" stroke="#fff" strokeWidth="1.5" fill={gateway} />
      <rect x="145" y="18" width="47" height="34" rx={rx} fill={panel} stroke={rule} />
      <path d="M151 30h23" stroke={secondary} strokeWidth="4" />
      <path d="M151 40h34" stroke={color} strokeWidth="4" />
      <rect x="46" y="57" width="146" height="36" rx={rx} fill={panel} stroke={rule} />
      <path d="M53 83 68 76 78 78 91 74 101 80 116 75 136 77 147 71 161 74 184 67" stroke={secondary} strokeWidth="1.5" />
      <path d="M53 80 65 81 77 69 90 73 99 66 118 75 132 69 146 74 160 63 171 71 184 68" stroke={color} strokeWidth="2" />
    </svg>
  );
}
