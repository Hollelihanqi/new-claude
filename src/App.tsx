import { lazy, useCallback, useEffect, useRef, useState } from "react";
import { groups, initialView, parentView, subpages, VIEW_KEY, type ViewId } from "./navigation";
import { browserStorage } from "./safeStorage";
import {
  Box,
  Text,
  Badge,
  Alert,
  Button,
  Group,
} from "@mantine/core";
import {
  IconLayoutDashboard,
  IconChartLine,
  IconCircleCheck,
  IconAlertTriangle,
  IconChevronRight,
  IconStack2,
  IconSettings,
  IconHelpCircle,
  IconBrandOpenai,
  IconInfoCircle,
  IconMoon,
  IconSun,
} from "@tabler/icons-react";
import { getVersion } from "@tauri-apps/api/app";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { open } from "@tauri-apps/plugin-dialog";
import { notifications } from "@mantine/notifications";
import { Channel, invoke } from "@tauri-apps/api/core";
import { applyUpdate, type UpdateStatus } from "./updateFlow";
import { UpdateProgress } from "./UpdateProgress";
import type { Update } from "@tauri-apps/plugin-updater";
import { api } from "./api";
import type { EnvInfo } from "./api";
import type { UsageStats } from "./api";
import { syncAllWithRetry } from "./startupSync";
import ConfigPanel from "./components/ConfigPanel";
import PersistentPage from "./components/PersistentPage";
import TitleBar from "./components/TitleBar";
import { USAGE_AUTO_OPTIONS } from "./components/usageAutoOptions";
import StableRefreshButton from "./components/StableRefreshButton";
import UsageLoading from "./components/UsageLoading";
import { describeUpdateCheckError, UPDATE_CHECK_OPTIONS } from "./updateCheck";
import type { Scheme } from "./themeScheme";
import type { SystemColorScheme } from "./systemColorScheme";

const UsagePanel = lazy(() => import("./components/UsagePanel"));

const GuidePanel = lazy(() => import("./components/GuidePanel"));

const ExtensionsPanel = lazy(() => import("./components/ExtensionsPanel"));

const McpPanel = lazy(() => import("./components/mcp/McpPanel"));

const DiagnosticsPanel = lazy(() => import("./components/DiagnosticsPanel"));

const SettingsPanel = lazy(() => import("./components/SettingsPanel"));

const WorkBuddyPanel = lazy(() => import("./components/WorkBuddyPanel"));
const ChatGptPanel = lazy(() => import("./components/ChatGptPanel"));

const PluginManager = lazy(() => import("./components/PluginManager"));

const USAGE_AUTO_KEY = "cc-usage-auto-refresh";
const USAGE_AUTO_CHOICES = USAGE_AUTO_OPTIONS.map((o) => o.value);

const ICONS = { environment: IconLayoutDashboard, chatgpt: IconBrandOpenai, extensions: IconStack2, insights: IconChartLine, settings: IconSettings };
const NAV = (Object.keys(groups) as Array<keyof typeof groups>).map(id => ({ id, ...groups[id], icon: ICONS[id] }));

function BrandGlyph() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <path d="M21.4 8.8a8.8 8.8 0 1 0 0 14.4" fill="none" stroke="currentColor" strokeWidth="3.8" strokeLinecap="round" />
      <path d="M15.8 16h7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="15.8" cy="16" r="2.35" fill="#61d9e9" />
      <circle cx="15.8" cy="16" r="1.05" fill="#073e4b" />
    </svg>
  );
}

function SideNav({
  value,
  onChange,
}: {
  value: ViewId;
  onChange: (v: ViewId) => void;
}) {
  return (
    <nav className="side-nav">
      {NAV.map((it) => {
        const Icon = it.icon;
        const active = parentView(value) === it.id;
        return (
          <button key={it.id} onClick={() => onChange(it.id)} className={`side-nav-item ${active ? "active" : ""}`}>
            <span className="side-nav-icon"><Icon size={19} stroke={1.8} /></span>
            <span className="side-nav-copy"><strong>{it.label}</strong><small>{it.hint}</small></span>
            {active && <IconChevronRight size={15} />}
          </button>
        );
      })}
    </nav>
  );
}

