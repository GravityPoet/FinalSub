import type { TranslationKey } from "../../lib/i18n";
import type {
  DubbingCue,
  DubbingEngineSelection,
  DubbingRunConfig,
  DubbingSession,
  DubbingSpeaker,
  TtsModelInfo,
  TtsProviderProfile,
  VoiceProfile,
} from "../../lib/tauri";

export interface VoiceCatalog {
  models: TtsModelInfo[];
  providers: TtsProviderProfile[];
  profiles: VoiceProfile[];
}

/** 右侧“声音”面板里选的内容 */
export interface VoiceChoice {
  /** voice:我的音色 | local:本机模型 | cloud:在线服务；空字符串表示还没选 */
  source: string;
  voice: string;
  speed: number;
  referenceAudio: string;
  referenceText: string;
  quality: "standard" | "high";
  concurrency: number;
  /** 模仿录音用哪个模型；空字符串表示用排在最前的 */
  cloneModel: string;
}

export interface ResolvedVoice {
  engine: DubbingEngineSelection | null;
  voice: string;
  referenceAudio: string;
  referenceText: string;
  model: TtsModelInfo | null;
  provider: TtsProviderProfile | null;
  profile: VoiceProfile | null;
  /** 现在还不能用的原因 */
  problem: TranslationKey | null;
}

export const NO_VOICE: VoiceChoice = {
  source: "", voice: "", speed: 1, referenceAudio: "", referenceText: "", quality: "standard", concurrency: 1, cloneModel: "",
};

const sameLanguage = (left: string, right: string) => left.split("-")[0] === right.split("-")[0];

/** 声音说不说得了要念的语言：说得顺 | 有口音 | 模型根本不会。还不知道念什么时不下结论。 */
export function fluency(model: TtsModelInfo, voiceId: string, language: string): "fluent" | "accent" | "cannot" {
  if (!language || language === "auto") return "fluent";
  if (!model.languages.some((item) => sameLanguage(item, language))) return "cannot";
  const voice = model.voices.find(({ id }) => id === voiceId);
  return voice && !sameLanguage(voice.language, language) ? "accent" : "fluent";
}

/** 本机模型里该用谁来念：原来的会说就不动，否则换成会说这种语言的，都不会才用模型的默认音色。 */
export function voiceFor(model: TtsModelInfo, language: string, current = ""): string {
  const speakers = model.voices.filter((voice) => sameLanguage(voice.language, language)).map(({ id }) => id);
  const usable = speakers.length > 0 ? speakers : model.voices.map(({ id }) => id);
  return [current, model.default_voice_id].find((id) => usable.includes(id)) ?? usable[0] ?? model.default_voice_id;
}

const SCRIPTS: ReadonlyArray<readonly [language: string, letters: RegExp]> = [
  ["ja", /[\u3040-\u30ff]/],
  ["ko", /[\uac00-\ud7af]/],
  ["zh", /[\u3400-\u9fff]/],
  ["en", /[a-z]/i],
];

/** 字幕是哪种语言，按文字认，多数说了算；拉丁字母的先当英文，认不出就空着。 */
export function textLanguage(cues: Pick<DubbingCue, "text">[]): string {
  const votes = new Map<string, number>();
  for (const { text } of cues.slice(0, 200)) {
    const language = SCRIPTS.find(([, letters]) => letters.test(text))?.[0];
    if (language) votes.set(language, (votes.get(language) ?? 0) + 1);
  }
  return [...votes].sort((left, right) => right[1] - left[1])[0]?.[0] ?? "";
}

/** 配音要念的语言；双语字幕只看要念的那一半。 */
export function spokenLanguage({ cues, bilingual }: Pick<DubbingSession, "cues" | "bilingual">): string {
  return bilingual && bilingual.spoken !== "both" ? bilingual[bilingual.spoken] : textLanguage(cues);
}

export const readyCloneModels = (models: TtsModelInfo[]) => models.filter((model) => model.status === "ready" && model.clone_only);

/** 模仿录音用哪个模型：选过的还在就用它，否则用排在最前的。 */
export function cloneModelFor(models: TtsModelInfo[], picked = ""): TtsModelInfo | null {
  const ready = readyCloneModels(models);
  return ready.find(({ id }) => id === picked) ?? ready[0] ?? null;
}

/** 还不能模仿录音时差什么：模型找到了、等用户允许，还是根本没有 */
export type CloneGap = "voices.cloneWaiting" | "voices.cloneModelMissing";

