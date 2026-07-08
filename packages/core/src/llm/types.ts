export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface LLMToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatMessage {
  role: ChatRole;
  content: string;
  toolCallId?: string;
  toolCalls?: LLMToolCall[];
}

export interface LLMToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LLMResponse {
  content: string;
  toolCalls: LLMToolCall[];
  reasoning?: string;
  usage?: { prompt: number; completion: number };
}

export interface ChatRequest {
  system?: string;
  messages: ChatMessage[];
  tools?: LLMToolSchema[];
}

export interface LLMClient {
  chat(req: ChatRequest): Promise<LLMResponse>;
}
