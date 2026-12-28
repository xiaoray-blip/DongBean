/**
 * 大模型服务商预设（前端下拉用，与 server/lib/llmConfigStore.mjs 的 LLM_PROVIDER_PRESETS 对齐）。
 * 选中后自动填 baseUrl / 默认模型 / 默认 jsonMode；"自定义/Azure" 全手填。
 */
export type LlmProviderId =
  | "openai"
  | "deepseek"
  | "kimi"
  | "zhipu"
  | "qwen"
  | "openrouter"
  | "ollama"
  | "azure"
  | "custom";

export type LlmProviderPreset = {
  id: LlmProviderId;
  label: string;
  baseUrl: string;
  defaultModel: string;
  jsonMode: "auto" | "json_object" | "off";
  needsKey: boolean;
};

export const LLM_PROVIDER_PRESETS: LlmProviderPreset[] = [
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4o-mini", jsonMode: "auto", needsKey: true },
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat", jsonMode: "auto", needsKey: true },
  { id: "kimi", label: "Kimi 月之暗面", baseUrl: "https://api.moonshot.cn/v1", defaultModel: "moonshot-v1-8k", jsonMode: "auto", needsKey: true },
  { id: "zhipu", label: "智谱 GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4", defaultModel: "glm-4-flash", jsonMode: "auto", needsKey: true },
  { id: "qwen", label: "通义千问", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", defaultModel: "qwen-plus", jsonMode: "auto", needsKey: true },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", defaultModel: "", jsonMode: "auto", needsKey: true },
  { id: "ollama", label: "Ollama 本地", baseUrl: "http://127.0.0.1:11434/v1", defaultModel: "llama3.1", jsonMode: "off", needsKey: false },
  { id: "azure", label: "Azure / 自定义头", baseUrl: "", defaultModel: "", jsonMode: "auto", needsKey: true },
  { id: "custom", label: "自定义", baseUrl: "", defaultModel: "", jsonMode: "auto", needsKey: true }
];

export function findPreset(id: string | undefined): LlmProviderPreset | undefined {
  return LLM_PROVIDER_PRESETS.find((p) => p.id === id);
}
