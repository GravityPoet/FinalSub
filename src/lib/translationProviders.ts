import type { Locale } from "./i18n";
import { getSettings, hasProviderSecret, listTranslationProviders, type Settings, type TranslationProvider } from "./tauri";

export const CUSTOM_OPENAI_PROVIDER_ID = "custom-openai";

// 后端 builtin_providers 的 name 为中文；英文与日文界面按 id 覆盖显示名，品牌名保持原样。
const DISPLAY_NAMES_EN: Record<string, string> = {
  "auto-free": "Free Translation · Auto Fallback",
  baidu: "Baidu Translate",
  google: "Google Translate",
  aliyun: "Alibaba Cloud Translate",
  volc: "Volcengine Translate",
  doubao: "Doubao Translate",
  niutrans: "NiuTrans",
  tencent: "Tencent Translate",
  xunfei: "iFlytek Translate",
  azure: "Microsoft Translator",
  deepseek: "DeepSeek",
  siliconflow: "SiliconFlow",
  qwen: "Qwen",
  [CUSTOM_OPENAI_PROVIDER_ID]: "Custom OpenAI-Compatible",
};

export function providerDisplayName(provider: Pick<TranslationProvider, "id" | "name">, locale: Locale): string {
  return locale === "zh" ? provider.name : (DISPLAY_NAMES_EN[provider.id] ?? provider.name);
}

/** 与后端 required_secret_fields 保持一致：缺任何一项，翻译阶段都会直接失败。 */
export function requiredSecretFields(providerId: string): string[] {
  switch (providerId) {
    case "baidu":
      return ["appId", "secretKey"];
    case "google":
    case "doubao":
    case "deepseek":
    case "deerapi":
    case "gemini":
    case "siliconflow":
    case "qwen":
    case CUSTOM_OPENAI_PROVIDER_ID:
    case "azure":
    case "azureopenai":
    case "niutrans":
      return ["apiKey"];
    case "aliyun":
    case "volc":
      return ["accessKeyId", "accessKeySecret"];
    case "tencent":
      return ["secretId", "secretKey"];
    case "xunfei":
      return ["appId", "apiKey", "apiSecret"];
    default:
      return [];
  }
}

export interface TranslationServiceStatus {
  /** 还没选过服务时是 null */
  provider: TranslationProvider | null;
  /** false 表示一定会在翻译那一步失败；设置了备用服务商时不下这个结论。 */
  ready: boolean;
}

async function keysStored(provider: TranslationProvider, settings: Settings): Promise<boolean> {
  if (!provider.requires_api_key) return true;
  const endpoint = settings.translate_endpoints?.[provider.id] || provider.default_endpoint || "";
  const required = requiredSecretFields(provider.id);
  const stored = await Promise.all(
    (required.length ? required : provider.secret_fields).map((field) => hasProviderSecret(provider.id, endpoint, field)),
  );
  return required.length ? stored.every(Boolean) : stored.some(Boolean);
}

/** 地址、模型、密钥都填了的服务，列表里会亮一个绿点。 */
export async function configuredServices(providers: TranslationProvider[], settings: Settings): Promise<Set<string>> {
  const checks = await Promise.all(providers.map(async (provider) => {
    if (!provider.implemented) return false;
    if (provider.requires_model && !settings.translate_models?.[provider.id]) return false;
    if (provider.requires_endpoint && !(settings.translate_endpoints?.[provider.id] || provider.default_endpoint)) return false;
    return keysStored(provider, settings).catch(() => false);
  }));
  return new Set(providers.filter((_, index) => checks[index]).map((provider) => provider.id));
}

/** 开工前先看翻译服务能不能用，免得听写跑完才发现没选服务或没填密钥。 */
export async function checkTranslationService(knownSettings?: Settings): Promise<TranslationServiceStatus> {
  const [settings, providers] = await Promise.all([knownSettings ?? getSettings(), listTranslationProviders()]);
  const provider = providers.find((item) => item.id === settings.translate_provider);
  if (!provider) return { provider: null, ready: false };
  return { provider, ready: Boolean(settings.translate_fallback_providers?.length) || await keysStored(provider, settings) };
}
