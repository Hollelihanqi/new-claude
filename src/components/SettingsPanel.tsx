import { useMemo, useState, type CSSProperties } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Alert, Badge, Button, Group, Modal, Stack, Switch, Text } from "@mantine/core";
import {
  IconArchive,
  IconBrightnessAuto,
  IconCertificate,
  IconCheck,
  IconChevronRight,
  IconDownload,
  IconInfoCircle,
  IconLock,
  IconPalette,
  IconShieldCheck,
  IconSparkles,
} from "@tabler/icons-react";
import { api } from "../api";
import type { EnvInfo, RestorePreview } from "../api";
import {
  THEME_DEFINITIONS,
  type Scheme,
  type ThemeCategory,
  type ThemeDefinition,
} from "../themeScheme";
import oceanWave from "../assets/themes/ocean-wave.png";
import appleGlass from "../assets/themes/apple-glass.png";
import airySky from "../assets/themes/airy-sky.png";
import airyMint from "../assets/themes/airy-mint.png";
import airyPastel from "../assets/themes/airy-pastel.png";
import springArt from "../assets/themes/festival-spring.png";
import lanternArt from "../assets/themes/festival-lantern.png";
import dragonBoatArt from "../assets/themes/festival-dragonboat.png";
import midAutumnArt from "../assets/themes/festival-midautumn.png";
import nationalArt from "../assets/themes/festival-national.png";
import CaCertButton from "./CaCertButton";

type ThemeStyle = CSSProperties & Record<`--${string}`, string>;

const THEME_ART: Partial<Record<Scheme, string>> = {
  apple: appleGlass,
  sky: airySky,
  mint: airyMint,
  peach: airyPastel,
  spring: springArt,
  lantern: lanternArt,
  dragonboat: dragonBoatArt,
  midautumn: midAutumnArt,
  national: nationalArt,
};

const AIRY_THEMES = new Set<Scheme>(["sky", "mint", "peach", "lavender"]);

function previewStyle(theme: ThemeDefinition): ThemeStyle {
  return {
    "--preview-base": theme.colors[0],
    "--preview-surface": theme.colors[1],
    "--preview-accent": theme.colors[2],
    "--preview-soft": theme.colors[3],
    "--preview-risk": theme.colors[4],
  };
}

function ThemeMiniature({ theme }: { theme: ThemeDefinition }) {
  const art = THEME_ART[theme.value];
  return (
    <div
      className="theme-miniature"
      style={previewStyle(theme)}
      data-festival={theme.category === "festival"}
      data-apple={theme.value === "apple"}
      data-airy={AIRY_THEMES.has(theme.value)}
      aria-hidden="true"
    >
      {art && <img src={art} alt="" className="theme-mini-art" />}
      <div className="theme-mini-sidebar">
        <span className="theme-mini-dot" />
        <span />
        <span />
        <span />
      </div>
      <div className="theme-mini-canvas">
        <span className="theme-mini-heading" />
        <span />
        <span />
      </div>
      <div className="theme-mini-chart">
        <i /><i /><i /><i />
      </div>
    </div>
  );
}

function ThemeCard({
  theme,
  active,
  onSelect,
}: {
  theme: ThemeDefinition;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`theme-choice ${active ? "active" : ""}`}
      aria-pressed={active}
      onClick={onSelect}
    >
      <ThemeMiniature theme={theme} />
      <span className="theme-choice-meta">
        <span className="theme-choice-title">
          <i style={{ background: theme.colors[2] }} />
          <strong>{theme.name}</strong>
          {active && <IconCheck size={16} stroke={2.4} />}
        </span>
        <small>{theme.description}</small>
      </span>
    </button>
  );
}

function LiveThemePreview({ theme }: { theme: ThemeDefinition }) {
  const airy = AIRY_THEMES.has(theme.value);
  const art = THEME_ART[theme.value] ?? (airy ? undefined : oceanWave);
  return (
    <section
      className="theme-live-preview"
      style={previewStyle(theme)}
      data-festival={theme.category === "festival"}
      data-apple={theme.value === "apple"}
      data-airy={airy}
    >
      {art && <img src={art} alt="" className="theme-live-art" />}
      <div className="theme-live-copy">
        <Text className="theme-live-name">{theme.name}</Text>
        <Text className="theme-live-description">{theme.description}</Text>
        <Badge variant="light" color="gray">已应用当前主题</Badge>
      </div>
      <div className="theme-live-window" aria-hidden="true">
        <div className="theme-live-window-sidebar">
          <span className="theme-live-brand" />
          <i /><i className="active" /><i />
        </div>
        <div className="theme-live-window-content">
          <b />
          <span />
          <div className="theme-live-chart"><i /><i /><i /><i /></div>
        </div>
      </div>
    </section>
  );
}