function EnvironmentStatus({ env }: { env: EnvInfo | null }) {
  if (!env) return null;
  const subtitle = env.claude_found
    ? env.claude_detection.version
      ? `Claude Code ${env.claude_detection.version}`
      : "Claude Code 已就绪"
    : env.claude_detection.status === "unusable"
      ? "Claude CLI 无法运行"
      : "未定位到 Claude CLI";
  return (
    <div className={`env-status ${env.claude_found ? "ready" : "warning"}`}>
      {env.claude_found ? <IconCircleCheck size={17} /> : <IconAlertTriangle size={17} />}
      <div><strong>{env.claude_found ? "Claude CLI 已识别" : "Claude CLI 需处理"}</strong><span>{subtitle}</span></div>
    </div>
  );
}

function ColorSchemeControl({
  value,
  onChange,
}: {
  value: SystemColorScheme;
  onChange: (value: SystemColorScheme) => void;
}) {
  return (
    <div className="header-color-scheme" role="group" aria-label="界面明暗模式">
      <button type="button" aria-pressed={value === "light"} title="切换为亮色模式" onClick={() => onChange("light")}>
        <IconSun size={16} />
      </button>
      <button type="button" aria-pressed={value === "dark"} title="切换为暗色模式" onClick={() => onChange("dark")}>
        <IconMoon size={16} />
      </button>
    </div>
  );
}

