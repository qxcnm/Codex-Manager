import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const settings = new URL("../src/app/settings/", import.meta.url);

// Resolve only the search module and its static metadata, without a Next build.
function load(file, deps = {}) {
  const source = readFileSync(new URL(file, settings), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("exports", "require", outputText)(exports, (name) => {
    assert.ok(name in deps, `Unexpected dependency: ${name}`);
    return deps[name];
  });
  return exports;
}
const helpers = load("settings-page-helpers.ts");
const appearance = load("../../lib/appearance.ts");
const { buildSettingsSearchIndex, searchSettings } = load("settings-search.ts", {
  "./settings-page-helpers": helpers,
  "@/lib/appearance": appearance,
});
const key = "CODEXMANAGER_COMPACT_UPSTREAM_PATH";
const snapshot = {
  autoStartSupported: false,
  closeToTraySupported: false,
  closeToTrayOnClose: false,
  quotaGuard: { enabled: false },
  serviceListenModeOptions: ["loopback"], gatewayResidencyRequirementOptions: [""],
  sseKeepaliveEnabled: false,
  envOverrideCatalog: [{ key, label: "Compact 上游路径" }],
};
const web = {
  snapshot, isDesktopRuntime: false, canAccessManagementRpc: true,
  canSelfUpdate: false, canAutoStart: false, canCloseToTray: false,
  showAccessControlSettings: true, updateActionLabel: "检查更新",
  updateActionBusy: false, workerModeBusy: false, isSaving: false,
};
const desktop = {
  ...web, isDesktopRuntime: true, canSelfUpdate: true, canAutoStart: true, canCloseToTray: true,
  snapshot: { ...snapshot, autoStartSupported: true, closeToTraySupported: true },
};
const build = (options = web, t = (text) => text) => buildSettingsSearchIndex(t, options);
const targets = (entries, query) => searchSettings(entries, query).map((entry) => entry.target);

test("search spans all panels, ranks titles above aliases and combines terms", () => {
  const entries = build();
  for (const [query, tab, target] of [
    ["赛博朋克", "appearance", "theme-cyberpunk"], ["深蓝科技", "appearance", "theme-orbit"],
    ["language", "general", "locale"], ["青竹庭院", "appearance", "theme-grove"],
    ["渐变版本", "appearance", "preset-modern"], ["外观", "appearance", "appearancePreset"],
    ["  ＵＳＥＲ agEnt ", "gateway", "gatewayUserAgent"],
    ["网关  proxy", "gateway", "upstreamProxyUrl"],
    ["保持连接心跳", "gateway", "sseKeepaliveEnabled"],
    ["keepalive 任务", "tasks", "gatewayKeepaliveEnabled"],
    ["cron", "tasks", "warmupCronEnabled"], ["单账号并发上限", "tasks", "advanced"],
    ["codexmanager.compact-upstream_path", "env", "envDetail"],
  ]) {
    const [first] = searchSettings(entries, query);
    assert.deepEqual([first?.tab, first?.target], [tab, target], query);
  }
  assert.deepEqual(targets(entries, "超时"), ["upstreamTotalTimeoutMs", "upstreamStreamTimeoutMs"]);
  for (const query of ["", "  \t", "网关 language", "no-such-setting"]) {
    assert.deepEqual(targets(entries, query), []);
  }
});

test("localized titles, tab names, aliases and source names lead to the same row", () => {
  const translations = { 外观: "Внешний вид", 界面主题: "Тема", 青竹庭院: "Бамбук", "Compact 上游路径": "압축 경로" };
  const entries = build(web, (text) => translations[text] ?? text);
  for (const query of ["ТЕМА", "界面主题"]) {
    const [result] = searchSettings(entries, query);
    assert.equal(result.target, "theme");
    assert.equal(result.label, "Тема");
    assert.equal(result.tabLabel, "Внешний вид");
  }
  assert.equal(searchSettings(entries, "внешний Бамбук")[0].target, "theme-grove");
  assert.equal(searchSettings(entries, "압축 경로")[0].envKey, key);
});

test("capability gates exclude unsupported or hidden targets; dependent rows reflect current state", () => {
  const restricted = build({ ...web, canAccessManagementRpc: false });
  for (const query of ["启动", "托盘", "更新", "缩放", "日志目录", "桌面诊断", "访问控制", "数据库空间", "全部网卡", "仅美国", key]) {
    assert.deepEqual(targets(restricted, query), [], query);
  }
  assert.deepEqual(targets(build({ ...desktop, showAccessControlSettings: false }), "访问控制"), []);
  const pending = build({ ...desktop, updateActionBusy: true, workerModeBusy: true, isSaving: true });
  for (const query of ["检查更新", "运行模式", key]) {
    assert.equal(searchSettings(pending, query)[0].disabled, true, query);
  }
  const before = build(desktop);
  const after = build({ ...desktop, snapshot: {
    ...desktop.snapshot, sseKeepaliveEnabled: true, quotaGuard: { enabled: true }, closeToTrayOnClose: true,
  } });
  for (const query of ["SSE 保活间隔", "周窗口", "全部低额度时兜底", "窗口界面资源常驻"]) {
    assert.equal(searchSettings(before, query)[0].disabled, true, query);
    assert.equal(searchSettings(after, query)[0].disabled, false, query);
  }
});

test("environment search only indexes allowed, unique catalog metadata, not settings or defaults", () => {
  const entries = build({ ...web, snapshot: {
    ...snapshot, envOverrides: { [key]: "private-override" }, upstreamProxyUrl: "private-url",
    envOverrideReservedKeys: ["RESERVED"], envOverrideUnsupportedKeys: ["UNSUPPORTED"],
    envOverrideCatalog: [
      { key, label: "Compact 上游路径", defaultValue: "private-default" },
      { key, label: "duplicate" }, { key: "RESERVED", label: "reserved title" },
      { key: "UNSUPPORTED", label: "unsupported title" },
    ],
  } });
  assert.deepEqual(targets(entries, key), ["envDetail"]);
  for (const query of ["private", "duplicate", "reserved", "unsupported"]) {
    assert.deepEqual(targets(entries, query), []);
  }
});

test("each destination has one non-control anchor in the settings panels", () => {
  const dir = new URL("components/", settings);
  const source = readdirSync(dir).filter((file) => file.endsWith(".tsx"))
    .map((file) => readFileSync(new URL(file, dir), "utf8")).join("\n");
  const anchors = [...source.matchAll(/<(\w+)\s+[^>]*?data-setting-target="([^"]+)"/g)].map(([, tag, id]) => {
    assert.ok(["div", "CardHeader"].includes(tag), `${id} must not focus a control`);
    return id;
  });
  assert.match(source, /<div\s+[^>]*?data-setting-target=\{task.enabledKey\}/);
  anchors.push(...Array.from(source.matchAll(/enabledKey: "([^"]+)"/g), (match) => match[1]));
  assert.match(source, /<div\s+[^>]*?data-setting-target=\{`theme-\$\{item.id\}`\}/);
  assert.match(source, /<div\s+[^>]*?data-setting-target=\{`preset-\$\{item.id\}`\}/);
  anchors.push(...appearance.THEMES.map(({ id }) => `theme-${id}`));
  anchors.push(...appearance.APPEARANCE_PRESETS.map(({ id }) => `preset-${id}`));
  const indexed = new Set([...build(), ...build(desktop)].map(({ target }) => target));
  assert.deepEqual(anchors.sort(), [...indexed].sort());
});


test("legacy themes migrate before first paint and resolve to the same gallery entry", () => {
  const init = new Function("window", "document", appearance.appearanceInitScript);
  const legacy = {
    dark: "graphite", "dark-one": "graphite", business: "paper", sunset: "paper",
    mint: "grove", forest: "grove", aurora: "grove", rose: "iris", grape: "iris",
    slate: "mono", ocean: "tech", "  IRIS  ": "iris", constructor: "tech", unknown: "tech",
  };
  for (const [saved, expected] of [...Object.entries(legacy), ...appearance.THEMES.map(({ id }) => [id, id])]) {
    const data = new Map([["theme", saved], [appearance.APPEARANCE_PRESET_STORAGE_KEY, "modern"]]);
    const localStorage = { getItem: (key) => data.get(key), setItem: (key, value) => data.set(key, value) };
    const documentElement = { setAttribute: (key, value) => data.set(key, value) };
    init({ localStorage }, { documentElement });
    assert.equal(data.get("theme"), expected, saved);
    assert.equal(data.get("data-appearance"), "modern");
    assert.equal(appearance.normalizeTheme(saved), expected);
  }
});