export function cloneGap(models: TtsModelInfo[]): CloneGap | null {
  if (cloneModelFor(models)) return null;
  return models.some((model) => model.clone_only && model.status === "needs-consent") ? "voices.cloneWaiting" : "voices.cloneModelMissing";
}

/** 没配过音时先选好一个能直接用的，优先不联网的。 */
export function defaultChoice({ models, providers, profiles }: VoiceCatalog): VoiceChoice {
  const local = models.find((model) => model.status === "ready" && !model.clone_only);
  if (local) return { ...NO_VOICE, source: `local:${local.id}`, voice: local.default_voice_id };
  const clone = cloneModelFor(models);
  const own = clone && profiles.find((profile) => profile.engine === "zipvoice");
  if (own) return { ...NO_VOICE, source: `voice:${own.id}` };
  if (clone) return { ...NO_VOICE, source: `local:${clone.id}` };
  const cloud = providers[0];
  return cloud ? { ...NO_VOICE, source: `cloud:${cloud.id}`, voice: cloud.voice } : NO_VOICE;
}

export function pickSource(choice: VoiceChoice, source: string, { models, providers }: VoiceCatalog): VoiceChoice {
  const id = source.slice(source.indexOf(":") + 1);
  const voice = source.startsWith("local:")
    ? models.find((model) => model.id === id)?.default_voice_id
    : source.startsWith("cloud:") ? providers.find((provider) => provider.id === id)?.voice : "";
  return { ...choice, source, voice: voice ?? "" };
}

export function pickCloneModel(choice: VoiceChoice, id: string): VoiceChoice {
  return { ...choice, cloneModel: id, source: choice.source.startsWith("local:") ? `local:${id}` : choice.source };
}

/** 本机模型的音色要会说这份字幕的语言；我的音色和在线服务不动。 */
export function fitLanguage(choice: VoiceChoice, { models }: VoiceCatalog, language: string): VoiceChoice {
  const model = models.find((item) => !item.clone_only && choice.source === `local:${item.id}`);
  return model ? { ...choice, voice: voiceFor(model, language, choice.voice) } : choice;
}

/** 重新打开一次配音时，恢复上次用的声音。 */
export function choiceFromConfig(config: DubbingRunConfig, { profiles }: VoiceCatalog): VoiceChoice {
  const { engine } = config;
  const profile = profiles.find((item) => (engine.kind === "local"
    ? item.engine === "zipvoice" && item.reference_audio_path === config.reference_audio_path
    : item.engine !== "zipvoice" && item.provider_id === engine.provider_id && item.cloud_voice_id === config.voice));
  return {
    source: profile ? `voice:${profile.id}` : engine.kind === "local" ? `local:${engine.model_id}` : `cloud:${engine.provider_id}`,
    voice: config.voice,
    speed: config.global_speed,
    referenceAudio: config.reference_audio_path ?? "",
    referenceText: config.reference_text ?? "",
    quality: (config.num_steps ?? 4) >= 8 ? "high" : "standard",
    concurrency: config.local_concurrency ?? 1,
    cloneModel: engine.kind === "local" ? engine.model_id : "",
  };
}