export default function App({
  scheme,
  setScheme,
  colorScheme,
  followsSystemColorScheme,
  setColorScheme,
  setFollowsSystemColorScheme,
}: {
  scheme: Scheme;
  setScheme: (s: Scheme) => void;
  colorScheme: SystemColorScheme;
  followsSystemColorScheme: boolean;
  setColorScheme: (value: SystemColorScheme) => void;
  setFollowsSystemColorScheme: (follow: boolean) => void;
}) {
  const [env, setEnv] = useState<EnvInfo | null>(null);
  const [err, setErr] = useState("");
  const [view, setView] = useState<ViewId>(initialView);
  const parent = parentView(view);
  const pages = parent === "extensions" || parent === "settings" ? subpages[parent] : null;
  useEffect(() => {
    if (view !== "guide") browserStorage.setItem(VIEW_KEY, view);
  }, [view]);
  const installing = useRef(false);
  const checking = useRef(false);
  const [updating, setUpdating] = useState<{ version: string; status: UpdateStatus } | null>(null);
  const [appVersion, setAppVersion] = useState("");
  const [usageData, setUsageData] = useState<UsageStats | null>(null);
  const [usageProfiles, setUsageProfiles] = useState<string[]>([]);
  const [usageErr, setUsageErr] = useState("");
  const [usageBusy, setUsageBusy] = useState(false);
  const [envBusy, setEnvBusy] = useState(false);
  const [configRefreshRevision, setConfigRefreshRevision] = useState(0);

  const checkUpdate = async (manual: boolean) => {
    if (installing.current || checking.current) return;
    checking.current = true;
    try {
      if (manual) {
        notifications.show({ id: "upd-check", loading: true, title: "检查更新", message: "正在检查…", autoClose: false, withCloseButton: false });
      }
      const update = await check(UPDATE_CHECK_OPTIONS);
      if (update) {
        if (manual) notifications.hide("upd-check");
        notifications.show({
          id: "upd-available",
          color: "blue",
          title: `发现新版本 v${update.version}`,
          message: env?.platform_ui.update_instruction ?? "点击下载并安装更新。安装完成后请确认 PathMux 已重新打开。",
          autoClose: false,
          onClick: () => installUpdate(update),
        });
      } else if (manual) {
        notifications.update({ id: "upd-check", loading: false, color: "teal", title: "已是最新", message: "你当前已经是最新版本。", autoClose: 2500, withCloseButton: true });
      }
    } catch (e) {
      if (!manual) return;
      const notice = describeUpdateCheckError(e);
      notifications.update({
        id: "upd-check",
        loading: false,
        color: "red",
        title: notice.title,
        message: notice.message,
        autoClose: 8000,
        withCloseButton: true,
      });
    } finally {
      checking.current = false;
    }
  };

  const installUpdate = async (update: Update) => {
    if (installing.current) return;
    installing.current = true;
    notifications.hide("upd-available");
    const report = (status: UpdateStatus) => setUpdating({ version: update.version, status });
    report({ stage: "download", received: 0 });
    try {
      const platform = env?.platform ?? (await api.environment()).platform;
      await applyUpdate(
        platform,
        async () => {
          const progress = new Channel<UpdateStatus>();
          progress.onmessage = report;
          await invoke("install_windows_update", { rid: update.rid, progress });
        },
        async () => {
          let received = 0;
          let total: number | undefined;
          await update.download((event) => {
            if (event.event === "Started") total = event.data.contentLength;
            if (event.event === "Progress") {
              received += event.data.chunkLength;
              report({ stage: "download", received, total });
            }
            if (event.event === "Finished") report({ stage: "verifying" });
          }, { timeout: 600_000 });
          report({ stage: "installing" });
          await update.install();
        },
        async () => {
          report({ stage: "restarting" });
          await relaunch();
        },
      );
    } catch (error) {
      installing.current = false;
      setUpdating(null);
      notifications.show({
        id: "upd-failure", color: "red", title: "更新未完成",
        message: String(error), autoClose: false, withCloseButton: true,
      });
      await update.close().catch(() => {});
    }
  };

  const refreshEnv = useCallback(() => {
    setEnvBusy(true);
    setErr("");
    return api.environment()
      .then(setEnv)
      .catch((e) => setErr(String(e)))
      .finally(() => setEnvBusy(false));
  }, []);
  const refreshUsageProfiles = useCallback(() => {
    return api.listProfiles()
      .then((profiles) => setUsageProfiles((profiles || []).map((profile) => profile.name)))
      .catch((e) => setUsageErr(String(e)));
  }, []);
  useEffect(() => { void refreshEnv(); }, [refreshEnv]);
  const previousView = useRef(view);
  useEffect(() => {
    if (view === "settings" && previousView.current !== view) void refreshEnv();
    if (view === "insights") void refreshUsageProfiles();
    previousView.current = view;
  }, [view, refreshEnv, refreshUsageProfiles]);

  const chooseClaudeExecutable = async () => {
    try {
      const selected = await open({
        title: "选择 Claude 可执行文件",
        directory: false,
        multiple: false,
      });
      if (!selected || Array.isArray(selected)) return;
      const detection = await api.setClaudeExecutable(selected);
      setEnv((current) => current
        ? { ...current, claude_found: detection.found, claude_detection: detection }
        : current);
      notifications.show({
        color: "teal",
        title: "Claude Code 已识别",
        message: detection.version
          ? `${detection.version} · ${detection.path || selected}`
          : detection.path || selected,
      });
    } catch (e) {
      notifications.show({
        color: "red",
        title: "所选程序不可用",
        message: String(e),
      });
    }
  };
  // 首屏显示后异步执行一次完整启动同步。后端把扩展分发、MCP 分发和旧插件迁移
  // 串成同一个后台作业，避免多个启动任务争锁；失败不阻断应用，但必须明确告知。
  // 锁竞争（升级后首启撞上未过期的孤儿锁）静默重试，不打扰用户。
  useEffect(() => {
    let alive = true;
    void syncAllWithRetry(() => api.syncAll()).then((outcome) => {
      if (!alive) return;
      // 环境页可能在后台迁移完成前已经读过一次运行状态。无论完全成功还是
      // 部分完成，都重读磁盘最终状态，不能让“扩展待迁移”的旧结果留在界面上。
      setConfigRefreshRevision((revision) => revision + 1);
      if (!outcome.ok) {
        notifications.show({
          color: "orange",
          title: "环境同步未完成",
          message: `${String(outcome.error)}。请到「设置 → 诊断与修复」查看原因。`,
          autoClose: false,
        });
      }
    });
    return () => { alive = false; };
  }, []);

  // 今日摘要与完整统计分开。快速切换页面时只接受最后一个请求。
  const [today, setToday] = useState<UsageStats | null>(null);
  const usageGeneration = useRef(0);
  const usageInFlight = useRef<"summary" | "full" | null>(null);
  const loadUsage = useCallback((silent = false, summary = false) => {
    if (usageInFlight.current === "full" || (summary && usageInFlight.current)) return;
    usageInFlight.current = summary ? "summary" : "full";
    const request = ++usageGeneration.current;
    if (!silent) setUsageBusy(true);
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    api.usageStats(summary ? Math.floor(midnight.getTime() / 1000) : undefined)
      .then(data => {
        if (request !== usageGeneration.current) return;
        setToday(data);
        if (!summary) setUsageData(data);
        setUsageErr("");
      })
      .catch(e => {
        if (request !== usageGeneration.current) return;
        if (summary) setToday(null);
        setUsageErr(String(e));
      })
      .finally(() => {
        if (request !== usageGeneration.current) return;
        usageInFlight.current = null;
        setUsageBusy(false);
      });
  }, []);
  const [usageAuto, setUsageAuto] = useState(() => {
    const v = parseInt(browserStorage.getItem(USAGE_AUTO_KEY) || "", 10);
    return USAGE_AUTO_CHOICES.includes(v) ? v : 30;
  });
  const changeUsageAuto = useCallback((sec: number) => {
    setUsageAuto(sec);
    browserStorage.setItem(USAGE_AUTO_KEY, String(sec));
  }, []);
  useEffect(() => {
    if (view !== "environment") return;
    const refresh = () => loadUsage(true, true);
    const timer = setTimeout(refresh, 100);
    const interval = setInterval(() => {
      if (!document.hidden) refresh();
    }, 60_000);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [view, loadUsage, configRefreshRevision]);
  useEffect(() => {
    if (view !== "insights") return;
    loadUsage(true);
    if (!usageAuto) return;
    const t = setInterval(() => loadUsage(true), usageAuto * 1000);
    return () => clearInterval(t);
  }, [view, usageAuto, loadUsage]);
  const startupUpdateChecked = useRef(false);
  useEffect(() => {
    if (startupUpdateChecked.current || (!env && !err)) return;
    startupUpdateChecked.current = true;
    void checkUpdate(false);
  }, [env, err]);
  useEffect(() => {
    getVersion().then(setAppVersion).catch(() => {});
  }, []);

  return (
    <div className={`app-shell platform-${env?.platform ?? "unknown"}`}>
      {/* Windows 自绘标题栏占 grid 第一行；macOS 以无按钮拖拽区承接透明原生标题栏，
          让窗口最顶部也能跟随主题。平台差异见 components/titleBarLayout。 */}
      <TitleBar platform={env?.platform} />
      {updating && <UpdateProgress {...updating} />}

      <aside className="app-sidebar">
        <div className="brand-block">
          <div className="brand-mark"><BrandGlyph /></div>
          <div className="brand-copy"><strong>PathMux</strong></div>
        </div>
        <Text className="nav-eyebrow">工作台</Text>
        <SideNav value={view} onChange={setView} />
        <div className="sidebar-spacer" />
        <button className={`sidebar-help ${view === "guide" ? "active" : ""}`} onClick={() => setView("guide")}>
          <IconHelpCircle size={17} /><span>使用帮助</span>
        </button>
        <div className="sidebar-footer">
          {/* 与上方品牌区及 tauri.conf.json 的 productName 保持一致。 */}
          <span>PathMux</span>
          <Badge variant="light" color="gray">v{appVersion || "--"}</Badge>
        </div>
      </aside>

      <main className="app-main">
        <header className="app-header">
          <div>
            <Text className="page-kicker">PathMux</Text>
            <Text className="page-title">{parent === "guide" ? "使用帮助" : groups[parent].label}</Text>
          </div>
          <div className="app-header-actions">
            <ColorSchemeControl value={colorScheme} onChange={setColorScheme} />
            {view === "environment" && <EnvironmentStatus env={env} />}
          </div>
        </header>

        {pages && <nav className="workspace-tabs" aria-label="分区导航">
          {Object.entries(pages).map(([key, label]) => <button type="button" key={key}
            aria-current={view === key ? "page" : undefined} onClick={() => setView(key as ViewId)}>{label}</button>)}
        </nav>}
        <section className="app-content">
          {err && (
            <Alert
              color="red"
              icon={<IconAlertTriangle size={16} />}
              mb="md"
              title="后端通信失败"
              style={{ flex: "0 0 auto" }}
            >
              {err}
            </Alert>
          )}
          {env && !env.claude_found && view === "environment" && (
            <Alert
              className={env.claude_detection.status === "unusable" ? "semantic-reminder" : "semantic-info"}
              color={env.claude_detection.status === "unusable" ? "yellow" : "blue"}
              icon={env.claude_detection.status === "unusable"
                ? <IconAlertTriangle size={16} />
                : <IconInfoCircle size={16} />}
              mb="md"
              title={env.claude_detection.status === "unusable"
                ? "已找到 Claude Code，但暂时无法运行"
                : "暂时没有定位到 Claude Code"}
              style={{ flex: "0 0 auto" }}
            >
              <Text size="sm">{env.claude_detection.detail}</Text>
              <Group gap="xs" mt="sm">
                <StableRefreshButton
                  size="xs"
                  color={env.claude_detection.status === "unusable" ? "yellow" : "blue"}
                  label="重新检测"
                  busyLabel="检测中…"
                  busy={envBusy}
                  onClick={() => void refreshEnv()}
                />
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => void chooseClaudeExecutable()}
                >
                  选择 Claude 程序
                </Button>
              </Group>
              <details className="claude-detection-details">
                <summary>查看检测详情</summary>
                {env.claude_detection.shellWarning && (
                  <p>终端环境：{env.claude_detection.shellWarning}</p>
                )}
                <p>已检查以下位置：</p>
                <ul>
                  {env.claude_detection.checkedPaths.slice(0, 30).map((path) => (
                    <li key={path}><code>{path}</code></li>
                  ))}
                </ul>
                {env.claude_detection.checkedPaths.length > 30 && (
                  <p>另有 {env.claude_detection.checkedPaths.length - 30} 个位置未展开。</p>
                )}
              </details>
            </Alert>
          )}
          <Box className="view-stage">
            <PersistentPage active={view === "environment"}>
              <ConfigPanel
                refreshRevision={configRefreshRevision}
                onChanged={() => {
                  void refreshEnv();
                  loadUsage(true, true);
                }}
                env={env}
                usageData={today}
              />
            </PersistentPage>
            <PersistentPage active={view === "workbuddy"}><WorkBuddyPanel active={view === "workbuddy"} /></PersistentPage>
            <PersistentPage active={view === "chatgpt"}><ChatGptPanel active={view === "chatgpt"} /></PersistentPage>
            <PersistentPage active={view === "mcp"}><McpPanel /></PersistentPage>
            <PersistentPage active={view === "extensions"}><ExtensionsPanel /></PersistentPage>
            <PersistentPage active={view === "agents"}><ExtensionsPanel kind="agents" /></PersistentPage>
            <PersistentPage active={view === "plugins"}><div className="view-scroll extensions-scroll"><PluginManager /></div></PersistentPage>
            <PersistentPage active={view === "insights"} fallback={<div className="view-scroll insights-scroll"><UsageLoading /></div>}>
              <div className="view-scroll insights-scroll">
                <UsagePanel
                  data={usageData}
                  err={usageErr}
                  busy={usageBusy}
                  configuredProfiles={usageProfiles}
                  autoSec={usageAuto}
                  onAutoChange={changeUsageAuto}
                  onRefresh={() => loadUsage()}
                />
              </div>
            </PersistentPage>
            <PersistentPage active={view === "diagnostics"}><DiagnosticsPanel /></PersistentPage>
            <PersistentPage active={view === "settings"}>
              <SettingsPanel
                env={env}
                scheme={scheme}
                setScheme={setScheme}
                followsSystemColorScheme={followsSystemColorScheme}
                setFollowsSystemColorScheme={setFollowsSystemColorScheme}
                appVersion={appVersion}
                onCheckUpdate={() => checkUpdate(true)}
                onEnvironmentChanged={() => {
                  void refreshEnv();
                  setConfigRefreshRevision(revision => revision + 1);
                }}
              />
            </PersistentPage>
            <PersistentPage active={view === "guide"}>
              <div className="view-scroll guide-scroll">
                <GuidePanel env={env} />
              </div>
            </PersistentPage>
          </Box>
        </section>
      </main>
    </div>
  );
}
