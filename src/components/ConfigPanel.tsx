import { usePageActivation, usePageActive } from "./PersistentPage";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Card,
  Stack,
  Group,
  Button,
  TextInput,
  PasswordInput,
  Select,
  Text,
  Title,
  NavLink,
  Badge,
  Code,
  Alert,
  Autocomplete,
  Modal,
  ActionIcon,
  Tooltip,
  Loader,
} from "@mantine/core";
import {
  IconPlus,
  IconTrash,
  IconDeviceFloppy,
  IconWorld,
  IconUser,
  IconInfoCircle,
  IconAlertTriangle,
  IconActivityHeartbeat,
  IconClockHour4,
  IconMessageCircle,
  IconCoins,
  IconLink,
  IconCpu,
  IconTerminal2,
  IconShieldLock,
  IconFolder,
  IconRefresh,
} from "@tabler/icons-react";
import { api } from "../api";
import { browserStorage } from "../safeStorage";
import type { EnvInfo, Profile, ModelPinWarning, ProfileRuntimeInfo, UsageStats } from "../api";
import InstanceSettingsCard from "./InstanceSettingsCard";
import StableRefreshButton from "./StableRefreshButton";
import { buildModelOptions } from "./modelOptions";
import { profileRuntimeStatus } from "./profileRuntimeStatus";

const empty: FormState = {
  name: "",
  type: "router",
  baseUrl: "",
  opusModel: "",
  sonnetModel: "",
  haikuModel: "",
};

const isCertError = (s: string) =>
  /cert|ssl|self.?signed|证书|signature/i.test(String(s));

type StatusType = "info" | "error" | "success";

interface FormState {
  name: string;
  type: Profile["type"];
  baseUrl: string;
  opusModel: string;
  sonnetModel: string;
  haikuModel: string;
}

function ConfigSectionHeading({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
      <div className="environment-section-heading">
      <div className="environment-section-icon" aria-hidden="true">{icon}</div>
      <div className="environment-section-copy">
        <strong>{title}</strong>
        <small>{description}</small>
      </div>
      {action && <div className="environment-section-action">{action}</div>}
    </div>
  );
}

