import { useCallback, useEffect, useRef, useState } from "react";
import { useLoaderData, useSearchParams } from "react-router-dom";
import { Check, Plus } from "lucide-react";
import { SideGroup, SideItem, SideList } from "../components/SideList";
import { useUnsavedGuard } from "../components/UnsavedGuard";
import { Notice } from "../components/ui/Notice";
import { asrProfiles, asrSecretFields, asrServiceOf, defaultAsrId, newAsrProfile, storedAsrSecrets } from "../lib/cloudAsr";
import { newTtsProvider, storedTtsSecrets, ttsDefaultName, ttsServiceOf } from "../lib/cloudTts";
import { useI18n, type TranslationKey } from "../lib/i18n";
import { getSettings, listTtsProviders, type CloudAsrProfile, type ModelDownloadProgress, type Settings, type TtsProviderProfile } from "../lib/tauri";
import { reasonText } from "../lib/useProblem";
import { AsrServiceEditor } from "./models/AsrServiceEditor";
import { LocalAsrModels } from "./models/LocalAsrModels";
import { LocalTtsModels } from "./models/LocalTtsModels";
import { TtsServiceEditor } from "./models/TtsServiceEditor";
import { findLocalModels, useLocalModels } from "./models/useLocalModels";

/** 左侧选中的项：asr / tts 是本机模型，asr:<id> / tts:<id> 是云端服务 */
type Place = string;

/** 还没有内容时先占住一行，读完不会跳一下 */
const BLANK = "\u00a0";

/** 还差什么才能用；什么都不差为空 */
type Gap = TranslationKey | "";

async function asrGap(profile: CloudAsrProfile): Promise<Gap> {
  const found = await storedAsrSecrets(profile).catch((): Record<string, boolean> => ({}));
  if (!asrSecretFields(profile.protocol).every(({ field }) => found[field])) return "models.needsKey";
  return profile.upload_consent ? "" : "models.needsConsent";
}

async function ttsGap(profile: TtsProviderProfile): Promise<Gap> {
  if (profile.protocol !== "edge-tts" && !(await storedTtsSecrets(profile).catch((): Record<string, boolean> => ({}))).apiKey) return "models.needsKey";
  return profile.text_upload_consent ? "" : "models.needsConsent";
}

async function findGaps(settings: Settings, voices: TtsProviderProfile[]): Promise<Record<Place, Gap>> {
  return Object.fromEntries(await Promise.all([
    ...asrProfiles(settings, "").map(async (item) => [`asr:${item.id}`, await asrGap(item)] as const),
    ...voices.map(async (item) => [`tts:${item.id}`, await ttsGap(item)] as const),
  ]));
}

interface CloudServices {
  settings: Settings | null;
  voices: TtsProviderProfile[];
  gaps: Record<Place, Gap>;
  error: string;
}

async function findCloudServices(): Promise<CloudServices> {
  try {
    const [settings, voices] = await Promise.all([getSettings(), listTtsProviders()]);
    return { settings, voices, gaps: await findGaps(settings, voices), error: "" };
  } catch (reason) {
    return { settings: null, voices: [], gaps: {}, error: reasonText(reason) };
  }
}

/** 换到这一页之前先读好的内容 */
export async function firstLook() {
  const [local, cloud] = await Promise.all([findLocalModels(), findCloudServices()]);
  return { local, cloud };
}

