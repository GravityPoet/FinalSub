import { baseName } from "../../lib/files";
import type { DubbingSession, DubbingSessionSummary } from "../../lib/tauri";

/** 队列任务的字幕存在应用自己的目录里，用户看不到这个文件。 */
export function isQueueSubtitle(path: string): boolean {
  return /[\\/]tasks[\\/][0-9a-f-]{36}[\\/][^\\/]+$/i.test(path);
}

export function sessionName({ subtitle_path, video_path }: Pick<DubbingSessionSummary, "subtitle_path" | "video_path">): string {
  return baseName(video_path && isQueueSubtitle(subtitle_path) ? video_path : subtitle_path);
}

/** 导出时默认放在原视频旁边，没有视频就放在字幕旁边。 */
export function exportPath(session: DubbingSession, suffix: string): string {
  const base = isQueueSubtitle(session.subtitle_path) && session.video_path ? session.video_path : session.subtitle_path;
  return `${base.replace(/\.[^/.\\]+$/, "")}${suffix}`;
}
