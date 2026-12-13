export const DEFAULT_APPEARANCE_PRESET = "classic";
export const APPEARANCE_PRESET_STORAGE_KEY =
  "codexmanager.ui.appearance-preset";

export const THEMES = [
  { id: "tech", name: "企业蓝", color: "#4f63e5" },
  { id: "cyberpunk", name: "赛博朋克", color: "#e2fa55" },
  { id: "orbit", name: "深蓝科技", color: "#54dcfb" },
  { id: "paper", name: "暖纸", color: "#aa482e" },
  { id: "graphite", name: "石墨黑金", color: "#eac27b" },
  { id: "grove", name: "青竹庭院", color: "#12664e" },
  { id: "iris", name: "极光琉璃", color: "#6741ca" },
  { id: "mono", name: "极简黑白", color: "#171717" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

// Also used by the pre-hydration script, before next-themes reads localStorage.
const THEME_IDS: Record<string, ThemeId> = {
  ...Object.fromEntries(THEMES.map(({ id }) => [id, id])),
  dark: "graphite",
  "dark-one": "graphite",
  business: "paper",
  sunset: "paper",
  mint: "grove",
  forest: "grove",
  aurora: "grove",
  rose: "iris",
  grape: "iris",
  slate: "mono",
  ocean: "tech",
};

export function normalizeTheme(value: string | null | undefined): ThemeId {
  const id = value?.trim().toLowerCase() ?? "";
  return Object.prototype.hasOwnProperty.call(THEME_IDS, id) ? THEME_IDS[id] : "tech";
}

export const APPEARANCE_PRESETS = [
  {
    id: "classic",
    name: "默认",
    description: "使用更轻的玻璃效果和更简洁的背景表现。",
  },
  {
    id: "modern",
    name: "渐变版本",
    description: "使用更明显的渐层背景、增强玻璃质感和更强层次感。",
  },
] as const;

/**
 * 函数 `normalizeAppearancePreset`
 *
 * 作者: gaohongshun
 *
 * 时间: 2026-04-02
 *
 * # 参数
 * - value: 参数 value
 *
 * # 返回
 * 返回函数执行结果
 */
export function normalizeAppearancePreset(
  value: string | null | undefined,
): string {
  return value === "modern" ? "modern" : DEFAULT_APPEARANCE_PRESET;
}

/**
 * 函数 `applyAppearancePreset`
 *
 * 作者: gaohongshun
 *
 * 时间: 2026-04-02
 *
 * # 参数
 * - value: 参数 value
 *
 * # 返回
 * 返回函数执行结果
 */
export function applyAppearancePreset(
  value: string | null | undefined,
): string {
  const preset = normalizeAppearancePreset(value);

  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-appearance", preset);
  }

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(APPEARANCE_PRESET_STORAGE_KEY, preset);
    } catch {}
  }

  return preset;
}

export const appearanceInitScript = `(() => {
  try {
    var saved = window.localStorage.getItem("theme");
    if (saved !== null) {
      var themes = ${JSON.stringify(THEME_IDS)};
      var id = saved.trim().toLowerCase();
      var next = Object.prototype.hasOwnProperty.call(themes, id) ? themes[id] : "tech";
      if (next !== saved) window.localStorage.setItem("theme", next);
    }
  } catch (_error) {}
  try {
    var raw = window.localStorage.getItem(${JSON.stringify(APPEARANCE_PRESET_STORAGE_KEY)});
    var preset = raw === "modern" ? "modern" : ${JSON.stringify(DEFAULT_APPEARANCE_PRESET)};
    document.documentElement.setAttribute("data-appearance", preset);
  } catch (_error) {
    document.documentElement.setAttribute("data-appearance", ${JSON.stringify(DEFAULT_APPEARANCE_PRESET)});
  }
})();`;
