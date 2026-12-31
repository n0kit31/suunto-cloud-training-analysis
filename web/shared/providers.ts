export const providers = ['openai', 'claude'] as const;
export type Provider = typeof providers[number];
export const providerNames: Record<Provider, string> = { openai: 'OpenAI', claude: 'Claude' };
export const defaultModels: Record<Provider, string> = { openai: 'gpt-6.1-terra', claude: 'claude-sonnet-5-5' };

/** With a key for only one provider, the other is left out, unless it has a saved text to read. */
export function shownProviders(available: Record<Provider, boolean> | undefined, hasText: (provider: Provider) => boolean) {
  if (!providers.some((provider) => available?.[provider])) return providers;
  return providers.filter((provider) => available?.[provider] || hasText(provider));
}
