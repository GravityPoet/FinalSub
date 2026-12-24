import { useEffect, useRef, useState } from "react";
import { useToast } from "../../components/ui/Toast";
import { useI18n } from "../../lib/i18n";
import { getSettings, saveSettingsCmd, type Settings } from "../../lib/tauri";
import { reasonText } from "../../lib/useProblem";

export type SettingsPatch = Partial<Settings>;

/** 每个分类页拿到的东西：现在的设置，和改一项的办法 */
export interface PaneProps {
  settings: Settings;
  /** 选一下、拨一下马上存；打字时传 typing，停半秒再存 */
  change: (patch: SettingsPatch, typing?: boolean) => void;
}

/** 告诉其他页面哪几项变了：界面语言、首页的默认引擎都靠它跟上 */
const announce = (detail: SettingsPatch) => window.dispatchEvent(new CustomEvent("settings-changed", { detail }));

/** 写入排队进行，前一次写完再写下一次 */
let queue: Promise<void> = Promise.resolve();

/** 改了就生效，没有保存按钮。每次都在最新的设置上只改自己动过的几项，不覆盖别的页面刚存的内容。 */
export function useAppSettings(first: { settings: Settings | null; error: string }) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [settings, setSettings] = useState(first.settings);
  const [loadError, setLoadError] = useState(first.error);
  const unsaved = useRef<SettingsPatch>({});
  const timer = useRef(0);

  const load = () => {
    setLoadError("");
    getSettings().then(setSettings).catch((reason) => setLoadError(reasonText(reason)));
  };

  const flush = () => {
    window.clearTimeout(timer.current);
    const patch = unsaved.current;
    if (Object.keys(patch).length === 0) return;
    unsaved.current = {};
    queue = queue.then(async () => {
      try {
        await saveSettingsCmd({ ...(await getSettings()), ...patch });
        announce(patch);
      } catch (reason) {
        showToast("error", t("settings.saveFailed", { reason: reasonText(reason) }));
        // 没存上就退回真正存着的样子
        const stored = await getSettings().catch(() => null);
        if (stored) setSettings({ ...stored, ...unsaved.current });
      }
    });
  };

  const change = (patch: SettingsPatch, typing = false) => {
    setSettings((current) => current && { ...current, ...patch });
    Object.assign(unsaved.current, patch);
    window.clearTimeout(timer.current);
    if (typing) timer.current = window.setTimeout(flush, 500);
    else flush();
  };

  /** 导入、恢复默认：后端一次换掉全部设置，做完可以撤销。失败由调用方显示原因。 */
  const replace = async (action: () => Promise<Settings>, done: string) => {
    flush();
    await queue;
    const before = settings;
    const next = await action();
    setSettings(next);
    announce(next);
    showToast("success", done, before ? { label: t("common.undo"), run: () => change(before) } : undefined);
  };

  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);

  return { settings, loadError, load, change, replace };
}
