import type { BackendViseme, ChatResult } from "./types";

export type StreamHandlers = {
  onToken?: (token: string) => void;
  onThinking?: (text: string) => void;
};

type WsFailureCode = "WS_CONNECT_FAILED" | "WS_STREAM_FAILED";

export class WsClientError extends Error {
  code: WsFailureCode;

  constructor(code: WsFailureCode, message: string) {
    super(message);
    this.code = code;
  }
}

type WsEvent = {
  type?: string;
  token?: string;
  content?: string;
  text?: string;
  emotion?: "neutral" | "happy" | "sad" | "angry";
  audio_url?: string | null;
  visemes?: BackendViseme[];
  done?: boolean;
  error?: string;
};

export class ChatWsClient {
  private readonly endpoint?: string;
  private readonly sessionId: string;

  constructor(endpoint?: string) {
    this.endpoint = endpoint;
    this.sessionId = `web-${crypto.randomUUID().slice(0, 8)}`;
  }

  async sendMessage(message: string, handlers: StreamHandlers = {}): Promise<ChatResult> {
    if (!this.endpoint) {
      throw new Error("WebSocket endpoint is not configured");
    }

    return await new Promise<ChatResult>((resolve, reject) => {
      const ws = new WebSocket(this.endpoint!);
      let finalResult: ChatResult | null = null;
      let hasErrored = false;
      let hasOpened = false;

      ws.onopen = () => {
        hasOpened = true;
        ws.send(JSON.stringify({ message, session_id: this.sessionId }));
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data)) as WsEvent;
          if (data.error) {
            hasErrored = true;
            ws.close();
            reject(new Error(data.error));
            return;
          }

          if (data.type === "thinking" && data.content) {
            handlers.onThinking?.(data.content);
          }

          if (data.type === "token" && data.token) {
            handlers.onToken?.(data.token);
          }

          if (data.type === "response") {
            finalResult = {
              text: data.text ?? "",
              emotion: data.emotion ?? "neutral",
              audioUrl: data.audio_url ?? null,
              visemes: normalizeVisemes(data.visemes)
            };
          }

          if (data.type === "done" || data.done) {
            ws.close();
            if (finalResult) {
              resolve(finalResult);
            } else {
              reject(new Error("WebSocket ended without response payload"));
            }
          }
        } catch {
          hasErrored = true;
          ws.close();
          reject(new Error("Invalid websocket payload"));
        }
      };

      ws.onerror = () => {
        if (!hasErrored) {
          hasErrored = true;
          reject(new WsClientError("WS_CONNECT_FAILED", "WebSocket connection failed"));
        }
      };

      ws.onclose = () => {
        if (!hasErrored && !finalResult) {
          if (!hasOpened) {
            reject(new WsClientError("WS_CONNECT_FAILED", "WebSocket closed before open"));
            return;
          }
          reject(new WsClientError("WS_STREAM_FAILED", "WebSocket closed before response"));
        }
      };
    });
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