export default function ModelsPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const first = useLoaderData<Awaited<ReturnType<typeof firstLook>>>();
  const local = useLocalModels(first.local);
  const [settings, setSettings] = useState(first.cloud.settings);
  const [voices, setVoices] = useState(first.cloud.voices);
  const loadError = first.cloud.error;
  const [place, setPlace] = useState<Place>("asr");
  /** 正在新建、还没保存的服务 */
  const [fresh, setFresh] = useState<{ asr?: CloudAsrProfile; tts?: TtsProviderProfile }>({});
  const [gaps, setGaps] = useState(first.cloud.gaps);
  /** 右边正在改的东西；名字跟着输入框走 */
  const [draft, setDraft] = useState({ dirty: false, name: "" });
  const saveEditor = useRef<() => Promise<boolean>>(async () => true);

  const legacyName = t("models.groupCloudAsr");
  const services = settings ? asrProfiles(settings, legacyName) : [];
  const defaultId = settings ? defaultAsrId(settings, services) : "";

  // 从别的页面带着目标跳过来，例如配音页缺模型时直接到配音模型
  const show = params.get("show");
  const arrived = useRef("");
  useEffect(() => {
    if (!show || arrived.current === show || !settings) return;
    arrived.current = show;
    if (show === "cloud-asr") setPlace(defaultId ? `asr:${defaultId}` : "asr");
    else if (show === "tts" || voices.some((item) => show === `tts:${item.id}`)) setPlace(show);
    else setPlace("asr");
  }, [defaultId, settings, show, voices]);

  useEffect(() => {
    if (!settings) return;
    let current = true;
    void findGaps(settings, voices).then((found) => { if (current) setGaps(found); });
    return () => { current = false; };
  }, [settings, voices]);

  const editingAsr = [...services, ...(fresh.asr ? [fresh.asr] : [])].find((item) => place === `asr:${item.id}`);
  const editingTts = [...voices, ...(fresh.tts ? [fresh.tts] : [])].find((item) => place === `tts:${item.id}`);
  const { attempt, dialog } = useUnsavedGuard({
    dirty: Boolean(editingAsr || editingTts) && draft.dirty,
    name: draft.name.trim() || t("nav.models"),
    save: () => saveEditor.current(),
  });

  const track = useCallback((dirty: boolean, name: string) => setDraft({ dirty, name }), []);
  const goTo = (next: Place, created: typeof fresh = {}) => {
    setFresh(created);
    setDraft({ dirty: false, name: "" });
    setPlace(next);
  };
  const pick = (next: Place) => { if (next !== place) attempt(() => goTo(next)); };
  const addAsr = (created: CloudAsrProfile) => attempt(() => goTo(`asr:${created.id}`, { asr: created }));
  const addTts = () => {
    if (fresh.tts) return;
    const created = newTtsProvider(ttsDefaultName(ttsServiceOf("openai-compatible"), t));
    attempt(() => goTo(`tts:${created.id}`, { tts: created }));
  };

  /** 有模型在下载时显示进度，否则显示有几个能用；一个都没有时，有没有在等用户允许的 */
  const localDetail = (models: Array<{ id: string; status: unknown }>, ready: number) => {
    const running = models.map((model) => local.downloads[model.id]).find((item): item is ModelDownloadProgress => item?.status === "downloading");
    if (running) return t("models.sideDownloading", { percent: Math.round(running.progress * 100) });
    if (ready > 0) return t("models.sideInstalled", { count: ready });
    return t(models.some(({ status }) => status === "needs-consent") ? "models.sideWaiting" : "models.sideNone");
  };

  const keyed = (key: Place) => gaps[key] === "" || gaps[key] === "models.needsConsent";
  const readyDot = <span className="status-dot" data-tone="success" role="img" aria-label={t("translation.configured")} title={t("translation.configured")} />;
  /** 小字：差什么就说什么，齐了才写用的是哪家、哪个模型 */
  const serviceDetail = (key: Place, label: string, model: string) => {
    const gap = gaps[key];
    return gap ? t(gap) : [label, model].filter(Boolean).join(" · ") || BLANK;
  };
  const asrDetail = (item: CloudAsrProfile) => {
    const service = asrServiceOf(item);
    const tier = service?.tiers?.find(({ value }) => value === item.model);
    const model = tier ? t(tier.label) : service?.tiers?.length === 0 ? "" : item.model;
    const label = t(service?.label ?? "models.cloudProviderCustom");
    return serviceDetail(`asr:${item.id}`, label === item.name ? "" : label, model);
  };
  const ttsDetail = (item: TtsProviderProfile) => {
    const service = ttsServiceOf(item.protocol);
    const model = item.protocol === "openai-compatible" || item.protocol === "elevenlabs" ? item.model : item.voice;
    return serviceDetail(`tts:${item.id}`, ttsDefaultName(service, t) === item.name ? "" : t(service.label), model);
  };

  const others = services.filter((item) => item.id !== editingAsr?.id);

  return (
    <div className="split">
      <div className="split-list" data-glass="pane">
        <SideList label={t("nav.models")}>
          <SideGroup>{t("models.groupDevice")}</SideGroup>
          <SideItem current={place === "asr"} onSelect={() => pick("asr")} detail={localDetail(local.asr, local.asr.filter((model) => model.status === "downloaded").length)} testId="models-local-asr">
            {t("models.localAsr")}
          </SideItem>
          <SideItem current={place === "tts"} onSelect={() => pick("tts")} detail={localDetail(local.tts, local.tts.filter((model) => model.status === "ready").length)} testId="models-local-tts">
            {t("models.localTts")}
          </SideItem>

          <SideGroup>{t("models.groupCloudAsr")}</SideGroup>
          {services.map((item) => {
            const key = `asr:${item.id}`;
            return (
              <SideItem
                key={key}
                current={place === key}
                onSelect={() => pick(key)}
                detail={asrDetail(item)}
                mark={item.id === defaultId
                  ? <Check size={15} strokeWidth={2.4} className={`flex-none ${gaps[key] === "" ? "text-brand-text" : "text-text-tertiary"}`} aria-label={t("models.isDefault")} />
                  : gaps[key] === "" ? readyDot : undefined}
              >
                {item.name}
              </SideItem>
            );
          })}
          <SideItem
            current={fresh.asr !== undefined && editingAsr?.id === fresh.asr.id}
            onSelect={() => { if (!fresh.asr) addAsr(newAsrProfile(t("models.cloudProviderOpenai"))); }}
            icon={<Plus size={15} className="flex-none" />}
            testId="models-add-asr"
          >
            {t("models.addCloudAsr")}
          </SideItem>

          <SideGroup>{t("models.groupCloudTts")}</SideGroup>
          {voices.map((item) => {
            const key = `tts:${item.id}`;
            return (
              <SideItem key={key} current={place === key} onSelect={() => pick(key)} detail={ttsDetail(item)} mark={gaps[key] === "" ? readyDot : undefined}>
                {item.name}
              </SideItem>
            );
          })}
          <SideItem
            current={fresh.tts !== undefined && editingTts?.id === fresh.tts.id}
            onSelect={addTts}
            icon={<Plus size={15} className="flex-none" />}
            testId="models-add-tts"
          >
            {t("models.addCloudTts")}
          </SideItem>
        </SideList>
      </div>

      {loadError ? (
        <section className="sheet split-detail" data-glass="sheet"><div className="p-4"><Notice tone="danger">{loadError}</Notice></div></section>
      ) : settings && editingAsr ? (
        <AsrServiceEditor
          key={editingAsr.id}
          profile={editingAsr}
          settings={settings}
          keyed={keyed(`asr:${editingAsr.id}`)}
          successor={editingAsr.id === defaultId ? others.find((item) => gaps[`asr:${item.id}`] === "") ?? others[0] : undefined}
          handle={saveEditor}
          onDirty={track}
          onSaved={(saved) => { setSettings(saved); setFresh({}); }}
          onDuplicate={addAsr}
          onRemoved={(saved) => {
            const rest = asrProfiles(saved, legacyName);
            setSettings(saved);
            goTo(rest.length > 0 ? `asr:${defaultAsrId(saved, rest)}` : "asr");
          }}
        />
      ) : editingTts ? (
        <TtsServiceEditor
          key={editingTts.id}
          profile={editingTts}
          keyed={keyed(`tts:${editingTts.id}`)}
          providers={voices}
          handle={saveEditor}
          onDirty={track}
          onSaved={(saved) => {
            setVoices((current) => current.some((item) => item.id === saved.id) ? current.map((item) => item.id === saved.id ? saved : item) : [...current, saved]);
            setFresh({});
          }}
          onRemoved={(id) => {
            const rest = voices.filter((item) => item.id !== id);
            setVoices(rest);
            goTo(rest.length > 0 ? `tts:${rest[0].id}` : "tts");
          }}
        />
      ) : place === "tts" ? (
        <LocalTtsModels local={local} />
      ) : (
        <LocalAsrModels local={local} />
      )}
      {dialog}
    </div>
  );
}
