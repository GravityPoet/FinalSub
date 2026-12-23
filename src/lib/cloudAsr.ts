import type { TranslationKey } from "./i18n";
import {
  deleteProviderSecret,
  hasProviderSecret,
  setProviderSecret,
  type CloudAsrProfile,
  type CloudAsrProtocol,
  type Settings,
} from "./tauri";

export interface AsrService {
  id: string;
  label: TranslationKey;
  protocol: CloudAsrProtocol;
  endpoint: string;
  model: string;
  /** 后端只认这一个地址，界面上就不用填了 */
  fixed?: boolean;
  /** 只有固定几档时用下拉；空数组表示没得选 */
  tiers?: Array<{ value: string; label: TranslationKey }>;
  timeout?: number;
}

export const CUSTOM_ASR_SERVICE = "custom";

export const ASR_SERVICES: AsrService[] = [
  { id: "openai", label: "models.cloudProviderOpenai", protocol: "openai-compatible", endpoint: "https://api.openai.com/v1", model: "gpt-4o-transcribe" },
  { id: "groq", label: "models.cloudProviderGroq", protocol: "openai-compatible", endpoint: "https://api.groq.com/openai/v1", model: "whisper-large-v3-turbo" },
  { id: "siliconflow", label: "models.cloudProviderSiliconflow", protocol: "openai-compatible", endpoint: "https://api.siliconflow.cn/v1", model: "FunAudioLLM/SenseVoiceSmall" },
  { id: "elevenlabs", label: "models.cloudProviderElevenlabs", protocol: "elevenlabs", endpoint: "https://api.elevenlabs.io", model: "scribe_v2" },
  { id: "deepgram", label: "models.cloudProviderDeepgram", protocol: "deepgram", endpoint: "https://api.deepgram.com", model: "nova-3" },
  { id: "gladia", label: "models.cloudProviderGladia", protocol: "gladia", endpoint: "https://api.gladia.io", model: "solaria-1" },
  { id: "volcengine", label: "models.cloudProviderVolcengine", protocol: "volcengine", endpoint: "https://openspeech.bytedance.com", model: "bigmodel" },
  {
    id: "tencent", label: "models.cloudProviderTencent", protocol: "tencent", endpoint: "https://asr.cloud.tencent.com", model: "standard", fixed: true,
    tiers: [{ value: "standard", label: "models.tierTencentStandard" }, { value: "large", label: "models.tierTencentLarge" }],
  },
  { id: "aliyun", label: "models.cloudProviderAliyun", protocol: "aliyun", endpoint: "https://nls-gateway-cn-shanghai.aliyuncs.com", model: "flash", fixed: true, tiers: [] },
  {
    id: "xfyun", label: "models.cloudProviderXfyun", protocol: "xfyun", endpoint: "https://office-api-ist-dx.iflyaisol.com", model: "autodialect", fixed: true, timeout: 300,
    tiers: [{ value: "autodialect", label: "models.tierXfyunDialect" }, { value: "autominor", label: "models.tierXfyunMinor" }],
  },
];

export const ASR_PROTOCOLS: Array<{ value: CloudAsrProtocol; label: TranslationKey }> = [
  { value: "openai-compatible", label: "models.cloudProtocolOpenai" },
  { value: "elevenlabs", label: "models.cloudProtocolElevenlabs" },
  { value: "deepgram", label: "models.cloudProtocolDeepgram" },
  { value: "gladia", label: "models.cloudProtocolGladia" },
  { value: "volcengine", label: "models.cloudProtocolVolcengine" },
];

const trimSlash = (value: string) => value.trim().replace(/\/+$/, "");

/** 按接口类型和地址认出是哪家；改模型名不影响。认不出来的算自定义。 */
export function asrServiceOf({ protocol, endpoint }: Pick<CloudAsrProfile, "protocol" | "endpoint">): AsrService | undefined {
  return ASR_SERVICES.find((service) => service.protocol === protocol && (service.fixed || service.endpoint === trimSlash(endpoint)));
}

/** 服务商控制台上就是这么写的，不翻译，方便对照着复制。 */
const SECRETS: Partial<Record<CloudAsrProtocol, Array<{ field: string; label: string }>>> = {
  tencent: [{ field: "accountId", label: "AppID" }, { field: "apiKey", label: "SecretID" }, { field: "apiSecret", label: "SecretKey" }],
  aliyun: [{ field: "accountId", label: "Appkey" }, { field: "apiKey", label: "AccessKey ID" }, { field: "apiSecret", label: "AccessKey Secret" }],
  xfyun: [{ field: "accountId", label: "APPID" }, { field: "apiKey", label: "APIKey" }, { field: "apiSecret", label: "APISecret" }],
};

