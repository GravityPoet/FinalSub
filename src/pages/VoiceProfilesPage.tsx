import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CloudDownload, Import, LoaderCircle, Plus } from "lucide-react";
import { SideGroup, SideItem, SideList } from "../components/SideList";
import { useUnsavedGuard } from "../components/UnsavedGuard";
import { Notice } from "../components/ui/Notice";
import { useToast } from "../components/ui/Toast";
import { hasExtension } from "../lib/files";
import { useI18n } from "../lib/i18n";
import {
  importVoiceProfile, listTtsModels, listTtsProviders, listVoiceProfiles, openDialog, refreshCloudVoiceStatus,
  type TtsProviderProfile, type VoiceProfile,
} from "../lib/tauri";
import { useFileDrop } from "../lib/useFileDrop";
import { reasonText } from "../lib/useProblem";
import { VoiceCreator } from "./voices/VoiceCreator";
import { VoiceDetail } from "./voices/VoiceDetail";
import { VoiceRecovery } from "./voices/VoiceRecovery";

/** 左边选中的项：new 是新建，recover 是找回，其余是音色 id */
type Place = string;

export default function VoiceProfilesPage() {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [params] = useSearchParams();
  const [profiles, setProfiles] = useState<VoiceProfile[]>([]);
  const [providers, setProviders] = useState<TtsProviderProfile[]>([]);
  const [cloneModelReady, setCloneModelReady] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [place, setPlace] = useState<Place>("new");
  /** 每次新建都是一张白纸 */
  const [sheet, setSheet] = useState(0);
  const [importing, setImporting] = useState(false);
  const [dropped, setDropped] = useState<string[] | null>(null);
  const [draft, setDraft] = useState({ dirty: false, name: "" });
  const saveDraft = useRef<() => Promise<boolean>>(async () => true);
  const wantsNew = params.get("show") === "new";

  useEffect(() => {
    Promise.all([listVoiceProfiles(), listTtsProviders(), listTtsModels()])
      .then(([voices, services, models]) => {
        setProfiles(voices);
        setProviders(services);
        setCloneModelReady(models.some((model) => model.clone_only && model.status === "ready"));
        if (voices.length > 0 && !wantsNew) setPlace(voices[0].id);
      })
      .catch((reason) => setLoadError(reasonText(reason)))
      .finally(() => setLoaded(true));
    // 只在进页面时决定先看哪一个
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cloneProviders = useMemo(() => providers.filter((item) => item.protocol === "elevenlabs" || item.protocol === "volcengine"), [providers]);
  const local = profiles.filter((profile) => profile.engine === "zipvoice");
  const cloud = profiles.filter((profile) => profile.engine !== "zipvoice");
  const current = profiles.find((profile) => profile.id === place);

  const { attempt, dialog } = useUnsavedGuard({
    dirty: place === "new" && draft.dirty,
    name: draft.name,
    save: () => saveDraft.current(),
  });
  const track = useCallback((dirty: boolean, name: string) => setDraft({ dirty, name }), []);
  const goTo = (next: Place) => {
    setDraft({ dirty: false, name: "" });
    setDropped(null);
    if (next === "new") setSheet((count) => count + 1);
    setPlace(next);
  };
  const pick = (next: Place) => { if (next !== place) attempt(() => goTo(next)); };

  const add = (profile: VoiceProfile, message: string) => {
    setProfiles((existing) => [profile, ...existing.filter((item) => item.id !== profile.id)]);
    goTo(profile.id);
    showToast("success", message);
  };

  const importVoice = async (path: string) => {
    setImporting(true);
    try {
      let profile = await importVoiceProfile(path);
      // 导入包里只有音色 ID，训练状态和剩余次数要问服务商；问不到也照样能用
      if (profile.engine === "volcengine") profile = await refreshCloudVoiceStatus(profile.id).catch(() => profile);
      add(profile, t("voices.imported", { name: profile.name }));
    } catch (reason) {
      showToast("error", reasonText(reason));
    } finally {
      setImporting(false);
    }
  };

  const chooseImport = async () => {
    const selected = await openDialog({ multiple: false, filters: [{ name: "SmartSub / FinalSub Voice", extensions: ["svoice"] }] });
    if (typeof selected === "string") attempt(() => void importVoice(selected));
  };

  const hovering = useFileDrop(loaded, (paths) => {
    const bundle = paths.find((path) => hasExtension(path, ["svoice"]));
    if (bundle) attempt(() => void importVoice(bundle));
    else if (place === "new") setDropped(paths);
    else { goTo("new"); setDropped(paths); }
  });

  const localDetail = (profile: VoiceProfile) => [
    t(profile.language === "zh" ? "language.zh" : "language.en"),
    t("voices.sideSeconds", { seconds: Math.round(profile.quality.duration_ms / 1000) }),
  ].join(" · ");
  const cloudDetail = (profile: VoiceProfile) => {
    if (profile.cloud_status === "training") return t("voices.cloudTraining");
    if (profile.cloud_status === "failed") return t("voices.cloudFailed");
    return providers.find((item) => item.id === profile.provider_id)?.name ?? t("voices.cloudProviderUnknown");
  };

  const item = (profile: VoiceProfile, detail: string) => (
    <SideItem
      key={profile.id}
      current={place === profile.id}
      onSelect={() => pick(profile.id)}
      detail={detail}
      mark={profile.cloud_status === "training"
        ? <LoaderCircle size={14} className="flex-none animate-spin text-text-tertiary" aria-hidden="true" />
        : profile.cloud_status === "failed" ? <span className="status-dot" data-tone="danger" aria-hidden="true" /> : undefined}
    >
      {profile.name}
    </SideItem>
  );

  return (
    <div className="split">
      <div className="split-list" data-glass="pane">
        <SideList label={t("nav.voices")}>
          {local.length > 0 && <SideGroup>{t("voices.thisDevice")}</SideGroup>}
          {local.map((profile) => item(profile, localDetail(profile)))}
          {cloud.length > 0 && <SideGroup>{t("voices.cloudTab")}</SideGroup>}
          {cloud.map((profile) => item(profile, cloudDetail(profile)))}
          {profiles.length > 0 && <SideGroup>{t("voices.addGroup")}</SideGroup>}
          <SideItem current={loaded && place === "new"} onSelect={() => pick("new")} icon={<Plus size={15} className="flex-none" />}>{t("voices.newVoice")}</SideItem>
          <SideItem
            current={false}
            onSelect={() => { if (!importing) void chooseImport(); }}
            icon={importing ? <LoaderCircle size={15} className="flex-none animate-spin" /> : <Import size={15} className="flex-none" />}
          >
            {t("voices.importAction")}
          </SideItem>
          {cloneProviders.length > 0 && (
            <SideItem current={place === "recover"} onSelect={() => pick("recover")} icon={<CloudDownload size={15} className="flex-none" />}>{t("voices.recoveryAction")}</SideItem>
          )}
        </SideList>
      </div>

      {!loaded || loadError ? (
        <section className="sheet split-detail" data-glass="sheet">{loadError && <div className="p-4"><Notice tone="danger">{loadError}</Notice></div>}</section>
      ) : current ? (
        <VoiceDetail
          key={current.id}
          profile={current}
          provider={providers.find((service) => service.id === current.provider_id)}
          cloneModelReady={cloneModelReady}
          onChanged={(next) => setProfiles((existing) => existing.map((profile) => profile.id === next.id ? next : profile))}
          onRemoved={(id) => {
            const rest = profiles.filter((profile) => profile.id !== id);
            setProfiles(rest);
            goTo(rest[0]?.id ?? "new");
          }}
        />
      ) : place === "recover" ? (
        <VoiceRecovery providers={cloneProviders} profiles={profiles} onLinked={(profile) => add(profile, t("voices.linked", { name: profile.name }))} />
      ) : (
        <VoiceCreator
          key={sheet}
          providers={cloneProviders}
          cloneModelReady={cloneModelReady}
          names={profiles.map((profile) => profile.name)}
          dropped={dropped}
          hovering={hovering}
          handle={saveDraft}
          onDirty={track}
          onCreated={(profile) => add(profile, t("voices.created", { name: profile.name }))}
        />
      )}
      {dialog}
    </div>
  );
}
