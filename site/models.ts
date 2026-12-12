// AI生成
// 这个站用哪些模型。框架自带一个 `default`：环境变量 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL 指定的模型。
// 这里再列出具名的模型（每个用自己的地址和密钥环境变量），以及每一步默认用哪个；没写的步骤用 default。
// 部署时还可以用环境变量（PREFILTER_MODEL、SCORE_MODEL……）或后台的“模型与评测”页逐步改选。
export interface ModelPreset {
  service: string;
  model: string;
  baseUrlEnv: string;
  apiKeyEnv: string;
  extra?: Record<string, unknown>;
  reasoningTokens?: number;
  jsonMode: boolean;
  vision?: boolean;
}
export const PRESETS: Record<string, ModelPreset> = {
  "glm-5.3-flash": { service: "zhipu", model: "glm-5.3-flash", baseUrlEnv: "ZHIPU_BASE_URL", apiKeyEnv: "ZHIPU_API_KEY", extra: { thinking: { type: "enabled" }, reasoning_effort: "low" }, jsonMode: true, vision: true, },
  "glm-5.3-flash-selection": { service: "zhipu", model: "glm-5.3-flash", baseUrlEnv: "ZHIPU_BASE_URL", apiKeyEnv: "ZHIPU_API_KEY", extra: { thinking: { type: "enabled", clear_thinking: false }, reasoning_effort: "high", top_p: 0.95 }, jsonMode: true, vision: true, },
  "deepseek-flash": { service: "deepseek", model: "deepseek-flash", baseUrlEnv: "DEEPSEEK_BASE_URL", apiKeyEnv: "DEEPSEEK_API_KEY", extra: { thinking: { type: "disabled" } }, jsonMode: true, },
  "deepseek-flash-think": { service: "deepseek", model: "deepseek-flash", baseUrlEnv: "DEEPSEEK_BASE_URL", apiKeyEnv: "DEEPSEEK_API_KEY", reasoningTokens: 4000, jsonMode: true, },
  "qwen3.7-flash": { service: "dashscope", model: "qwen3.7-flash", baseUrlEnv: "DASHSCOPE_BASE_URL", apiKeyEnv: "DASHSCOPE_API_KEY", extra: { enable_thinking: false }, jsonMode: true, },
  "qwen3.8-flash": { service: "dashscope", model: "qwen3.8-flash", baseUrlEnv: "DASHSCOPE_BASE_URL", apiKeyEnv: "DASHSCOPE_API_KEY", extra: { enable_thinking: false }, jsonMode: true, },
  "mimo-v2.6-flash": { service: "mimo", model: "mimo-v2.6-flash", baseUrlEnv: "XIAOMI_MIMO_BASE_URL", apiKeyEnv: "XIAOMI_MIMO_API_KEY", extra: { thinking: { type: "disabled" } }, jsonMode: true, },
  "qwen3-vl-flash": { service: "dashscope", model: "qwen3-vl-flash", baseUrlEnv: "DASHSCOPE_BASE_URL", apiKeyEnv: "DASHSCOPE_API_KEY", extra: { enable_thinking: false }, jsonMode: false, vision: true, },
};
export const DEFAULTS: Record<string, string> = {};
