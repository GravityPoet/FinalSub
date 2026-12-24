import { Button } from "../../components/ui/Button";
import { Progress } from "../../components/ui/Progress";
import { Switch } from "../../components/ui/Switch";
import { useI18n } from "../../lib/i18n";
import { useSpeakerModel } from "../../lib/useSpeakerModel";

interface SpeakerSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  active: boolean;
}

/** 新建任务里的“按人配音”。声纹模型在打开开关时就下好，不等任务跑到一半才发现下不来。 */
export function SpeakerSwitch({ checked, onChange, active }: SpeakerSwitchProps) {
  const { t } = useI18n();
  const { info, progress, downloading, megabytes, download, pause } = useSpeakerModel(active);
  const toggle = (next: boolean) => {
    onChange(next);
    if (next && info && !info.installed && !downloading) void download();
    if (!next && downloading) void pause();
  };
  const failed = progress?.status === "error";
  const status = downloading
    ? t("dubbing.peopleDownloading", { percent: Math.floor((progress?.progress ?? 0) * 100) })
    : failed ? progress.error : t("home.dubbingBySpeakerModel", { size: megabytes });
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-medium">{t("home.dubbingBySpeaker")}</p>
          <p className="field-hint mt-0.5">{t("home.dubbingBySpeakerHint")}</p>
        </div>
        <Switch checked={checked} onChange={toggle} label={t("home.dubbingBySpeaker")} />
      </div>
      {checked && info && !info.installed && (
        <div className="flex flex-col gap-2" role={failed ? "alert" : "status"}>
          {downloading && <Progress value={(progress?.progress ?? 0) * 100} stage="dub" label={status ?? undefined} />}
          <div className="flex items-center justify-between gap-3">
            <p className={`${failed ? "field-error" : "field-hint"} min-w-0 break-words tabular-nums`}>{status}</p>
            <Button type="button" size="sm" onClick={() => void (downloading ? pause() : download())}>
              {t(downloading ? "models.pauseDownload" : failed ? "models.retryAction" : progress ? "models.resumeDownload" : "models.downloadAction")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
