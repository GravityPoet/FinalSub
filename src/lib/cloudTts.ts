import type { TranslationKey } from "./i18n";
import { hasProviderSecret, setProviderSecret, type TtsProviderProfile, type TtsProviderProtocol } from "./tauri";

type ServiceFields = Pick<TtsProviderProfile, "endpoint" | "model" | "voice" | "region" | "resource_id">;

export interface TtsService {
  protocol: TtsProviderProtocol;
  label: TranslationKey;
  /** 换到这家时先填好的内容；这家用不到的留空 */
  defaults: ServiceFields;
}

export const TTS_SERVICES: TtsService[] = [
  {
    protocol: "openai-compatible", label: "models.ttsCloudProtocolOpenai",
    defaults: { endpoint: "https://api.openai.com/v1", model: "gpt-realtime-2.1-mini", voice: "marin", region: "", resource_id: "" },
  },
  {
    protocol: "azure-speech", label: "models.ttsCloudProtocolAzure",
    defaults: { endpoint: "", model: "azure-neural", voice: "zh-CN-XiaoxiaoNeural", region: "japaneast", resource_id: "" },
  },
  {
    protocol: "elevenlabs", label: "models.ttsCloudProtocolElevenlabs",
    defaults: { endpoint: "https://api.elevenlabs.io/v1", model: "eleven_multilingual_v2", voice: "21m00Tcm4TlvDq8ikWAM", region: "", resource_id: "" },
  },
  {
    protocol: "volcengine", label: "models.ttsCloudProtocolVolcengine",
    defaults: { endpoint: "", model: "", voice: "zh_female_shuangkuaisisi_uranus_bigtts", region: "", resource_id: "seed-tts-2.0" },
  },
  {
    protocol: "edge-tts", label: "models.ttsCloudProtocolEdge",
    defaults: { endpoint: "", model: "", voice: "zh-CN-XiaoxiaoNeural", region: "zh-CN", resource_id: "" },
  },
];

export const ttsServiceOf = (protocol: TtsProviderProtocol) => TTS_SERVICES.find((service) => service.protocol === protocol) ?? TTS_SERVICES[0];

/** 没起名字时就叫服务商的名字 */
export const ttsDefaultName = ({ protocol, label }: TtsService, t: (key: TranslationKey) => string) => protocol === "openai-compatible" ? "OpenAI" : t(label);

export function newTtsProvider(name: string): TtsProviderProfile {
  const [service] = TTS_SERVICES;
  return {
    id: crypto.randomUUID(),
    name,
    protocol: service.protocol,
    ...service.defaults,
    text_upload_consent: false,
    timeout_seconds: 60,
    request_concurrency: 1,
  };
}

/** 只有在“我的音色”里用豆包克隆声音时才用得到 */
export const CLONE_SECRETS = [{ field: "cloneAppId", label: "APP ID" }, { field: "cloneAccessToken", label: "Access Token" }];

function secretFields(protocol: TtsProviderProtocol): string[] {
  if (protocol === "edge-tts") return [];
  return protocol === "volcengine" ? ["apiKey", ...CLONE_SECRETS.map(({ field }) => field)] : ["apiKey"];
}

type SecretOwner = Pick<TtsProviderProfile, "id" | "protocol" | "endpoint" | "region">;

const secretProvider = (id: string) => `tts-provider-${id}`;

/** 密钥跟着实际请求的地址存，和后端的算法保持一致；还拼不出地址时为空 */
function secretAddress({ protocol, endpoint, region }: SecretOwner): string {
  if (protocol === "edge-tts") return "";
  if (protocol === "volcengine") return "https://openspeech.bytedance.com/api/v3/tts/unidirectional";
  const address = endpoint.trim().replace(/\/+$/, "");
  if (protocol !== "azure-speech" || address) return address;
  return region.trim() && `https://${region.trim()}.tts.speech.microsoft.com/cognitiveservices/v1`;
}

export async function storedTtsSecrets(profile: SecretOwner): Promise<Record<string, boolean>> {
  const address = secretAddress(profile);
  if (!address) return {};
  const fields = secretFields(profile.protocol);
  const found = await Promise.all(fields.map((field) => hasProviderSecret(secretProvider(profile.id), address, field)));
  return Object.fromEntries(fields.map((field, index) => [field, found[index]]));
}

export async function storeTtsSecrets(profile: SecretOwner, values: Record<string, string>): Promise<void> {
  for (const [field, value] of Object.entries(values)) {
    await setProviderSecret(secretProvider(profile.id), secretAddress(profile), field, value);
  }
}
