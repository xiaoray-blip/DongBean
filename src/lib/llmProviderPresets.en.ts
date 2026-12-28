import type { LlmProviderPreset } from "./llmProviderPresets";

/** English labels only — URLs/models unchanged. */
export const LLM_PROVIDER_PRESETS_EN: LlmProviderPreset[] = [
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4o-mini", jsonMode: "auto", needsKey: true },
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat", jsonMode: "auto", needsKey: true },
  { id: "kimi", label: "Kimi (Moonshot)", baseUrl: "https://api.moonshot.cn/v1", defaultModel: "moonshot-v1-8k", jsonMode: "auto", needsKey: true },
  { id: "zhipu", label: "Zhipu GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4", defaultModel: "glm-4-flash", jsonMode: "auto", needsKey: true },
  { id: "qwen", label: "Qwen (Tongyi)", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", defaultModel: "qwen-plus", jsonMode: "auto", needsKey: true },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", defaultModel: "", jsonMode: "auto", needsKey: true },
  { id: "ollama", label: "Ollama (local)", baseUrl: "http://127.0.0.1:11434/v1", defaultModel: "llama3.1", jsonMode: "off", needsKey: false },
  { id: "azure", label: "Azure / custom headers", baseUrl: "", defaultModel: "", jsonMode: "auto", needsKey: true },
  { id: "custom", label: "Custom", baseUrl: "", defaultModel: "", jsonMode: "auto", needsKey: true }
];
