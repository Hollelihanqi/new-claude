import { useCallback, useEffect, useRef, useState } from "react";
import { browserStorage } from "../safeStorage";
import { open } from "@tauri-apps/plugin-dialog";
import { Alert, Badge, Button, Group, Modal, PasswordInput, Select, Stack, Switch, Text, TextInput, Title } from "@mantine/core";
import { IconBrandOpenai, IconCircleCheck, IconDeviceFloppy, IconFolderOpen, IconInfoCircle, IconKey, IconLoader2, IconPlayerPlay, IconPlayerStop, IconPlus, IconRefresh, IconX } from "@tabler/icons-react";
import { readPreferences, savePreferences, sortedProfiles, type InstancePreference } from "./profilePreferences";
import { api, type QuotaWindow, type ChatGptAction, type ChatGptProfile, type ChatGptState } from "../api";
import RiskConfirm from "./RiskConfirm";
import StatusModal from "./StatusModal";
import ChatGptPanelHistory from "./ChatGptPanelHistory";

const STATUS = {
  running: "窗口已打开",
  background: "后台运行",
  stopped: "已关闭",
  closing: "后台进程仍在运行",
  error: "需要处理",
};

function accountLabel(profile: ChatGptProfile): { label: string; detail: string } {
  if (profile.api?.active) return { label: "API 模式", detail: "使用此实例的 API 配置，无法通过 API Key 识别账号名与邮箱。" };
  switch (profile.account?.status) {
    case "chatgpt": {
      const name = profile.account.name?.trim();
      return name
        ? { label: `${name} · ${profile.account.email}`, detail: `本地保存的账号：${name}（${profile.account.email}）。授权是否有效以官方客户端为准。` }
        : { label: profile.account.email, detail: `本地保存的账号：${profile.account.email}。授权是否有效以官方客户端为准。` };
    }
    case "apiKey": return { label: "API Key 登录", detail: "官方客户端保存了 API Key，无法据此识别账号名与邮箱。" };
    case "signedOut": return { label: "未登录", detail: "点击「启动」，在官方窗口完成账号登录后刷新。" };
    default: return { label: "账号暂不可读取", detail: "请在官方窗口确认账号，再点击「刷新」。" };
  }
}

const DELETE_BLOCKED: Partial<Record<ChatGptProfile["status"], string>> = {
  running: "实例窗口仍在运行，暂时不能删除。请先点击「关闭」，完全退出后再删除。",
  background: "实例仍在后台运行，暂时不能删除。请先点击「关闭」，完全退出后再删除。",
  closing: "后台进程尚未退出，暂时不能删除。请点击「清理后台进程」，退出完成后再删除。",
  error: "实例状态异常，暂时不能删除。请先点击「刷新」，按错误提示处理后再删除。",
};

function Quota({id}: {id:string}) {
  const [pending,setPending] = useState(false);
  const [data,setData] = useState<{at:number; windows:QuotaWindow[]} | null>(null);
  const [error,setError] = useState("");
  const check = async () => {
    setPending(true); setError(""); setData(null);
    try { const windows = await api.chatGptQuota(id); setData({ at:Date.now(), windows }); }
    catch(e) { setError(String(e)); }
    finally { setPending(false); }
  };
  return <div className="quota-summary">
    <Button variant="subtle" size="compact-xs" disabled={pending} onClick={check}>{pending ? "查询中…" : "查询 Codex 额度"}</Button>
    {error && <Text size="xs" c="orange">{error}</Text>}
    {data && <><Text size="xs" c="dimmed">查询于 {new Date(data.at).toLocaleString()}</Text>
      {data.windows.map((w,i) => <Text size="xs" key={i}>
        {w.minutes ? w.minutes % 1440 === 0 ? `${w.minutes/1440} 天` : w.minutes % 60 === 0 ? `${w.minutes/60} 小时` : `${w.minutes} 分钟` : "Codex"} · {w.resetsAt && w.resetsAt * 1000 <= Date.now() ? "已到重置时间，请重新查询" : `剩余 ${Number(w.remaining.toFixed(1))}%${w.resetsAt ? " · " + new Date(w.resetsAt * 1000).toLocaleString() + " 重置" : ""}`}
      </Text>)}
    </>}
  </div>;
}