export function asrSecretFields(protocol: CloudAsrProtocol): Array<{ field: string; label: string }> {
  return SECRETS[protocol] ?? [{ field: "apiKey", label: "API Key" }];
}

const LEGACY_PROFILE_ID = "legacy-default";

/** 老版本只有一份云端设置，没有实例列表。允许过上传，说明真的用过，当成一个实例来显示。 */
export function asrProfiles(settings: Settings, legacyName: string): CloudAsrProfile[] {
  if (settings.cloud_asr_profiles.length > 0) return settings.cloud_asr_profiles;
  if (!settings.cloud_asr_upload_consent) return [];
  return [{
    id: LEGACY_PROFILE_ID,
    name: legacyName,
    protocol: settings.cloud_asr_protocol,
    endpoint: settings.cloud_asr_endpoint,
    model: settings.cloud_asr_model,
    upload_consent: settings.cloud_asr_upload_consent,
    timeout_seconds: settings.cloud_asr_timeout_seconds,
    retry_times: settings.cloud_asr_retry_times,
    request_concurrency: settings.cloud_asr_request_concurrency,
    request_interval_ms: settings.cloud_asr_request_interval_ms,
  }];
}

/** 任务实际会用的那一个；没指定或指定的已经不在了，就是第一个。 */
export function defaultAsrId(settings: Settings, profiles: CloudAsrProfile[]): string {
  return (profiles.find((profile) => profile.id === settings.cloud_asr_active_profile_id) ?? profiles[0])?.id ?? "";
}

/** 写回设置：实例列表之外，还有一份老字段要跟着默认实例走。一个都不剩时收回上传许可。 */
export function withAsrProfiles(settings: Settings, profiles: CloudAsrProfile[], defaultId: string): Settings {
  const active = profiles.find((profile) => profile.id === defaultId) ?? profiles[0];
  if (!active) return { ...settings, cloud_asr_profiles: [], cloud_asr_active_profile_id: "", cloud_asr_upload_consent: false };
  return {
    ...settings,
    cloud_asr_profiles: profiles,
    cloud_asr_active_profile_id: active.id,
    cloud_asr_protocol: active.protocol,
    cloud_asr_endpoint: active.endpoint,
    cloud_asr_model: active.model,
    cloud_asr_upload_consent: active.upload_consent,
    cloud_asr_timeout_seconds: active.timeout_seconds,
    cloud_asr_retry_times: active.retry_times,
    cloud_asr_request_concurrency: active.request_concurrency,
    cloud_asr_request_interval_ms: active.request_interval_ms,
  };
}

export const DEFAULT_ASR_TIMEOUT = 120;

export function newAsrProfile(name: string): CloudAsrProfile {
  const [service] = ASR_SERVICES;
  return {
    id: `cloud-${crypto.randomUUID()}`,
    name,
    protocol: service.protocol,
    endpoint: service.endpoint,
    model: service.model,
    upload_consent: false,
    timeout_seconds: DEFAULT_ASR_TIMEOUT,
    retry_times: 1,
    request_concurrency: 1,
    request_interval_ms: 0,
  };
}

const secretProvider = (protocol: CloudAsrProtocol) => `cloud-asr-${protocol}`;

/** 密钥跟着“实例 + 接口地址”存；老实例只按地址存。 */
function secretScope(id: string, endpoint: string): string {
  const address = endpoint.trim();
  return !id.trim() || id === LEGACY_PROFILE_ID ? address : `profile:${id.trim()}|${address}`;
}

type SecretOwner = Pick<CloudAsrProfile, "id" | "protocol" | "endpoint">;

export async function storedAsrSecrets({ id, protocol, endpoint }: SecretOwner): Promise<Record<string, boolean>> {
  const provider = secretProvider(protocol);
  const address = endpoint.trim();
  const scope = secretScope(id, address);
  const found: Record<string, boolean> = {};
  if (!address) return found;
  await Promise.all(asrSecretFields(protocol).map(async ({ field }) => {
    found[field] = await hasProviderSecret(provider, scope, field)
      || (scope !== address && await hasProviderSecret(provider, address, field));
  }));
  return found;
}

export async function storeAsrSecrets({ id, protocol, endpoint }: SecretOwner, values: Record<string, string>): Promise<void> {
  for (const [field, value] of Object.entries(values)) {
    await setProviderSecret(secretProvider(protocol), secretScope(id, endpoint), field, value);
  }
}

/** 删实例时把它名下的密钥一起清掉；只按地址存的老密钥可能还有别的实例在用，不动。 */
export async function forgetAsrSecrets({ id, protocol, endpoint }: SecretOwner): Promise<void> {
  if (id === LEGACY_PROFILE_ID) return;
  await Promise.all(asrSecretFields(protocol).map(({ field }) => deleteProviderSecret(secretProvider(protocol), secretScope(id, endpoint), field)));
}
