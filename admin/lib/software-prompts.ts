import defaults from "./software-prompt-defaults.json";

export const DEFAULT_SOFTWARE_PROMPTS = defaults;
export const MAX_SYSTEM_PROMPT_LENGTH = 30000;
export type SoftwarePromptRole = "orchestrator" | "subagent";
export type SoftwarePrompts = Record<SoftwarePromptRole, string>;

export function systemPromptError(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return "System prompt must not be empty.";
  if (value.length > MAX_SYSTEM_PROMPT_LENGTH) return `System prompt must be at most ${MAX_SYSTEM_PROMPT_LENGTH.toLocaleString()} characters.`;
  return null;
}

export function isSoftwarePrompts(value: unknown): value is SoftwarePrompts {
  return typeof value === "object" && value !== null &&
    "orchestrator" in value && !systemPromptError(value.orchestrator) &&
    "subagent" in value && !systemPromptError(value.subagent);
}