export default function ConfigPanel({
  onChanged,
  env,
  usageData,
  refreshRevision = 0,
}: {
  onChanged?: () => void;
  env: EnvInfo | null;
  usageData: UsageStats | null;
  refreshRevision?: number;
}) {
  const pageActive = usePageActive();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const hiddenKey = "pathmux.hidden-environments.v1";
  const [hidden, setHidden] = useState<string[]>(() => {
    try {
      const names = JSON.parse(browserStorage.getItem(hiddenKey) || "[]");
      return Array.isArray(names) ? names.filter(n => typeof n === "string") : [];
    } catch { return []; }
  });
  const [showHidden, setShowHidden] = useState(false);
  const hiddenCount = profiles.filter(p => hidden.includes(p.name)).length;
  const setVisibility = (name: string, visible: boolean) => {
    const next = visible ? hidden.filter(n => n !== name) : [...hidden, name];
    setHidden(next);
    browserStorage.setItem(hiddenKey, JSON.stringify(next));
  };
  const [sel, setSel] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(empty);
  const [token, setToken] = useState("");
  const drafts = useRef(new Map<string | null, { form: FormState; token: string }>());
  const [probes, setProbes] = useState<Record<string, { at: number; ms: number; ok: boolean; detail: string }>>({});
  const edit = (next: FormState, key = token) => {
    drafts.current.set(sel, { form: next, token: key });
    setForm(next);
    setToken(key);
  };
  const [status, setStatus] = useState<{ type: StatusType; msg: string; for?: string }>({
    type: "info",
    msg: "",
  });
  const [busyAction, setBusyAction] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [runtime, setRuntime] = useState<ProfileRuntimeInfo[]>([]);
  // 当前选中的环境；异步探测返回后据此判断结果是否仍属于当前面板。
  const selRef = useRef<string | null>(null);
  const selectProfile = (name: string | null) => {
    selRef.current = name;
    setSel(name);
  };
  // 最近一次完整诊断的结论（含网关失败名单）：列表页不做实时探测，
  // 只消费这里的结论；单环境复测通过后本地立即摘除标记。
  const [verification, setVerification] = useState<{ at: number; problems: number; gatewayFails?: string[] } | null>(null);
  const [probeBusy, setProbeBusy] = useState("");

  // 当前连接的检测结果；切换连接后清空。
  const [detected, setDetected] = useState<string[]>([]);
  const [detectBusy, setDetectBusy] = useState(false);
  const [detectStatus, setDetectStatus] = useState<{ type: StatusType; msg: string } | null>(null);
  const detectRequest = useRef(0);
  const detectInFlight = useRef(false);

  // 连接或环境改变后，旧请求只能结束，不能更新当前表单。
  useEffect(() => {
    setDetected([]);
    setDetectBusy(false);
    setDetectStatus(null);
    detectInFlight.current = false;
    return () => { detectRequest.current += 1; };
  }, [sel, form.baseUrl, form.type, token]);

  // /model 钉死具体型号的告警（含默认 Claude __main__）
  const [pins, setPins] = useState<ModelPinWarning[]>([]);
  const [fixBusy, setFixBusy] = useState("");

  const loadPins = () => {
    api.modelPinWarnings().then((ws) => setPins(ws || [])).catch(() => {});
  };

  const loadGeneration = useRef(0);
  const load = () => {
    const generation = ++loadGeneration.current;
    const current = () => generation === loadGeneration.current;
    api.listProfiles()
      .then(ps => { if (current()) setProfiles(ps || []); })
      .catch(e => { if (current()) setStatus({ type: "error", msg: String(e) }); });
    loadPins();
    api.profileRuntimeInfo().then(info => { if (current()) setRuntime(info); }).catch(() => {});
    api.lastVerification().then(result => { if (current()) setVerification(result); }).catch(() => {});
  };
  useEffect(load, [refreshRevision]);
  usePageActivation(load);

  const pinLabel = (profile: string) =>
    profile === "__main__" ? "默认 Claude" : `环境 ${profile}`;

  const onFixPin = async (profile: string) => {
    setFixBusy(profile);
    try {
      const m = await api.fixModelPin(profile);
      setStatus({ type: "success", msg: `${pinLabel(profile)}：${m}` });
      loadPins();
    } catch (e) {
      setStatus({ type: "error", msg: String(e) });
    } finally {
      setFixBusy("");
    }
  };

  const pickProfile = (p: Profile) => {
    selectProfile(p.name);
    const draft = drafts.current.get(p.name);
    setForm(draft?.form ?? {
      name: p.name,
      type: p.type,
      baseUrl: p.baseUrl || "",
      opusModel: p.opusModel || "",
      sonnetModel: p.sonnetModel || "",
      haikuModel: p.haikuModel || "",
    });
    setToken(draft?.token ?? "");
    setDetected([]);
    // 提示条是页面级共享状态，切环境必须清掉，否则上一个环境的报错会"跟着"过来
    setStatus({ type: "info", msg: "" });
  };

  const onNew = () => {
    selectProfile(null);
    const draft = drafts.current.get(null);
    setForm(draft?.form ?? empty);
    setToken(draft?.token ?? "");
    setDetected([]);
    setStatus({ type: "info", msg: "填写名称（即命令词，如 bj）后保存。" });
  };

  const duplicate = !sel && profiles.find(p => p.name.toLowerCase() === form.name.trim().toLowerCase());
  const valid = () => {
    if (duplicate) return "同名环境已存在，请直接打开已有环境。";
    const n = form.name.trim();
    if (!n) return "请填写环境名称。";
    // 编辑已有环境：名称不可改（输入框已禁用），旧规则时代的名字放行，只校验新建
    if (sel) return null;
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(n))
      return "名称只能包含英文字母、数字、下划线、短横线（1~40 个字符）。";
    if (n.startsWith("__")) return "名称不能以 __ 开头（内部保留前缀）。";
    if (n.startsWith("-") || n.toLowerCase() === "esac") return "名称不能以短横线开头，也不能使用 esac（会影响终端入口）。";
    if (form.type === "router") {
      const url = form.baseUrl.trim();
      if (!/^https?:\/\/\S+$/i.test(url) || url.length > 2048)
        return "网关地址必须以 http:// 或 https:// 开头，且不能包含空格。";
    }
    return null;
  };

  // 检测候选只来自当前网关；已保存取值仍保留在输入框中。
  // 从未检测成功 → 预设兜底。见 modelOptions.ts
  const modelOpts = useMemo(
    () => buildModelOptions(detected),
    [detected]
  );

  const onDetect = async () => {
    if (detectInFlight.current) return;
    const baseUrl = form.baseUrl.trim();
    if (!baseUrl) {
      setDetectStatus({ type: "error", msg: "请先填写网关地址再检测。" });
      return;
    }
    const saved = profiles.find((p) => p.name === sel);
    if (sel && !token.trim() && baseUrl !== saved?.baseUrl.trim()) {
      setDetectStatus({ type: "error", msg: "网关地址已修改，请先保存更改，或填写 API Key 后检测当前地址。" });
      return;
    }
    if (!sel && !token.trim()) {
      setDetectStatus({ type: "error", msg: "新建环境需先填 API Key 才能检测模型。" });
      return;
    }
    const request = ++detectRequest.current;
    detectInFlight.current = true;
    setDetectBusy(true);
    setDetectStatus({ type: "info", msg: "正在检测当前网关模型…" });
    try {
      const list = token.trim()
        ? await api.detectModels(baseUrl, token.trim(), sel || "")
        : await api.detectModelsFor(sel!);
      if (request !== detectRequest.current) return;
      const models = [...new Set(list.map((m) => m.trim()).filter(Boolean))];
      if (!models.length) throw new Error("网关未返回可用模型，请检查地址与访问权限后重试。");
      setDetected(models);
      setDetectStatus({
        type: "success",
        msg: `检测到 ${models.length} 个可用模型。点击下方模型输入框查看候选；当前档位取值已保留。`,
      });
    } catch (e) {
      if (request === detectRequest.current) setDetectStatus({ type: "error", msg: String(e) });
    } finally {
      if (request === detectRequest.current) {
        detectInFlight.current = false;
        setDetectBusy(false);
      }
    }
  };

  const onSave = async () => {
    const v = valid();
    if (v) {
      setStatus({ type: "error", msg: v });
      return;
    }
    if (busyAction) return;
    const submitted = drafts.current.get(sel);
    setBusyAction("save");
    try {
      const profile = {
        name: form.name.trim(),
        type: form.type,
        baseUrl: form.type === "router" ? form.baseUrl.trim() : "",
        opusModel: form.opusModel.trim(),
        sonnetModel: form.sonnetModel.trim(),
        haikuModel: form.haikuModel.trim(),
      };
      const msg = await api.saveProfile(profile, token || null, sel);
      const sameDraft = drafts.current.get(sel) === submitted;
      if (sameDraft) drafts.current.delete(sel);
      setProbes(previous => {
        const next = { ...previous };
        delete next[profile.name];
        return next;
      });
      load();
      onChanged?.();
      if (selRef.current !== sel || !sameDraft) return;
      setToken("");
      setForm(profile);
      selectProfile(profile.name);
      setStatus({
        type: "success",
        msg: `已保存「${profile.name}」。${msg} 之后在新终端里运行：claude ${profile.name}`,
      });
    } catch (e) {
      if (selRef.current !== sel) return;
      const m = String(e);
      setStatus({
        type: "error",
        msg: isCertError(m)
          ? "保存出错，疑似证书问题。可到「设置 → CA 证书」导入证书后重试。原始错误：" + m
          : m,
      });
    } finally {
      setBusyAction("");
    }
  };

  const onDelete = async () => {
    if (!sel) {
      setStatus({ type: "error", msg: "请先在左侧选中一个环境。" });
      return;
    }
    setBusyAction("delete");
    try {
      const msg = await api.deleteProfile(sel);
      drafts.current.delete(sel);
      setVisibility(sel, true);
      setDeleteOpen(false);
      onChanged?.();
      load();
      if (selRef.current !== sel) return;
      onNew();
      setStatus({ type: "success", msg: `${msg} 已更新终端集成，重开终端生效。` });
    } catch (e) {
      if (selRef.current === sel) setStatus({ type: "error", msg: String(e) });
    } finally {
      setBusyAction("");
    }
  };

  const selProfile = profiles.find((p) => p.name === sel);
  const selRuntime = runtime.find((item) => item.name === sel);
  const isRouter = form.type === "router";
  const launchCommand = `claude ${sel || form.name.trim() || "<名称>"}`;

  const usageToday = useMemo(() => {
    const today = new Date().toLocaleDateString("en-CA");
    const totals = new Map<string, { requests: number; tokens: number }>();
    for (const row of usageData?.daily ?? []) {
      if (row.datetime.length < 13 || new Date(`${row.datetime}:00:00Z`).toLocaleDateString("en-CA") !== today) continue;
      const entry = totals.get(row.profile) ?? { requests: 0, tokens: 0 };
      entry.requests += row.requests;
      entry.tokens += row.input + row.output + row.cacheRead + row.cacheCreate;
      totals.set(row.profile, entry);
    }
    return totals;
  }, [usageData]);
  const selectedUsage = usageToday.get(sel ?? "") ?? { requests: 0, tokens: 0 };
  const mainUsage = usageToday.get("__main__") ?? { requests: 0, tokens: 0 };
  const fmtNumber = (value: number) => value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}M` : value >= 1_000 ? `${(value / 1_000).toFixed(1)}K` : String(value);
  const formatLastUsed = (seconds?: number) => {
    if (!seconds) return "尚未使用";
    const delta = Math.max(0, Date.now() - seconds * 1000);
    if (delta < 60_000) return "刚刚";
    if (delta < 3_600_000) return `${Math.floor(delta / 60_000)} 分钟前`;
    if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)} 小时前`;
    return `${Math.floor(delta / 86_400_000)} 天前`;
  };
  const statusForProfile = (profile: Profile) => {
    const info = runtime.find((item) => item.name === profile.name);
    const probe = probes[profile.name];
    const local = probe && probe.at >= (verification?.at ?? 0) ? probe : undefined;
    const gatewayDown = local ? !local.ok : !!verification?.gatewayFails?.includes(profile.name);
    const status = profileRuntimeStatus(profile, info, !!env?.claude_found, gatewayDown);
    if (status.gatewayDown) {
      return { ...status, label: local ? "网关未连通" : "网关未连通（上次诊断）" };
    }
    if (local?.ok && profile.type === "router" && status.healthy) return { ...status, label: "网关已连通", shortLabel: "已连通" };
    return status;
  };

  // 网关不通是「环境当前不可用」，与本地配置未就绪（橙）区分：直接红。
  const healthClass = (profile: Profile) => {
    const status = statusForProfile(profile);
    return status.gatewayDown ? "bad" : status.healthy ? "ok" : "warn";
  };

  // 单环境网关复测：与诊断页同一套判定；结论由后端写回最近验证记录
  const onProbeGateway = async (name: string) => {
    setProbeBusy(name);
    const start = performance.now();
    const record = (ok: boolean, detail: string) => {
      const sample = { at: Math.floor(Date.now() / 1000), ms: Math.round(performance.now() - start), ok, detail };
      setProbes(previous => ({ ...previous, [name]: sample }));
      if (selRef.current === name) setStatus({ type: ok ? "success" : "error", msg: `环境 ${name}：${detail}`, for: name });
    };
    try {
      record(true, await api.probeGateway(name));
    } catch (error) {
      record(false, String(error));
    } finally {
      // 只清自己那次探测的忙碌状态，避免旧环境的结果把新环境的 loading 清掉。
      setProbeBusy((current) => (current === name ? "" : current));
    }
  };

  return (
    <div className="config-panel">
      <Modal
        opened={pageActive && (deleteOpen)}
        onClose={() => setDeleteOpen(false)}
        title={`彻底删除环境${sel ? `「${sel}」` : ""}`}
        centered
      >
        <Stack gap="md">
          <Alert color="orange" icon={<IconAlertTriangle size={16} />}>
            此操作不可恢复，将清除该环境的配置、API Key、登录态、项目记录、历史用量数据、终端命令和同步记录。
          </Alert>
          <Button
            color="red"
            leftSection={<IconTrash size={16} />}
            onClick={onDelete}
            loading={busyAction === "delete"}
          >
            确认彻底删除
          </Button>
          <Button variant="subtle" color="gray" onClick={() => setDeleteOpen(false)}>
            取消
          </Button>
        </Stack>
      </Modal>
      {/* 模型映射被绕过的告警：/model 钉死了具体型号 */}
      {pins.length > 0 && (
        <Alert
          color="orange"
          variant="light"
          icon={<IconAlertTriangle size={16} />}
          title="模型设置存在冲突"
          style={{ flex: "0 0 auto" }}
        >
          <Stack gap={6}>
            {pins.map((w) =>
              // 决策 7.4：默认 Claude **只读告警，不给「一键恢复」**。
              // 应用可以发现风险并说明原因，但不替用户改写他自己那份配置。
              w.profile === "__main__" ? (
                <Stack key={w.profile} gap={2}>
                  <Text size="sm">
                    检测到默认 Claude 配置固定使用模型 <Code>{w.model}</Code>
                    。当你从用户主目录启动网关环境时，该设置可能覆盖环境的模型映射。
                    <b>应用不会修改此配置。</b>建议从实际项目目录启动；如需调整，请在
                    Claude Code 中自行修改。
                  </Text>
                  <Text size="xs" c="dimmed">
                    配置文件：<Code>{w.settingsPath}</Code>
                  </Text>
                </Stack>
              ) : (
                <Group
                  key={w.profile}
                  gap="xs"
                  wrap="nowrap"
                  justify="space-between"
                >
                  <Text size="sm">
                    环境 <Code>{w.profile}</Code> 当前固定使用模型{" "}
                    <Code>{w.model}</Code>
                    ，因此该环境配置的 Opus、Sonnet 和 Haiku 映射不会生效。
                  </Text>
                  <Button
                    size="xs"
                    variant="light"
                    color="orange"
                    loading={fixBusy === w.profile}
                    onClick={() => onFixPin(w.profile)}
                    style={{ flexShrink: 0 }}
                  >
                    恢复档位选择
                  </Button>
                </Group>
              )
            )}
            {/* 兜底说明只在真有环境钉死时才写：默认 Claude 那条没有按钮，写它就成了误导 */}
            {pins.some((w) => w.profile !== "__main__") && (
              <Text size="xs" c="dimmed">
                恢复后会清除固定型号，重新使用环境配置的模型映射。以后通过 /model
                切换模型时，请选择 Opus、Sonnet 或 Haiku，而不是带版本号的具体型号。
              </Text>
            )}
          </Stack>
        </Alert>
      )}

      <div className="config-grid">
      {/* 左栏：环境列表，独立滚动 */}
      <div className="instances-pane">
        <Card withBorder padding="sm" radius="lg" className="instances-card">
          <Group justify="space-between" mb="sm" px={4}>
            <div>
              <Title order={5}>运行环境</Title>
              <Text size="xs" c="dimmed">选择要配置的环境</Text>
            </div>
            <Button
              size="xs"
              variant="light"
              leftSection={<IconPlus size={14} />}
              onClick={onNew}
            >
              新建
            </Button>
          </Group>
          <div className="main-account-card">
            <div className="main-account-icon"><IconUser size={16} /></div>
            {/* 默认 Claude**不是环境** —— 它是"没切环境"时的那个账户，本应用只读不写。
                原先把这里写成「默认 Claude 环境」，等于把它当成了环境的一种。 */}
            <div><Text fw={650} size="sm">默认 Claude</Text></div>
            <div className="main-account-usage"><strong>{usageData ? mainUsage.requests : "—"}</strong><span>今日请求</span></div>
          </div>
          <Stack gap={4}>
            {profiles.length === 0 && (
              <Text size="sm" c="dimmed" p="xs">
                还没有环境。点「新建」创建第一个（比如 bj）。
              </Text>
            )}
            {profiles.filter(p => showHidden || !hidden.includes(p.name)).map((p) => (
              <NavLink
                key={p.name}
                active={sel === p.name}
                label={<Text fw={650} size="sm">{p.name}{hidden.includes(p.name) ? " · 已隐藏" : null}</Text>}
                description={`${p.type === "router" ? "网关环境" : "独立登录环境"} · ${statusForProfile(p).shortLabel}`}
                leftSection={
                  p.type === "router" ? (
                    <IconWorld size={16} />
                  ) : (
                    <IconUser size={16} />
                  )
                }
                rightSection={
                  pins.some((w) => w.profile === p.name) ? (
                    <IconAlertTriangle size={15} color="var(--mantine-color-orange-6)" />
                  ) : <span className={`instance-health-dot ${healthClass(p)}`} />
                }
                onClick={() => pickProfile(p)}
              />
            ))}
            {hiddenCount > 0 && (
              <Button variant="subtle" size="xs" onClick={() => setShowHidden(!showHidden)}>
                {showHidden ? "收起已隐藏环境" : `显示已隐藏环境（${hiddenCount}）`}
              </Button>
            )}
          </Stack>
        </Card>
      </div>

      {/* 右栏：环境设置表单（独立滚动） */}
      <div className="editor-pane">
        <div className="editor-scroll">
          <Card withBorder padding={0} radius="lg" className="editor-card">
          <Stack gap={0}>
            <Group justify="space-between" className="editor-toolbar" wrap="nowrap">
              <Group gap="sm" wrap="nowrap" className="environment-title-group">
                <div className="environment-title-icon">
                  {isRouter ? <IconWorld size={22} /> : <IconUser size={22} />}
                </div>
                <div className="environment-title-copy">
                  <Text size="xs" c="dimmed" fw={700}>环境配置</Text>
                  <Group gap="xs" wrap="wrap">
                    <Title order={3}>{sel ? sel : "创建新环境"}</Title>
                    <Badge variant="light" color={sel ? "blue" : "green"}>
                      {sel ? (isRouter ? "网关环境" : "独立登录") : "新环境"}
                    </Badge>
                  </Group>
                </div>
              </Group>
              <Group gap="xs" wrap="nowrap" className="environment-editor-actions">
                {sel && <Button variant="subtle" size="xs" disabled={!!busyAction} onClick={() => {
                  const visible = hidden.includes(sel);
                  setVisibility(sel, visible);
                  if (!visible) {
                    onNew();
                    setStatus({ type: "info", msg: `已在列表中隐藏「${sel}」。配置和历史已保留，命令仍可用。` });
                  }
                }}>{hidden.includes(sel) ? "取消隐藏" : "隐藏环境"}</Button>}
                <Button
                  size="xs"
                  leftSection={<IconDeviceFloppy size={15} />}
                  onClick={onSave}
                  disabled={!!busyAction}
                  loading={busyAction === "save"}
                >
                  保存更改
                </Button>
              </Group>
            </Group>

            <div className="environment-editor-content">

            {duplicate && <Button variant="light" onClick={() => pickProfile(duplicate)}>打开已有环境 {duplicate.name}</Button>}
            {drafts.current.has(sel) && <Group gap="xs"><Text size="xs" c="dimmed">有未保存的修改，仅暂存在当前窗口</Text>
              <Button variant="subtle" size="compact-xs" disabled={!!busyAction} onClick={() => {
                drafts.current.delete(sel);
                if (selProfile) pickProfile(selProfile); else onNew();
              }}>放弃修改</Button></Group>}
            {status.msg && (!status.for || status.for === sel) && (
              <Alert
                variant="light"
                color={status.type === "error" ? "red" : status.type === "success" ? "teal" : "blue"}
                icon={<IconInfoCircle size={16} />}
              >
                {status.msg}
              </Alert>
            )}

            {sel && selProfile && (
              <div className="instance-overview">
                <div className="environment-stat">
                  <div className="environment-stat-icon"><IconActivityHeartbeat size={17} /></div>
                  <div className="environment-stat-copy">
                    <span>配置与连接</span>
                    <strong className={`status-${healthClass(selProfile)}`}>{statusForProfile(selProfile).label}</strong>
                  </div>
                  {isRouter && (
                    <Tooltip label={drafts.current.has(sel) ? "先保存或放弃修改，再检测已保存的配置" : "检测当前环境"} position="top" withArrow>
                      <ActionIcon
                        className="environment-status-probe"
                        variant="subtle"
                        radius="xl"
                        size={32}
                        aria-label="检测当前环境"
                        aria-busy={probeBusy === selProfile.name}
                        disabled={!!probeBusy || !!busyAction || drafts.current.has(sel)}
                        onClick={() => { void onProbeGateway(selProfile.name); }}
                      >
                        {probeBusy === selProfile.name
                          ? <Loader size={14} />
                          : <IconRefresh size={15} />}
                      </ActionIcon>
                    </Tooltip>
                  )}
                </div>
                <div className="environment-stat">
                  <div className="environment-stat-icon"><IconClockHour4 size={17} /></div>
                  <div className="environment-stat-copy"><span>最近使用</span><strong>{formatLastUsed(selRuntime?.lastUsed)}</strong></div>
                </div>
                <div className="environment-stat">
                  <div className="environment-stat-icon"><IconMessageCircle size={17} /></div>
                  <div className="environment-stat-copy"><span>今日请求</span><strong>{usageData ? selectedUsage.requests : "—"}</strong></div>
                </div>
                <div className="environment-stat">
                  <div className="environment-stat-icon"><IconCoins size={17} /></div>
                  <div className="environment-stat-copy"><span>今日 Token</span><strong>{usageData ? fmtNumber(selectedUsage.tokens) : "—"}</strong></div>
                </div>
              </div>
            )}

            {sel && isRouter && probes[sel] && <Text size="xs" c="dimmed">
              最近手动检测 · {new Date(probes[sel].at * 1000).toLocaleString()} · 耗时 {probes[sel].ms} ms · {probes[sel].detail}
            </Text>}
            {selRuntime && (
              <div className="environment-runtime-card">
                <div className="environment-runtime-path">
                  <IconFolder size={17} />
                  <div><span>配置目录</span><Code>{selRuntime.configDir}</Code></div>
                </div>
                <div className="environment-runtime-badges">
                  <Badge size="sm" variant="light" color={selRuntime.settingsExists ? "teal" : "gray"}>{selRuntime.settingsExists ? "配置已生成" : "等待首次启动"}</Badge>
                  <Badge size="sm" variant="light" color={selProfile?.type === "router" ? (selProfile.hasToken ? "teal" : "orange") : (selRuntime.authenticated ? "teal" : "orange")}>
                    {selProfile?.type === "router" ? (selProfile.hasToken ? "凭证已保存" : "缺少凭证") : (selRuntime.authenticated ? "账户已登录" : "等待登录")}
                  </Badge>
                  <Badge size="sm" variant="light" color={selRuntime.sharedDirsOk ? "cyan" : "orange"}>{selRuntime.sharedDirsOk ? "扩展结构正常" : "扩展待迁移"}</Badge>
                  {selProfile?.type === "router" && <Badge size="sm" variant="light" color="blue">{[selProfile.opusModel, selProfile.sonnetModel, selProfile.haikuModel].filter(Boolean).length}/3 模型映射</Badge>}
                </div>
              </div>
            )}

            <section className="environment-config-section">
              <ConfigSectionHeading icon={<IconLink size={18} />} title="连接信息" description="环境身份与访问凭证" />
              <div className="environment-field-grid">
                <TextInput
                  label="环境名称 = 你要输入的命令词"
                  description={
                    sel
                      ? "命令名称创建后固定。删除环境会清除该环境的历史数据。"
                      : "例如 bj，之后在终端运行 claude bj。创建后名称不可修改。"
                  }
                  placeholder="bj"
                  value={form.name}
                  onChange={(e) => edit({ ...form, name: e.currentTarget.value })}
                  readOnly={!!sel}
                  disabled={!!sel}
                />
                <Select
                  label="环境类型"
                  description="选择通过网关接入，或使用独立 Claude 登录。"
                  data={[
                    { value: "router", label: "网关环境（公司网关 / 第三方）" },
                    { value: "account", label: "独立登录环境（独立登录）" },
                  ]}
                  value={form.type}
                  onChange={(v) => edit({ ...form, type: (v || "router") as Profile["type"] })}
                  allowDeselect={false}
                />
                {isRouter && (
                  <>
                <TextInput
                  className="environment-field-wide"
                  label="ANTHROPIC_BASE_URL（公司网关地址）"
                  description="按公司网关说明填写，通常要带 /anthropic 后缀。"
                  placeholder="https://gateway.example.com:8080/anthropic"
                  value={form.baseUrl}
                  onChange={(e) =>
                    edit({ ...form, baseUrl: e.currentTarget.value })
                  }
                />
                <PasswordInput
                  className="environment-field-wide"
                  label="API Key"
                  description={
                    selProfile?.hasToken
                      ? "已保存 Key（留空＝继续用原来的，要换才重新填）。"
                      : "公司网关发给你的 Key（如 gw-sk-...）。会加密存储（mac 钥匙串 / Windows DPAPI）。"
                  }
                  placeholder="gw-sk-••••••••"
                  value={token}
                  onChange={(e) => edit(form, e.currentTarget.value)}
                />
                  </>
                )}
              </div>
            </section>

            {isRouter && (
              <section className="environment-config-section">
                <ConfigSectionHeading
                  icon={<IconCpu size={18} />}
                  title="模型映射"
                  description="将 Claude 档位匹配到网关模型"
                  action={<StableRefreshButton
                    key={sel ?? "new"}
                    size="xs"
                    iconSize={14}
                    label="检测模型"
                    busyLabel="检测中…"
                    onClick={onDetect}
                    busy={detectBusy}
                  />}
                />
                {detectStatus && (
                  <Alert
                    data-model-detection-status
                    role={detectStatus.type === "error" ? "alert" : "status"}
                    variant="light"
                    color={detectStatus.type === "error" ? "red" : detectStatus.type === "success" ? "teal" : "blue"}
                    icon={<IconInfoCircle size={16} />}
                  >
                    {detectStatus.msg}
                  </Alert>
                )}
                <div className="environment-model-grid">
                  <Autocomplete
                    label="Opus · 复杂任务"
                    placeholder="如 glm-5.2"
                    data={modelOpts}
                    value={form.opusModel}
                    onChange={(v) => edit({ ...form, opusModel: v })}
                  />
                  <Autocomplete
                    label="Sonnet · 日常默认"
                    placeholder="如 glm-5.1"
                    data={modelOpts}
                    value={form.sonnetModel}
                    onChange={(v) => edit({ ...form, sonnetModel: v })}
                  />
                  <Autocomplete
                    label="Haiku · 轻量快速"
                    placeholder="如 glm-5-turbo"
                    data={modelOpts}
                    value={form.haikuModel}
                    onChange={(v) => edit({ ...form, haikuModel: v })}
                  />
                </div>
              </section>
            )}

            <section className="environment-config-section">
              <ConfigSectionHeading icon={<IconTerminal2 size={18} />} title="自动化与命令" description="共享策略与终端调用方式" />
              <div className="environment-info-note">
                <IconInfoCircle size={17} />
                <Text size="xs">
                  Skills 与 Agents 在扩展中心逐项共享；Plugins 按环境安装；跨环境 MCP 请在
                  「MCP 服务」中选择「所有环境」。
                </Text>
              </div>
              <div className="environment-command-preview">
                <div className="environment-command-heading">
                  <IconTerminal2 size={17} />
                  <strong>启动命令</strong>
                </div>
                <div className="environment-command-line" aria-label="当前环境的启动命令">
                  <span className="environment-command-prompt" aria-hidden="true">$</span>
                  <code>{launchCommand}</code>
                  {sel && <Button variant="white" size="compact-xs" ml="auto" onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(launchCommand);
                      setStatus({ type: "success", msg: "已复制启动命令", for: sel });
                    } catch { setStatus({ type: "error", msg: "剪贴板不可用，请手动复制命令。", for: sel }); }
                  }}>复制命令</Button>}
                </div>
              </div>
            </section>

            {sel && (
              <section className="environment-config-section environment-advanced-section">
                <ConfigSectionHeading icon={<IconShieldLock size={18} />} title="权限与高级配置" description="该环境的 settings.json" />
                <InstanceSettingsCard key={sel} name={sel} />
                <details key={`delete-${sel}`} className="environment-danger">
                  <summary>删除环境与历史数据</summary>
                  <Group justify="space-between" mt="xs">
                    <Text size="sm">只想精简列表时，可在上方选择「隐藏环境」。</Text>
                    <Button variant="light" color="red" size="xs" leftSection={<IconTrash size={15} />}
                      onClick={() => setDeleteOpen(true)} disabled={!!busyAction}>移除</Button>
                  </Group>
                </details>
              </section>
            )}

            {env?.platform_ui?.shell_reload_instruction && (
              <Text size="xs" c="dimmed" className="environment-terminal-hint">
                {env.platform_ui.shell_reload_instruction}
              </Text>
            )}
            </div>
          </Stack>
          </Card>
        </div>
      </div>
      </div>
    </div>
  );
}