export default function SettingsPanel({
  env,
  scheme,
  setScheme,
  followsSystemColorScheme,
  setFollowsSystemColorScheme,
  appVersion,
  onCheckUpdate,
  onEnvironmentChanged,
}: {
  env: EnvInfo | null;
  scheme: Scheme;
  setScheme: (value: Scheme) => void;
  followsSystemColorScheme: boolean;
  setFollowsSystemColorScheme: (follow: boolean) => void;
  appVersion: string;
  onCheckUpdate: () => void;
  onEnvironmentChanged: () => void;
}) {
  const selected = THEME_DEFINITIONS.find((theme) => theme.value === scheme) ?? THEME_DEFINITIONS[0];
  const [category, setCategory] = useState<ThemeCategory>(selected.category);
  const [backupBusy, setBackupBusy] = useState(false);
  const [preview, setPreview] = useState<{ path: string; plan: RestorePreview } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>({ ok: true, text: "" });
  const visibleThemes = useMemo(
    () => THEME_DEFINITIONS.filter((theme) => theme.category === category),
    [category]
  );
  const dailyCount = THEME_DEFINITIONS.filter((theme) => theme.category === "daily").length;
  const festivalCount = THEME_DEFINITIONS.filter((theme) => theme.category === "festival").length;

  const backup = async () => {
    setBackupBusy(true);
    try {
      setMessage({ ok: true, text: `配置备份已导出：${await api.backupConfig()}` });
    } catch (error) {
      setMessage({ ok: false, text: String(error) });
    } finally {
      setBackupBusy(false);
    }
  };

  const restore = async (confirmed: boolean) => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      if (confirmed && preview) {
        const result = await api.restoreConfig(preview.path, preview.plan.revision);
        setPreview(null);
        setMessage({
          ok: true,
          text: `已新增 ${result.additions.length} 个环境。请重新登录或填写网关 Key。请到「诊断与修复」点击「同步并修复」，再重新打开终端。`,
        });
        onEnvironmentChanged();
      } else if (!confirmed) {
        const path = await open({ multiple: false, filters: [{ name: "环境配置", extensions: ["json"] }] });
        if (typeof path === "string") setPreview({ path, plan: await api.restoreConfig(path) });
      }
    } catch (error) {
      setPreview(null);
      setMessage({ ok: false, text: String(error) });
    } finally {
      setBackupBusy(false);
    }
  };

  const chooseTheme = (theme: ThemeDefinition) => setScheme(theme.value);

  return (
    <div className="view-scroll settings-page">
      <Stack gap="md">
        <Modal opened={!!preview} onClose={() => { if (!backupBusy) setPreview(null); }} title="恢复 Claude 环境">
          {preview && (
            <Stack gap="sm">
              <Text size="sm">仅新增下列环境。恢复后需要重新登录或填写网关 Key，请确认网关地址可信。</Text>
              {preview.plan.additions.map(profile => (
                <Text size="sm" key={profile.name} style={{ overflowWrap: "anywhere" }}>
                  <b>{profile.name}</b> · {profile.type === "router" ? profile.baseUrl : "独立登录"}
                </Text>
              ))}
              {!!preview.plan.skipped.length && (
                <Text size="sm" c="dimmed">名称或目录已存在，跳过 {preview.plan.skipped.join("、")}</Text>
              )}
              <Group justify="flex-end">
                <Button variant="default" disabled={backupBusy} onClick={() => setPreview(null)}>取消</Button>
                <Button disabled={!preview.plan.additions.length} loading={backupBusy} onClick={() => void restore(true)}>
                  确认新增 {preview.plan.additions.length} 个环境
                </Button>
              </Group>
            </Stack>
          )}
        </Modal>
        {message.text && (
          <Alert
            className={message.ok ? "semantic-success" : "semantic-danger"}
            color={message.ok ? "teal" : "red"}
            icon={message.ok ? <IconCheck size={16} /> : undefined}
          >
            {message.text}
          </Alert>
        )}

        <section className="settings-list" aria-label="其他设置">
          <header className="settings-list-title">
            <Text fw={700}>其他设置</Text>
            <Text size="xs" c="dimmed">更新、证书与本地数据</Text>
          </header>

          <div className="settings-row">
            <span className="settings-row-icon"><IconBrightnessAuto size={19} /></span>
            <div className="settings-row-copy">
              <strong>自动跟随系统明暗模式</strong>
              <small>开启后随 macOS 或 Windows 的外观设置自动切换</small>
            </div>
            <Switch
              aria-label="自动跟随系统明暗模式"
              color="#00a675"
              checked={followsSystemColorScheme}
              onChange={(event) => setFollowsSystemColorScheme(event.currentTarget.checked)}
            />
          </div>

          <div className="settings-row">
            <span className="settings-row-icon"><IconDownload size={19} /></span>
            <div className="settings-row-copy">
              <strong>软件更新</strong>
              <small>当前版本 v{appVersion || "--"}</small>
            </div>
            <Badge variant="light" color="gray">稳定版</Badge>
            <Button variant="subtle" rightSection={<IconChevronRight size={15} />} onClick={onCheckUpdate}>检查新版本</Button>
          </div>

          <div className="settings-row">
            <span className="settings-row-icon"><IconCertificate size={19} /></span>
            <div className="settings-row-copy">
              <strong>CA 证书</strong>
              <small>公司网关的本地信任链</small>
            </div>
            <CaCertButton env={env} onChanged={onEnvironmentChanged} />
          </div>

          <div className="settings-row">
            <span className="settings-row-icon"><IconArchive size={19} /></span>
            <div className="settings-row-copy">
              <strong>Claude 环境备份与恢复</strong>
              <small>只含环境名、类型、网关地址与模型映射。密钥、登录、历史、扩展和实例设置均不包含。</small>
            </div>
            <Group gap="xs">
              <Button variant="subtle" onClick={backup} disabled={backupBusy}>导出备份</Button>
              <Button variant="light" onClick={() => void restore(false)} disabled={backupBusy}>预览恢复</Button>
            </Group>
          </div>
        </section>

        <details className="theme-picker-details">
          <summary>外观与主题 · {selected.name}</summary>
          <section className="theme-studio">
            <header className="theme-studio-header">
              <span className="settings-section-icon"><IconPalette size={21} /></span>
              <div className="theme-studio-title">
                <Text fw={720} size="lg">界面主题</Text>
                <Text size="sm" c="dimmed">选择完整视觉风格，背景、导航、控件与数据配色会同步更新。</Text>
              </div>
              <div className="theme-category-bar" role="tablist" aria-label="主题分类">
                <button
                  role="tab"
                  aria-selected={category === "daily"}
                  className={category === "daily" ? "active" : ""}
                  onClick={() => setCategory("daily")}
                >
                  日常风格 <span>{dailyCount}</span>
                </button>
                <button
                  role="tab"
                  aria-selected={category === "festival"}
                  className={category === "festival" ? "active" : ""}
                  onClick={() => setCategory("festival")}
                >
                  节日限定 <span>{festivalCount}</span>
                </button>
              </div>
            </header>

            <div className={`theme-gallery theme-gallery-${category}`} role="tabpanel">
              {visibleThemes.map((theme) => (
                <ThemeCard
                  key={theme.value}
                  theme={theme}
                  active={scheme === theme.value}
                  onSelect={() => chooseTheme(theme)}
                />
              ))}
            </div>

            <LiveThemePreview theme={selected} />
          </section>
        </details>

        <section className="settings-assurance" aria-label="安全说明">
          <div className="settings-assurance-item semantic-info-row">
            <IconInfoCircle size={17} />
            <span>所选主题将持续生效，节日主题也可随时手动选择。</span>
          </div>
          <div className="settings-assurance-item">
            <IconLock size={17} />
            <span>网关 Key 由系统安全存储保护；WorkBuddy 与 MCP 密钥仍是本地明文文件。</span>
          </div>
          <div className="settings-assurance-item">
            <IconShieldCheck size={17} />
            <span>内容安全策略、原子写入和最近有效备份持续启用。</span>
          </div>
          <div className="settings-assurance-item settings-assurance-note">
            <IconSparkles size={17} />
            <span>节日皮肤只改变视觉表达，不会覆盖成功、提醒和风险的语义颜色。</span>
          </div>
        </section>
      </Stack>
    </div>
  );
}