export default function ChatGptPanel({ active = true }: { active?: boolean }) {
  const [state, setState] = useState<ChatGptState | null>(null);
  const [pendingActions, setPendingActions] = useState<string[]>([]);
  const pendingActionsRef = useRef(new Set<string>());
  const operationTail = useRef<Promise<void>>(Promise.resolve());
  const operationCount = useRef(0);
  const stateGeneration = useRef(0);
  const diagnosticGeneration = useRef(new Map<string, number>());
  const diagnosticTasks = useRef(new Map<string, Promise<{ healthy: boolean; details: string[] }>>());
  const alive = useRef(true);
  const [message, setMessage] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<Record<string, { pending: boolean; healthy: boolean; details: string[]; error: string | null }>>({});
  const [diagnosticDetailsId, setDiagnosticDetailsId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<ChatGptProfile | null>(null);
  const [apiConfigId, setApiConfigId] = useState<string | null>(null);
  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [apiModel, setApiModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiModels, setApiModels] = useState<{ id: string; name: string }[]>([]);
  const [apiModelsLoading, setApiModelsLoading] = useState(false);
  const [apiModelsError, setApiModelsError] = useState<string | null>(null);
  const [apiManualModel, setApiManualModel] = useState(false);
  const [apiRefreshSequence, setApiRefreshSequence] = useState(0);
  const apiDiscoveryGeneration = useRef(0);
  const apiSavedProfile = state?.profiles.find(profile => profile.id === apiConfigId);
  const apiSavedBaseUrl = apiSavedProfile?.api?.baseUrl;
  const apiHasSavedKey = apiSavedProfile?.api?.hasKey;
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyVisited, setHistoryVisited] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (historyOpen) historyRef.current?.scrollIntoView({ block: "start" });
  }, [historyOpen]);
  const [unfinished, setUnfinished] = useState<string[]>([]);
  const [preferences, setPreferences] = useState(readPreferences);
  const sortKey = "pathmux.instance-sort";
  const [sort, setSort] = useState(() => {
    const saved = browserStorage.getItem(sortKey);
    return saved === "name" || saved === "running" ? saved : "created";
  });
  const changePreference = (id: string, patch: InstancePreference | null) => {
    setPreferences(current => {
      const next = { ...current };
      if (patch) next[id] = { ...next[id], ...patch };
      else delete next[id];
      return next;
    });
  };
  useEffect(() => { savePreferences(preferences); }, [preferences]);
  useEffect(() => {
    if (!active || historyOpen) return;
    let ignore = false;
    api.chatGptUnfinishedTargets().then(ids => { if (!ignore) setUnfinished(ids); })
      .catch(() => { if (!ignore) setMessage("无法读取未完成的复制任务，请在接续工作中检查目标队列。"); });
    return () => { ignore = true; };
  }, [active, historyOpen]);
  const [copySource, setCopySource] = useState<string | null>(null);
  const [initialCopy, setInitialCopy] = useState<{ source: string | null; target: string } | null>(null);

  useEffect(() => { alive.current = true; return () => { alive.current = false; stateGeneration.current++; diagnosticGeneration.current.clear(); }; }, []);
  const refresh = useCallback(async () => {
    const generation = ++stateGeneration.current;
    try {
      const next = await api.chatGptState();
      if (alive.current && generation === stateGeneration.current) setState(next);
    } catch (error) {
      if (alive.current && generation === stateGeneration.current) setMessage(String(error));
    }
  }, []);
  useEffect(() => {
    if (!active) return;
    void refresh();
    const timer = setInterval(() => { if (operationCount.current === 0) void refresh(); }, 15000);
    return () => clearInterval(timer);
  }, [active, refresh]);

  const coordinate = useCallback(async <T,>(operation: () => Promise<T>): Promise<T> => {
    const previous = operationTail.current;
    let release!: () => void;
    operationTail.current = new Promise<void>(resolve => { release = resolve; });
    operationCount.current++;
    await previous;
    try { return await operation(); }
    finally { operationCount.current--; release(); }
  }, []);
  const run = async (label: string, operation: () => Promise<void>) => {
    if (pendingActionsRef.current.has(label)) return;
    pendingActionsRef.current.add(label);
    setPendingActions([...pendingActionsRef.current]);
    await coordinate(async () => {
      stateGeneration.current++;
      setMessage(null);
      try { await operation(); }
      catch (error) { if (alive.current) setMessage(String(error)); }
      finally {
        pendingActionsRef.current.delete(label);
        if (alive.current) { setPendingActions([...pendingActionsRef.current]); void refresh(); }
      }
    });
  };
  const pending = (label: string) => pendingActions.includes(label);

  const action = (p: ChatGptProfile, kind: ChatGptAction) => run(`${kind}:${p.id}`, async () => {
    const next = await api.chatGptProfileAction(p.id, kind);
    if (!alive.current) return;
    setState(next);
    diagnosticGeneration.current.set(p.id, (diagnosticGeneration.current.get(p.id) ?? 0) + 1);
    setDiagnostics(current => { const next = { ...current }; delete next[p.id]; return next; });
    if (kind === "delete") { setDeleting(null); changePreference(p.id, null); }
  });

  const diagnose = async (p: ChatGptProfile) => {
    if (diagnosticTasks.current.has(p.id)) return;
    const generation = (diagnosticGeneration.current.get(p.id) ?? 0) + 1;
    diagnosticGeneration.current.set(p.id, generation);
    setDiagnostics(current => ({ ...current, [p.id]: { pending: true, healthy: false, details: [], error: null } }));
    const task = coordinate(() => api.chatGptDiagnose(p.id));
    diagnosticTasks.current.set(p.id, task);
    try {
      const result = await task;
      if (alive.current && generation === diagnosticGeneration.current.get(p.id)) setDiagnostics(current => ({ ...current, [p.id]: { pending: false, healthy: result.healthy, details: result.details, error: null } }));
    } catch (error) {
      if (alive.current && generation === diagnosticGeneration.current.get(p.id)) setDiagnostics(current => ({ ...current, [p.id]: { pending: false, healthy: false, details: [], error: String(error) } }));
    } finally {
      if (diagnosticTasks.current.get(p.id) === task) diagnosticTasks.current.delete(p.id);
    }
  };
  useEffect(() => {
    if (!active || !state) return;
    for (const profile of state.profiles) {
      if (profile.status === "stopped" && !diagnostics[profile.id] && !diagnosticTasks.current.has(profile.id)) void diagnose(profile);
    }
  }, [active, state, diagnostics]);

  const manualRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try { await operationTail.current; await refresh(); }
    finally { if (alive.current) setRefreshing(false); }
  };

  const pick = () => run("pick", async () => {
    if (!state) return;
    const path = await open({ title: state.pickerTitle, multiple: false, filters: [{ name: "ChatGPT", extensions: state.pickerExtensions }] });
    if (typeof path === "string") { const next = await api.chatGptSetInstallation(path); if (alive.current) setState(next); }
  });

  const openPrimary = () => run("open-primary", () => api.chatGptOpenPrimary());

  const save = () => run("save", async () => {
    if (!creating || !name.trim()) return;
    const next = await api.chatGptCreateProfile(name.trim());
    if (alive.current) {
      const added = next.profiles.find(p => !state?.profiles.some(old => old.id === p.id));
      if (added && copySource) { setInitialCopy({ source: copySource, target: added.id }); setHistoryVisited(true); setHistoryOpen(true); }
      setState(next); setCreating(false); setName(""); setCopySource(null);
    }
  });

  const openApiConfig = (profile: ChatGptProfile) => {
    setApiConfigId(profile.id);
    setApiBaseUrl(profile.api?.baseUrl || "https://api.openai.com/v1");
    setApiModel(profile.api?.model || "");
    setApiModels(profile.api?.models || []);
    setApiModelsError(null);
    setApiManualModel(false);
    setApiKey("");
  };
  const closeApiConfig = () => { apiDiscoveryGeneration.current++; setApiConfigId(null); setApiKey(""); setApiModelsLoading(false); };
  useEffect(() => {
    if (!active || !apiConfigId || !apiBaseUrl.trim()) return;
    if (!apiKey.trim() && (!apiHasSavedKey || apiSavedBaseUrl !== apiBaseUrl.trim().replace(/\/$/, ""))) return;
    const generation = ++apiDiscoveryGeneration.current;
    const timer = setTimeout(async () => {
      setApiModelsLoading(true);
      setApiModelsError(null);
      try {
        const models = await api.chatGptDiscoverApiModels(apiConfigId, apiBaseUrl, apiKey);
        if (!alive.current || generation !== apiDiscoveryGeneration.current) return;
        setApiModels(models);
        setApiManualModel(false);
        setApiModel(current => models.some(model => model.id === current) ? current : models[0]?.id || "");
      } catch (error) {
        if (!alive.current || generation !== apiDiscoveryGeneration.current) return;
        setApiModels([]);
        setApiModelsError(String(error));
      } finally {
        if (alive.current && generation === apiDiscoveryGeneration.current) setApiModelsLoading(false);
      }
    }, 650);
    return () => { clearTimeout(timer); apiDiscoveryGeneration.current++; };
  }, [active, apiConfigId, apiBaseUrl, apiKey, apiSavedBaseUrl, apiHasSavedKey, apiRefreshSequence]);
  const saveApiConfig = () => {
    if (!apiConfigId) return;
    void run(`api:${apiConfigId}`, async () => {
      const next = await api.chatGptSaveApiConfig(apiConfigId, apiBaseUrl, apiModel, apiKey, apiManualModel);
      if (alive.current) {
        diagnosticGeneration.current.set(apiConfigId, (diagnosticGeneration.current.get(apiConfigId) ?? 0) + 1);
        setDiagnostics(current => { const updated = { ...current }; delete updated[apiConfigId]; return updated; });
        setState(next); closeApiConfig();
      }
    });
  };
  const useAccountLogin = () => {
    if (!apiConfigId) return;
    void run(`api:${apiConfigId}`, async () => {
      const next = await api.chatGptUseAccountLogin(apiConfigId);
      if (alive.current) {
        diagnosticGeneration.current.set(apiConfigId, (diagnosticGeneration.current.get(apiConfigId) ?? 0) + 1);
        setDiagnostics(current => { const updated = { ...current }; delete updated[apiConfigId]; return updated; });
        setState(next); closeApiConfig();
      }
    });
  };

  const setCompatibility = (profile: ChatGptProfile, enabled: boolean) => {
    void run(`compatibility:${profile.id}`, async () => {
      const next = await api.chatGptSetApiCompatibility(profile.id, enabled);
      if (alive.current) setState(next);
    });
  };

  const profiles = sortedProfiles(state?.profiles ?? [], preferences, sort);
  const deleteBlockReason = (profile: ChatGptProfile) =>
    pendingActions.some(label => label.endsWith(`:${profile.id}`) && label !== `delete:${profile.id}`)
      ? "实例正在执行操作，暂时不能删除。请等待操作完成后再删除。"
      : DELETE_BLOCKED[profile.status];
  const deletingProfile = profiles.find(profile => profile.id === deleting?.id);
  const deletionBlock = deletingProfile ? deleteBlockReason(deletingProfile) : "实例状态已变化，请关闭确认框后刷新。";

  return <div className="view-scroll chatgpt-scroll"><Stack className={`chatgpt-page${state && profiles.length === 0 ? " chatgpt-page-empty" : ""}`} gap="md">
    <section className="chatgpt-console" aria-label="ChatGPT 客户端">
      <div className="chatgpt-console-top">
        <div className="chatgpt-client-identity">
          <span className="chatgpt-client-icon"><IconBrandOpenai size={24} /></span>
          <div className="chatgpt-client-copy">
            <Group gap="xs"><Text fw={700}>{state?.installation ? `ChatGPT ${state.installation.version}` : "官方 ChatGPT 客户端"}</Text><Badge size="sm" variant="light" color={state?.installation?.compatible ? "teal" : "orange"}>{state?.installation?.compatible ? "已连接" : "待检查"}</Badge></Group>
            {!state?.installation && <Text size="xs" c="dimmed">{state?.installationIssue ?? "正在检测客户端…"}</Text>}
            {state?.installation && !state.installation.compatible && <Text size="xs" c="red">{state.installation.detail}</Text>}
          </div>
        </div>
        <Group gap="xs" className="chatgpt-console-actions">
          {state?.installation && <Button variant="subtle" leftSection={pending("open-primary") ? <IconLoader2 size={16} className="chatgpt-button-spinner" /> : <IconBrandOpenai size={16} />} aria-busy={pending("open-primary")} onClick={() => void openPrimary()}>打开主 ChatGPT</Button>}
          <Button variant="subtle" leftSection={pending("pick") ? <IconLoader2 size={16} className="chatgpt-button-spinner" /> : <IconFolderOpen size={16} />} aria-busy={pending("pick")} onClick={() => void pick()}>选择客户端</Button>
          <Button variant="subtle" leftSection={<IconRefresh size={16} className={refreshing ? "chatgpt-button-spinner" : undefined} />} aria-busy={refreshing} onClick={() => void manualRefresh()}>刷新</Button>
          {profiles.length > 0 && <Button leftSection={<IconPlus size={16} />} onClick={() => { setCreating(true); setName(""); }}>创建实例</Button>}
        </Group>
      </div>
      {state && profiles.length === 0 && <div className="chatgpt-onboarding">
        <div className="chatgpt-onboarding-art" aria-hidden="true"><span><IconBrandOpenai size={28} /></span><span><IconBrandOpenai size={28} /></span></div>
        <Title order={3}>让不同登录，各自独立</Title>
        <Text size="sm" c="dimmed">创建独立实例后，可在官方窗口选择 ChatGPT 账号或 API Key 登录。</Text>
        <Button size="md" leftSection={<IconPlus size={18} />} onClick={() => { setCreating(true); setName(""); }}>创建第一个实例</Button>
      </div>}
    </section>

    {state && profiles.length > 0 && <section className="chatgpt-profile-section" aria-label="独立实例">
      <Group justify="space-between">
        <Title order={4}>独立实例 · {profiles.length}</Title>
        <Group gap="xs">
          <Select size="xs" w={120} aria-label="实例排序" value={sort} allowDeselect={false}
            onChange={v => {
              if (v) {
                setSort(v);
                browserStorage.setItem(sortKey, v);
              }
            }} data={[{value:"created",label:"创建顺序"},{value:"name",label:"按名称"},{value:"running",label:"运行优先"}]} />
          <Button size="xs" variant="light" aria-expanded={historyOpen} disabled={historyBusy} onClick={() => {
            setHistoryVisited(true); setHistoryOpen(!historyOpen);
          }}>{historyOpen ? "收起接续" : "接续工作"}</Button>
        </Group>
      </Group>
      {!historyOpen && unfinished.some(id => profiles.some(p => p.id === id)) && <Alert color="orange">
        有未完成的复制任务。{profiles.filter(p => unfinished.includes(p.id)).map(p => <Button key={p.id} size="compact-xs" variant="subtle" onClick={() => {
          setInitialCopy({source:null, target:p.id}); setHistoryVisited(true); setHistoryOpen(true);
        }}>查看 {p.name} 队列</Button>)}
      </Alert>}
      <Text size="xs" c="dimmed" className="chatgpt-login-hint">账号登录：启动实例，在官方窗口选择账号登录；完成后点击「刷新」查看账号名与邮箱。API 模式需先关闭实例，在「API 配置」中切回账号登录。</Text>
      <div className="chatgpt-profile-list">
      {profiles.map((p) => { const diagnostic = diagnostics[p.id]; const tone = p.status === "stopped" ? !diagnostic || diagnostic.pending ? "checking" : diagnostic.healthy ? "healthy" : "warning" : p.status; return <div key={p.id} className="chatgpt-profile" data-profile-tone={tone}>
        <div className="chatgpt-profile-top">
          <div className="chatgpt-profile-main">
            <span className="chatgpt-profile-icon"><IconBrandOpenai size={23} /></span>
            <div className="chatgpt-profile-copy">
              <div className="chatgpt-profile-heading">
                <Text fw={700} className="chatgpt-profile-name">{p.name}</Text>
                {preferences[p.id]?.pinned && <Badge size="xs">置顶</Badge>}
                <Text size="xs" c="dimmed" className="chatgpt-profile-account" title={accountLabel(p).detail}>{accountLabel(p).label}</Text>
              </div>
              {preferences[p.id]?.note && <Text size="xs" lineClamp={2}>{preferences[p.id].note}</Text>}
              {p.api && <Text size="xs" c="dimmed" className="chatgpt-profile-api-mode">{p.api.active ? `API · ${p.api.model}` : "账号登录 · API 配置已保存"}</Text>}
            </div>
          </div>
          <div className="chatgpt-profile-health">
            {p.status === "background" && <span className="chatgpt-health-label">后台运行 · 窗口未显示</span>}
            {p.status === "stopped" && (!diagnostic || diagnostic.pending ? <span className="chatgpt-health-label chatgpt-health-pending"><IconLoader2 size={14} className="chatgpt-button-spinner" />检查中</span> : diagnostic.healthy ? <span className="chatgpt-health-label chatgpt-health-ok"><IconCircleCheck size={14} />正常</span> : <Button size="compact-xs" variant="subtle" color="orange" leftSection={<IconInfoCircle size={15} />} onClick={() => setDiagnosticDetailsId(p.id)}>{diagnostic.details.some(line => line.includes("客户端未返回已登录账号")) ? "待登录" : "需处理"}</Button>)}
          </div>
        </div>
        <div className={`chatgpt-runtime-status chatgpt-runtime-${p.status}${p.status === "stopped" ? ` chatgpt-runtime-${tone}` : ""}`} aria-label={`实例状态：${STATUS[p.status]}`}>
          <span className="chatgpt-runtime-line" aria-hidden="true" />
        </div>
        <div className="chatgpt-profile-actions">
            <Button className="chatgpt-profile-action" size="sm" variant="light" leftSection={pending(`launch:${p.id}`) || pending(`focus:${p.id}`) ? <IconLoader2 size={15} className="chatgpt-button-spinner" /> : <IconPlayerPlay size={15} />}
              aria-busy={pending(`launch:${p.id}`) || pending(`focus:${p.id}`)}
              disabled={p.status === "error" || p.status === "closing" || (p.status === "stopped" && !state.installation?.compatible)}
              onClick={() => void action(p, p.status === "running" || p.status === "background" ? "focus" : "launch")}>{p.status === "running" || p.status === "background" ? "打开窗口" : "启动"}</Button>
            <Button className="chatgpt-profile-action" size="sm" variant="light" leftSection={<IconKey size={15} />} onClick={() => openApiConfig(p)}>API 配置</Button>
            {p.status === "closing" && <Button className="chatgpt-profile-action" size="sm" variant="light" leftSection={pending(`cleanup:${p.id}`) ? <IconLoader2 size={15} className="chatgpt-button-spinner" /> : <IconRefresh size={15} />} aria-busy={pending(`cleanup:${p.id}`)} onClick={() => void action(p, "cleanup")}>清理后台进程</Button>}
            {(p.status === "running" || p.status === "background") && <Button className="chatgpt-profile-action" size="sm" variant="light" leftSection={pending(`stop:${p.id}`) ? <IconLoader2 size={15} className="chatgpt-button-spinner" /> : <IconPlayerStop size={15} />} aria-busy={pending(`stop:${p.id}`)} disabled={pending(`stop:${p.id}`)} onClick={() => void action(p, "stop")}>{pending(`stop:${p.id}`) ? "正在关闭…" : "关闭"}</Button>}
        </div>
        {!p.api?.active && p.account?.status === "chatgpt" && <Quota id={p.id} key={p.account.email} />}
        <details className="instance-more">
          <summary>更多操作{p.api?.active && p.api.compatibilityEnabled ? " · 兼容模式已开启" : ""}</summary>
          <TextInput label="本机备注" value={preferences[p.id]?.note || ""} maxLength={60}
            onChange={e => changePreference(p.id,{note:e.currentTarget.value})} placeholder="例如：项目组，请勿填写密钥" />
          <Group gap="xs">
            <Button size="xs" variant="light" onClick={() => changePreference(p.id, {pinned:!preferences[p.id]?.pinned})}>
              {preferences[p.id]?.pinned ? "取消置顶" : "置顶"}
            </Button>
            <Button className="chatgpt-profile-action chatgpt-profile-action-danger" size="sm" variant="light" color="red" leftSection={<IconX size={15} />}
              onClick={() => setDeleting(p)}>删除</Button>
          </Group>
        {p.api?.active && <div className="chatgpt-profile-compatibility" data-enabled={p.api.compatibilityEnabled ? "true" : "false"}>
          <Switch color="teal" label="兼容模式" description={<><span>对话一直无回复时可尝试开启。开启后，此实例暂时不能上网查资料。</span><span>不懂就不要开启。</span></>}
            checked={!!p.api.compatibilityEnabled}
            disabled={p.status !== "stopped" || pending(`compatibility:${p.id}`)}
            onChange={event => setCompatibility(p, event.currentTarget.checked)} />
        </div>}
        </details>
        {p.issue && <Alert className="chatgpt-profile-issue" color="red">{p.issue}</Alert>}
      </div>; })}
      </div>
    </section>}

    {message && <div className="chatgpt-feedback" role="alert"><Text size="sm">{message}</Text><Button size="compact-xs" variant="subtle" aria-label="收起错误提示" onClick={() => setMessage(null)}><IconX size={15} /></Button></div>}
    {!state ? <div className="chatgpt-loading" role="status" aria-live="polite" aria-busy="true">
      <div className="chatgpt-loading-orbit" aria-hidden="true">
        <span className="chatgpt-loading-halo" />
        <span className="chatgpt-loading-track" />
        <span className="chatgpt-loading-core"><IconBrandOpenai size={38} stroke={1.6} /></span>
        <span className="chatgpt-loading-satellite"><i /></span>
      </div>
      <div className="chatgpt-loading-copy">
        <Text className="chatgpt-loading-title">正在准备你的 ChatGPT</Text>
        <Text className="chatgpt-loading-subtitle">正在检测客户端与实例…</Text>
      </div>
      <div className="chatgpt-loading-dots" aria-hidden="true"><i /><i /><i /></div>
      <div className="chatgpt-loading-preview" aria-hidden="true">
        {[0, 1, 2].map(index => <div className="chatgpt-loading-card" key={index}><span /><div><i /><i /></div></div>)}
      </div>
    </div> : profiles.length > 0 && historyVisited && <div hidden={!historyOpen} ref={historyRef}>
      <Group justify="space-between" mb="sm">
        <Title order={4}>接续工作</Title>
        <Button size="xs" variant="subtle" disabled={historyBusy} onClick={() => setHistoryOpen(false)}>返回实例列表</Button>
      </Group>
      <ChatGptPanelHistory onBusyChange={setHistoryBusy} state={state} active={active && historyOpen} initialCopy={initialCopy} coordinate={coordinate} />
    </div>}

    <Modal opened={active && creating} onClose={() => { if (!pending("save")) setCreating(false); }} title="创建 ChatGPT 实例" centered>
      <Stack>
        <TextInput label="实例名称" placeholder="例如：工作账号" value={name} maxLength={40} onChange={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && name.trim()) void save(); }} />
        <Select label="创建后选择本地记录（可选）" clearable value={copySource} onChange={setCopySource} data={[{ value: "default", label: "默认实例的本地 Codex 记录" }, ...profiles.map(p => ({ value: p.id, label: p.name }))]} />
        <Text size="sm" c="dimmed">在官方 ChatGPT 窗口选择账号或 API Key 登录。创建后可选择复制本地 Codex 工作记录。</Text>
        <Group justify="flex-end"><Button leftSection={pending("save") ? <IconLoader2 size={16} className="chatgpt-button-spinner" /> : <IconDeviceFloppy size={16} />} aria-busy={pending("save")} disabled={!name.trim()} onClick={() => void save()}>保存</Button></Group>
      </Stack>
    </Modal>
    <Modal opened={active && apiConfigId !== null} onClose={() => { if (!apiConfigId || !pending(`api:${apiConfigId}`)) closeApiConfig(); }} title={`${profiles.find(p => p.id === apiConfigId)?.name ?? "实例"} · API 配置`} centered>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">为这个实例设置 Responses API。保存后启动实例，即可使用 API 模式进入程序；主 ChatGPT 和其他实例不受影响。</Text>
        <TextInput label="API 基础地址" placeholder="https://api.openai.com/v1" value={apiBaseUrl} onChange={e => { setApiBaseUrl(e.currentTarget.value); setApiModels([]); setApiModel(""); setApiManualModel(false); }} />
        <PasswordInput label="API Key" placeholder={profiles.find(p => p.id === apiConfigId)?.api?.hasKey ? "已保存；留空表示继续使用" : "填写 API Key"} value={apiKey} onChange={e => { setApiKey(e.currentTarget.value); setApiModels([]); setApiModel(""); setApiManualModel(false); }} autoComplete="new-password" />
        {!apiManualModel && <Select label="默认模型" placeholder={apiModelsLoading ? "正在读取网关模型…" : "填写地址和 API Key 后自动读取"} value={apiModel || null} onChange={value => setApiModel(value || "")} data={apiModels.map(model => ({ value: model.id, label: model.name === model.id ? model.id : `${model.name} · ${model.id}` }))} searchable disabled={apiModelsLoading || apiModels.length === 0} />}
        {apiManualModel && <TextInput label="模型 ID" placeholder="填写网关支持的模型 ID" value={apiModel} onChange={e => setApiModel(e.currentTarget.value)} />}
        {apiModelsLoading && <Text size="xs" c="dimmed"><IconLoader2 size={13} className="chatgpt-button-spinner" /> 正在读取网关模型…</Text>}
        {apiModelsError && <Alert color="orange">{apiModelsError}</Alert>}
        {apiModelsError && <Button variant="subtle" size="xs" disabled={apiModelsLoading} onClick={() => setApiRefreshSequence(current => current + 1)}>重新读取模型</Button>}
        {apiModelsError && /HTTP (404|405|501)|格式无效|未返回 OpenAI|没有返回可用模型/.test(apiModelsError) && <Button variant="subtle" size="xs" onClick={() => { if (apiManualModel) setApiRefreshSequence(current => current + 1); setApiManualModel(current => !current); setApiModel(""); }}>{apiManualModel ? "返回自动读取" : "网关不提供模型列表？手动填写"}</Button>}
        {apiModels.length > 0 && <Text size="xs" c="dimmed">已读取 {apiModels.length} 个模型。保存并启用后才会写入该实例的模型目录。官方客户端的模型菜单可能需要先有 ChatGPT 账号登录记录；若菜单没有显示，可关闭实例后在这里更换默认模型。</Text>}
        <Text size="xs" c="dimmed">地址通常以 /v1 结尾。默认直连需要 Responses API；仅支持 Anthropic Messages 的网关可在保存后开启卡片上的兼容模式。若网关不提供 /models，可手动填写模型 ID。API Key 保存在该实例的本地配置中，不会显示在面板里。</Text>
        {profiles.find(p => p.id === apiConfigId)?.status !== "stopped" && <Alert color="orange">请先关闭实例，再修改登录方式。重新启动后配置才会生效。</Alert>}
        <Group justify="space-between">
          {profiles.find(p => p.id === apiConfigId)?.api?.active ? <Button variant="subtle" disabled={profiles.find(p => p.id === apiConfigId)?.status !== "stopped" || !!apiConfigId && pending(`api:${apiConfigId}`)} onClick={useAccountLogin}>切回账号登录</Button> : <span />}
          <Button leftSection={apiConfigId && pending(`api:${apiConfigId}`) ? <IconLoader2 size={16} className="chatgpt-button-spinner" /> : <IconDeviceFloppy size={16} />} aria-busy={!!apiConfigId && pending(`api:${apiConfigId}`)} disabled={!apiBaseUrl.trim() || !apiModel.trim() || apiModelsLoading || !(apiKey.trim() || profiles.find(p => p.id === apiConfigId)?.api?.hasKey) || profiles.find(p => p.id === apiConfigId)?.status !== "stopped" || !!apiConfigId && pending(`api:${apiConfigId}`)} onClick={saveApiConfig}>保存并启用 API</Button>
        </Group>
      </Stack>
    </Modal>
    <StatusModal opened={active && deleting !== null && !!deletionBlock} onClose={() => setDeleting(null)}
      variant="danger" title="暂时无法删除实例" subject={deleting?.name} description={deletionBlock} />
    <RiskConfirm opened={active && deleting !== null && !deletionBlock} level="high" title={`删除实例：${deleting?.name ?? ""}`}
      consequences={["仅可删除已关闭的实例。将移除其独立目录：登录数据、本地会话、缓存、日志及未完成的复制队列。", "外部项目文件、其他实例和默认账号的数据不会删除。", "云端账号和云端记录不会被此操作删除。删除失败时会提示残留路径。"]}
      detail={deletionBlock} disabled={!!deletionBlock}
      confirmLabel="删除实例数据" busy={!!deleting && pending(`delete:${deleting.id}`)} onCancel={() => { if (!deleting || !pending(`delete:${deleting.id}`)) setDeleting(null); }} onConfirm={() => { if (deletingProfile && !deletionBlock) void action(deletingProfile, "delete"); }} />
    <Modal opened={active && diagnosticDetailsId !== null} onClose={() => setDiagnosticDetailsId(null)} title={`${profiles.find(p => p.id === diagnosticDetailsId)?.name ?? "实例"} · 检查详情`} centered>
      <Stack gap="sm" className="chatgpt-diagnostic-modal">
        {diagnosticDetailsId && diagnostics[diagnosticDetailsId]?.error && <Text c="red" size="sm">{diagnostics[diagnosticDetailsId].error}</Text>}
        {diagnosticDetailsId && diagnostics[diagnosticDetailsId]?.details.map((line, index) => <div key={`${index}:${line}`}><span>{index < 2 ? <IconCircleCheck size={17} /> : <IconInfoCircle size={17} />}</span><Text size="sm">{line}</Text></div>)}
        <Group justify="flex-end"><Button variant="subtle" onClick={() => { const profile = profiles.find(p => p.id === diagnosticDetailsId); setDiagnosticDetailsId(null); if (profile) void diagnose(profile); }}>重新检查</Button><Button variant="default" onClick={() => setDiagnosticDetailsId(null)}>知道了</Button></Group>
      </Stack>
    </Modal>
  </Stack></div>;
}
