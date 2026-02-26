export type BackendViseme = {
  phoneme: string;
  start: number;
  end: number;
};

export type BackendChatResponse = {
  text: string;
  emotion?: "neutral" | "happy" | "sad" | "angry";
  audio_url?: string | null;
  visemes?: BackendViseme[];
};

export type LegacyChatResponse = {
  message: string;
  tool_used?: string | null;
};

export type ChatResult = {
  text: string;
  emotion: "neutral" | "happy" | "sad" | "angry";
  audioUrl: string | null;
  visemes: BackendViseme[];
};

export type ChatClientConfig = {
  httpUrl: string;
  websocketUrl?: string;
};
