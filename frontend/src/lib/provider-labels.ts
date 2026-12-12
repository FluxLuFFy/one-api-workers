// Clean display names only — API type values are unchanged.
export const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI Compatible",
  "openai-responses": "Responses API",
  claude: "Anthropic",
  "claude-to-openai": "Anthropic (via OpenAI format)",
  gemini: "Gemini",
  "azure-openai": "Azure OpenAI",
  "azure-openai-responses": "Azure Responses API",
  "openai-audio": "OpenAI Audio",
  "azure-openai-audio": "Azure Audio",
};
export const providerLabel = (type?: string) => (type ? PROVIDER_LABELS[type] ?? type : "—");