export function resolveVoice(choice: VoiceChoice, { models, providers, profiles }: VoiceCatalog): ResolvedVoice {
  const empty: ResolvedVoice = {
    engine: null, voice: "", referenceAudio: "", referenceText: "", model: null, provider: null, profile: null, problem: "dubbing.noEngine",
  };
  const id = choice.source.slice(choice.source.indexOf(":") + 1);

  if (choice.source.startsWith("voice:")) {
    const profile = profiles.find((item) => item.id === id);
    if (!profile) return empty;
    if (profile.engine === "zipvoice") {
      const model = cloneModelFor(models, choice.cloneModel);
      return {
        ...empty, profile, model,
        engine: model && { kind: "local", model_id: model.id },
        voice: model?.default_voice_id ?? "",
        referenceAudio: profile.reference_audio_path,
        referenceText: profile.reference_text,
        problem: model ? null : cloneGap(models) === "voices.cloneWaiting" ? "voices.cloneWaiting" : "dubbing.cloneEngineUnavailable",
      };
    }
    const provider = providers.find((item) => item.id === profile.provider_id) ?? null;
    if (!provider || !profile.cloud_voice_id) return { ...empty, profile, provider, problem: "dubbing.cloudVoiceUnavailable" };
    if (profile.cloud_status !== "ready") return { ...empty, profile, provider, problem: "dubbing.cloudVoiceNotReady" };
    return { ...empty, profile, provider, engine: { kind: "cloud", provider_id: provider.id }, voice: profile.cloud_voice_id, problem: null };
  }

  if (choice.source.startsWith("local:")) {
    const model = models.find((item) => item.id === id);
    if (model?.status === "needs-consent") return { ...empty, problem: "voices.cloneWaiting" };
    if (model?.status !== "ready") return empty;
    const engine: DubbingEngineSelection = { kind: "local", model_id: model.id };
    if (!model.clone_only) return { ...empty, model, engine, voice: choice.voice, problem: null };
    const referenceText = needsTranscript(model) ? choice.referenceText.trim() : "";
    const problem = needsTranscript(model)
      ? choice.referenceAudio && referenceText ? null : "dubbing.cloneReferenceRequired"
      : choice.referenceAudio ? null : "dubbing.cloneRecordingRequired";
    return { ...empty, model, engine, voice: model.default_voice_id, referenceAudio: choice.referenceAudio, referenceText, problem };
  }

  const provider = choice.source.startsWith("cloud:") && providers.find((item) => item.id === id);
  return provider ? { ...empty, provider, engine: { kind: "cloud", provider_id: provider.id }, voice: choice.voice, problem: null } : empty;
}

export const numSteps = (choice: VoiceChoice) => (choice.quality === "high" ? 8 : 4);

/** ZipVoice 要知道录音里说了什么才学得像，VoxCPM2 光听就行。 */
export const needsTranscript = (model: TtsModelInfo) => model.family === "zipvoice";

/** 本机模型能不能几句一起念：VoxCPM2 太占内存，只能一句一句来。 */
export const canSpeakTogether = (model: TtsModelInfo) => model.family !== "voxcpm";

/** 和后端给说话人记声音时的写法一致 */
export const engineKey = (engine: DubbingEngineSelection) => (engine.kind === "local" ? `local:${engine.model_id}` : `cloud:${engine.provider_id}`);

/** 单独给这一句指定的声音。换了引擎、对不上号的不算，照整体的来。 */
export function ownVoice(cue: DubbingCue, { model, provider }: ResolvedVoice, { models }: VoiceCatalog): string {
  const id = cue.voice_id ?? "";
  const has = (item: TtsModelInfo) => item.voices.some((voice) => voice.id === id);
  if (model) return !model.clone_only && has(model) ? id : "";
  return provider && !models.some(has) ? id : "";
}

/** 这一句该用谁的声音：单独指定的最优先，其次是说话人的，都没有就用整体的。 */
export function voiceOf(cue: DubbingCue, speakers: DubbingSpeaker[], resolved: ResolvedVoice, catalog: VoiceCatalog): string {
  const { engine, voice } = resolved;
  const speaker = cue.speaker === null || !engine ? "" : speakers[cue.speaker]?.voices[engineKey(engine)];
  return (ownVoice(cue, resolved, catalog) || speaker || voice).trim();
}

/** 换了本机模型，有的人在这个模型里还没有声音 */
export function needsCasting(speakers: DubbingSpeaker[], { engine, model }: ResolvedVoice): boolean {
  if (engine?.kind !== "local" || model?.clone_only || speakers.length < 2) return false;
  const key = engineKey(engine);
  return speakers.some(({ voices }) => !(key in voices));
}

/** 已经生成的句子里，和现在的设置对不上的那些；可以一键重做。 */
export function outdatedCues({ cues, speakers, last_config: config }: DubbingSession, choice: VoiceChoice, resolved: ResolvedVoice, catalog: VoiceCatalog): DubbingCue[] {
  const made = cues.filter((cue) => cue.wav_path);
  if (!config) return [];
  const { engine } = resolved;
  const sameSettings = engine !== null
    && engineKey(engine) === engineKey(config.engine)
    && Math.abs(choice.speed - config.global_speed) < 0.005
    && resolved.referenceAudio === (config.reference_audio_path ?? "")
    && (!resolved.model?.clone_only || numSteps(choice) === (config.num_steps ?? 4));
  if (!sameSettings) return made;
  // 以前生成的没记下是谁的声音，那时只有单独指定的和整体的
  return made.filter((cue) => (cue.audio_voice ?? (ownVoice(cue, resolved, catalog) || config.voice)) !== voiceOf(cue, speakers, resolved, catalog));
}
