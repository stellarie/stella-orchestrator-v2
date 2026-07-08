import type { ChatMessage, ChatRequest, LLMClient, LLMResponse, LLMToolCall } from "./types.js";

type FetchImpl = typeof fetch;

interface ApiToolCall {
  id: string;
  function: { name: string; arguments: string };
}
interface ApiMessage {
  content?: string | null;
  reasoning_content?: string;
  tool_calls?: ApiToolCall[];
}
interface DeepSeekCompletion {
  choices: Array<{ message?: ApiMessage }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export interface DeepSeekClientOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  fetchImpl?: FetchImpl;
  thinking?: boolean;
  reasoningEffort?: "low" | "medium" | "high" | "max";
}

function toApiMessage(m: ChatMessage): Record<string, unknown> {
  if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
    return {
      role: "assistant",
      content: m.content,
      tool_calls: m.toolCalls.map((tc) => ({
        id: tc.id,
        type: "function",
        function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
      })),
    };
  }
  if (m.role === "tool") {
    return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
  }
  return { role: m.role, content: m.content };
}

function mapToolCall(tc: ApiToolCall): LLMToolCall {
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>;
  } catch {
    args = {};
  }
  return { id: tc.id, name: tc.function.name, arguments: args };
}

/** OpenAI-compatible DeepSeek chat client. `fetchImpl` is injectable so it can be tested offline. */
export class DeepSeekClient implements LLMClient {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchImpl;
  private readonly thinking: boolean;
  private readonly reasoningEffort: "low" | "medium" | "high" | "max";

  constructor(opts: DeepSeekClientOptions) {
    this.apiKey = opts.apiKey;
    this.model = opts.model ?? "deepseek-v4-pro";
    this.baseUrl = opts.baseUrl ?? "https://api.deepseek.com";
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.thinking = opts.thinking ?? true;
    this.reasoningEffort = opts.reasoningEffort ?? "high";
  }

  async chat(req: ChatRequest): Promise<LLMResponse> {
    const messages: Array<Record<string, unknown>> = [];
    if (req.system) messages.push({ role: "system", content: req.system });
    for (const m of req.messages) messages.push(toApiMessage(m));

    const body: Record<string, unknown> = {
      model: this.model,
      messages,
      reasoning_effort: this.reasoningEffort,
    };
    if (this.thinking) body.thinking = { type: "enabled" };
    if (req.tools && req.tools.length > 0) {
      body.tools = req.tools.map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));
    }

    const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`DeepSeek API ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as DeepSeekCompletion;
    const msg = data.choices[0]?.message;
    const usage = data.usage
      ? { prompt: data.usage.prompt_tokens ?? 0, completion: data.usage.completion_tokens ?? 0 }
      : undefined;
    return {
      content: msg?.content ?? "",
      reasoning: msg?.reasoning_content,
      toolCalls: (msg?.tool_calls ?? []).map(mapToolCall),
      usage,
    };
  }
}
