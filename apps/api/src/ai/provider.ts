/**
 * The two AI back ends OpenSplit can use for receipts:
 * - Anthropic (Messages API, structured JSON output), and
 * - any OpenAI-compatible chat completions endpoint (OpenAI itself, or a
 *   router such as Bridge or OpenRouter, or a self-hosted model server).
 * Both are plain fetch calls, so the Worker needs no SDK.
 */

export type ProviderKind = 'anthropic' | 'openai';

export interface AiConfig {
  provider: ProviderKind;
  apiKey: string;
  model: string;
  /** Base URL ending in /v1. Default: the provider's own API. Set it for a router or a self-hosted server. */
  baseUrl?: string | undefined;
}

export interface ImageInput {
  /** image/jpeg, image/png, image/webp or image/gif. */
  mediaType: string;
  base64: string;
}

export interface JsonRequest {
  system: string;
  text: string;
  image?: ImageInput | undefined;
  /** JSON schema the answer must follow (strict: every property required, no extra properties). */
  schema: Record<string, unknown>;
  schemaName: string;
  maxTokens?: number;
}

export interface JsonResponse {
  data: unknown;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export class AiError extends Error {
  constructor(
    readonly code: 'ai_failed' | 'ai_refused' | 'ai_bad_key' | 'ai_rate_limited',
    message: string,
  ) {
    super(message);
  }
}

export const DEFAULT_MODELS: Record<ProviderKind, { scan: string; retry: string }> = {
  anthropic: { scan: 'claude-sonnet-5-5', retry: 'claude-opus-5-5' },
  openai: { scan: 'gpt-5.5', retry: 'gpt-5.5' },
};

/** US dollars per million tokens (input, output). Unknown models cost 0 in our books. */
const PRICES: Record<string, [number, number]> = {
  'claude-sonnet-5-5': [2, 10],
  'claude-opus-5-5': [4, 20],
  'claude-haiku-5-5': [0.1, 0.5],
  'anthropic/claude-sonnet-5.5': [2, 10],
  'anthropic/claude-opus-5.5': [4, 20],
};

/** Cost of one call in millionths of a dollar. */
export function costMicros(model: string, inputTokens: number, outputTokens: number): number {
  const price = PRICES[model];
  if (!price) return 0;
  return Math.round(inputTokens * price[0] + outputTokens * price[1]);
}

function statusError(status: number, body: string): AiError {
  if (status === 401 || status === 403) return new AiError('ai_bad_key', `the AI provider refused the key (${status})`);
  if (status === 429) return new AiError('ai_rate_limited', 'the AI provider is busy; try again in a minute');
  return new AiError('ai_failed', `AI provider returned ${status}: ${body.slice(0, 200)}`);
}

async function callAnthropic(config: AiConfig, request: JsonRequest, fetcher: typeof fetch): Promise<JsonResponse> {
  const content: unknown[] = [];
  if (request.image) {
    content.push({ type: 'image', source: { type: 'base64', media_type: request.image.mediaType, data: request.image.base64 } });
  }
  content.push({ type: 'text', text: request.text });
  // A router (Bridge, for example) serves the same Messages API under its own base URL.
  const base = (config.baseUrl ?? 'https://api.anthropic.com/v1').replace(/\/+$/, '');
  const response = await fetcher(`${base}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': config.apiKey, 'anthropic-version': '2026-10-21' },
    body: JSON.stringify({
      model: config.model,
      max_tokens: request.maxTokens ?? 8000,
      system: request.system,
      messages: [{ role: 'user', content }],
      output_config: { format: { type: 'json_schema', schema: request.schema }, effort: 'medium' },
    }),
  });
  const text = await response.text();
  if (!response.ok) throw statusError(response.status, text);
  const body = JSON.parse(text) as {
    stop_reason?: string;
    content?: { type: string; text?: string }[];
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  if (body.stop_reason === 'refusal') throw new AiError('ai_refused', 'the model would not read this image');
  const answer = body.content?.find((block) => block.type === 'text')?.text;
  if (!answer) throw new AiError('ai_failed', 'the model gave no answer');
  return {
    data: JSON.parse(answer) as unknown,
    model: config.model,
    inputTokens: body.usage?.input_tokens ?? 0,
    outputTokens: body.usage?.output_tokens ?? 0,
  };
}

/** Some OpenAI-compatible servers wrap JSON in a ```json block even when asked for a schema. */
export function stripFence(text: string): string {
  const match = /^\s*```(?:json)?\s*\n?([\s\S]*?)\n?\s*```\s*$/.exec(text);
  return match ? match[1]! : text;
}

async function callOpenAi(config: AiConfig, request: JsonRequest, fetcher: typeof fetch): Promise<JsonResponse> {
  const base = (config.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  const content: unknown[] = [];
  if (request.image) content.push({ type: 'image_url', image_url: { url: `data:${request.image.mediaType};base64,${request.image.base64}` } });
  content.push({ type: 'text', text: request.text });
  const response = await fetcher(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify({
      model: config.model,
      max_completion_tokens: request.maxTokens ?? 8000,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content },
      ],
      response_format: { type: 'json_schema', json_schema: { name: request.schemaName, schema: request.schema, strict: true } },
    }),
  });
  const text = await response.text();
  if (!response.ok) throw statusError(response.status, text);
  const body = JSON.parse(text) as {
    choices?: { message?: { content?: string | null; refusal?: string | null } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const message = body.choices?.[0]?.message;
  if (message?.refusal) throw new AiError('ai_refused', 'the model would not read this image');
  if (!message?.content) throw new AiError('ai_failed', 'the model gave no answer');
  return {
    data: JSON.parse(stripFence(message.content)) as unknown,
    model: config.model,
    inputTokens: body.usage?.prompt_tokens ?? 0,
    outputTokens: body.usage?.completion_tokens ?? 0,
  };
}

/** Ask for JSON that follows `request.schema`. The caller still validates it (zod). */
export async function askJson(config: AiConfig, request: JsonRequest, fetcher: typeof fetch = fetch): Promise<JsonResponse> {
  try {
    return config.provider === 'anthropic' ? await callAnthropic(config, request, fetcher) : await callOpenAi(config, request, fetcher);
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (error instanceof SyntaxError) throw new AiError('ai_failed', 'the model answer was not valid JSON');
    throw new AiError('ai_failed', error instanceof Error ? error.message : 'AI call failed');
  }
}

/** Base64 for a binary body, in chunks (a big image would overflow String.fromCharCode). */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
