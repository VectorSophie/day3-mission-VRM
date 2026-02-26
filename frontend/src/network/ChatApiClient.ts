import type {
  BackendChatResponse,
  BackendViseme,
  ChatClientConfig,
  ChatResult,
  LegacyChatResponse
} from "./types";

type LegacySseEvent = {
  type: "thinking" | "tool" | "token" | "response" | "error" | "done";
  content?: string;
  emotion?: "neutral" | "happy" | "sad" | "angry";
  error?: string;
};

const cleanBase = (url: string) => url.replace(/\/+$/, "");

export class ChatApiClient {
  private readonly config: ChatClientConfig;
  private sessionId: string;

  constructor(config: ChatClientConfig) {
    this.config = config;
    this.sessionId = `web-${crypto.randomUUID().slice(0, 8)}`;
  }

  async sendMessage(message: string): Promise<ChatResult> {
    const primaryUrl = this.config.httpUrl;
    try {
      return await this.callPrimary(primaryUrl, message);
    } catch {
      const fallbackUrl = `${cleanBase(primaryUrl)}/stream`;
      return this.callLegacySse(fallbackUrl, message);
    }
  }

  private async callPrimary(url: string, message: string): Promise<ChatResult> {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, session_id: this.sessionId })
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const payload = (await response.json()) as BackendChatResponse | LegacyChatResponse;
    if ("text" in payload) {
      return {
        text: payload.text,
        emotion: payload.emotion ?? "neutral",
        audioUrl: payload.audio_url ?? null,
        visemes: normalizeVisemes(payload.visemes)
      };
    }

    return {
      text: payload.message,
      emotion: "neutral",
      audioUrl: null,
      visemes: []
    };
  }

  private async callLegacySse(url: string, message: string): Promise<ChatResult> {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, session_id: this.sessionId })
    });
    if (!response.ok || !response.body) {
      throw new Error(`SSE fallback failed: ${response.status}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalText = "";
    let finalEmotion: "neutral" | "happy" | "sad" | "angry" = "neutral";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const line = frame
          .split("\n")
          .find((entry) => entry.startsWith("data: "));
        if (!line) continue;
        const raw = line.slice(6);
        const event = JSON.parse(raw) as LegacySseEvent;
        if (event.type === "response") {
          finalText = event.content ?? finalText;
          finalEmotion = event.emotion ?? finalEmotion;
        }
        if (event.type === "error") {
          throw new Error(event.error ?? "stream error");
        }
      }
    }

    return {
      text: finalText,
      emotion: finalEmotion,
      audioUrl: null,
      visemes: []
    };
  }
}

function normalizeVisemes(visemes: BackendViseme[] | undefined): BackendViseme[] {
  if (!visemes) return [];
  return visemes
    .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end))
    .map((item) => ({
      phoneme: item.phoneme.toLowerCase(),
      start: Math.max(0, item.start),
      end: Math.max(item.start, item.end)
    }))
    .sort((a, b) => a.start - b.start);
}
