import type { TranslationKey } from "../../lib/i18n";
import type {
  DubbingCue,
  DubbingEngineSelection,
  DubbingRunConfig,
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
  source: "", voice: "", speed: 1, referenceAudio: "", referenceText: "", quality: "standard", concurrency: 1,
};

export function readyCloneModel(models: TtsModelInfo[]): TtsModelInfo | null {
  return models.find((model) => model.status === "ready" && model.clone_only) ?? null;
}

/** 没配过音时先选好一个能直接用的，优先不联网的。 */
export function defaultChoice({ models, providers, profiles }: VoiceCatalog): VoiceChoice {
  const local = models.find((model) => model.status === "ready" && !model.clone_only);
  if (local) return { ...NO_VOICE, source: `local:${local.id}`, voice: local.default_voice_id };
  const clone = readyCloneModel(models);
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
      const model = readyCloneModel(models);
      return {
        ...empty, profile, model,
        engine: model && { kind: "local", model_id: model.id },
        voice: model?.default_voice_id ?? "",
        referenceAudio: profile.reference_audio_path,
        referenceText: profile.reference_text,
        problem: model ? null : "dubbing.cloneEngineUnavailable",
      };
    }
    const provider = providers.find((item) => item.id === profile.provider_id) ?? null;
    if (!provider || !profile.cloud_voice_id) return { ...empty, profile, provider, problem: "dubbing.cloudVoiceUnavailable" };
    if (profile.cloud_status !== "ready") return { ...empty, profile, provider, problem: "dubbing.cloudVoiceNotReady" };
    return { ...empty, profile, provider, engine: { kind: "cloud", provider_id: provider.id }, voice: profile.cloud_voice_id, problem: null };
  }

  if (choice.source.startsWith("local:")) {
    const model = models.find((item) => item.id === id && item.status === "ready");
    if (!model) return empty;
    const engine: DubbingEngineSelection = { kind: "local", model_id: model.id };
    if (!model.clone_only) return { ...empty, model, engine, voice: choice.voice, problem: null };
    return {
      ...empty, model, engine,
      voice: model.default_voice_id,
      referenceAudio: choice.referenceAudio,
      referenceText: choice.referenceText.trim(),
      problem: choice.referenceAudio && choice.referenceText.trim() ? null : "dubbing.cloneReferenceRequired",
    };
  }

  const provider = choice.source.startsWith("cloud:") && providers.find((item) => item.id === id);
  return provider ? { ...empty, provider, engine: { kind: "cloud", provider_id: provider.id }, voice: choice.voice, problem: null } : empty;
}

export const numSteps = (choice: VoiceChoice) => (choice.quality === "high" ? 8 : 4);

/** 已经生成的句子是不是就用的这套声音；不是的话可以一键重做。 */
export function madeWith(config: DubbingRunConfig, choice: VoiceChoice, resolved: ResolvedVoice): boolean {
  const { engine } = resolved;
  if (!engine || engine.kind !== config.engine.kind) return false;
  const sameEngine = engine.kind === "local" && config.engine.kind === "local"
    ? engine.model_id === config.engine.model_id
    : engine.kind === "cloud" && config.engine.kind === "cloud" && engine.provider_id === config.engine.provider_id;
  return sameEngine
    && resolved.voice === config.voice
    && Math.abs(choice.speed - config.global_speed) < 0.005
    && resolved.referenceAudio === (config.reference_audio_path ?? "")
    && (!resolved.model?.clone_only || numSteps(choice) === (config.num_steps ?? 4));
}

/** 单独给这一句指定的声音。换了引擎、对不上号的不算，照整体的来。 */
export function ownVoice(cue: DubbingCue, { model, provider }: ResolvedVoice, { models }: VoiceCatalog): string {
  const id = cue.voice_id ?? "";
  const has = (item: TtsModelInfo) => item.voices.some((voice) => voice.id === id);
  if (model) return !model.clone_only && has(model) ? id : "";
  return provider && !models.some(has) ? id : "";
}
