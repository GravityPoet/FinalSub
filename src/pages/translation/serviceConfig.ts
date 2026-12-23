import type { Settings, TranslationProvider, TranslationStructuredOutputMode } from "../../lib/tauri";

/** 一个翻译服务能改的全部设置。两段 JSON 先当文本编辑，保存和发送时才解析。 */
export interface ServiceConfig {
  endpoint: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  headers: string;
  body: string;
  structured: TranslationStructuredOutputMode;
  echo: boolean;
  thinking: boolean;
}

const json = (value: Record<string, unknown> | undefined) => JSON.stringify(value ?? {}, null, 2);

export function readServiceConfig(settings: Settings, provider: TranslationProvider): ServiceConfig {
  const { id } = provider;
  return {
    endpoint: settings.translate_endpoints?.[id] || provider.default_endpoint || "",
    model: settings.translate_models?.[id] || "",
    systemPrompt: settings.translate_system_prompts?.[id] || "",
    userPrompt: settings.translate_user_prompts?.[id] || "",
    headers: json(settings.translate_custom_headers?.[id]),
    body: json(settings.translate_custom_body?.[id]),
    structured: settings.translate_structured_output?.[id] ?? "json_schema",
    echo: settings.translate_echo_anchoring?.[id] ?? true,
    thinking: settings.translate_enable_thinking?.[id] ?? false,
  };
}

export function writeServiceConfig(settings: Settings, id: string, config: ServiceConfig, custom: CustomParams): Settings {
  return {
    ...settings,
    translate_endpoints: { ...settings.translate_endpoints, [id]: config.endpoint.trim() },
    translate_models: { ...settings.translate_models, [id]: config.model.trim() },
    translate_system_prompts: { ...settings.translate_system_prompts, [id]: config.systemPrompt.trim() },
    translate_user_prompts: { ...settings.translate_user_prompts, [id]: config.userPrompt.trim() },
    translate_custom_headers: { ...settings.translate_custom_headers, [id]: custom.headers },
    translate_custom_body: { ...settings.translate_custom_body, [id]: custom.body },
    translate_structured_output: { ...settings.translate_structured_output, [id]: config.structured },
    translate_echo_anchoring: { ...settings.translate_echo_anchoring, [id]: config.echo },
    translate_enable_thinking: { ...settings.translate_enable_thinking, [id]: config.thinking },
  };
}

export interface CustomParams {
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export type JsonProblem = "translation.invalidJson" | "translation.jsonObjectRequired";

export function parseJsonObject(text: string): Record<string, unknown> | JsonProblem {
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return "translation.invalidJson";
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : "translation.jsonObjectRequired";
}

/** 名字里就写着会先思考的模型，参数往往关不掉。 */
export function alwaysThinks(modelName: string): boolean {
  const model = modelName.trim().toLowerCase();
  return model.includes("deepseek-reasoner")
    || model.includes("thinking-")
    || model.endsWith("-thinking")
    || model.includes("-reasoning")
    || model.endsWith("-reasoner");
}
