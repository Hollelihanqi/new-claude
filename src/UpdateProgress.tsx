import { Group, Loader, Modal, Progress, Text } from "@mantine/core";
import { downloadStatus, type UpdateStatus } from "./updateFlow";

export function UpdateProgress({ version, status }: { version: string; status: UpdateStatus }) {
  const download = status.stage === "download" ? downloadStatus(status.received, status.total) : null;
  const title = {
    download: "正在下载更新",
    verifying: "正在验证更新签名",
    installing: "正在安装新版",
    restarting: "正在重新打开 PathMux",
  }[status.stage];
  return (
    <Modal opened centered onClose={() => {}} closeOnClickOutside={false}
      closeOnEscape={false} withCloseButton={false} title={`PathMux · 更新到 ${version}`}>
      <div role="status" aria-live="polite">
        <Group justify="space-between" mb="sm">
          <Text fw={600}>{title}</Text>
          {download?.percent != null
            ? <Text fw={600} c="brand">{download.percent}%</Text>
            : <Loader size="sm" />}
        </Group>
        {download?.percent != null && <Progress value={download.percent} aria-label="下载进度" color="brand" size="md" />}
        <Text size="sm" c="dimmed" mt="sm">
          {download?.detail ?? (status.stage === "verifying"
            ? "验证通过后才会安装，请稍候。"
            : "请勿关闭更新窗口。安装完成后将自动打开应用。")}
        </Text>
      </div>
    </Modal>
  );
}
