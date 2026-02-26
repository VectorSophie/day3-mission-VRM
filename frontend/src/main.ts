import "./styles.css";
import { AvatarScene } from "./avatar/AvatarScene";
import { AudioPlaybackManager } from "./audio/AudioPlaybackManager";
import { ChatApiClient } from "./network/ChatApiClient";
import { ChatWsClient, WsClientError } from "./network/ChatWsClient";
import { ChatPanel } from "./ui/ChatPanel";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("#app not found");
}

const viewer = document.createElement("div");
viewer.className = "viewer";
viewer.innerHTML = `<canvas></canvas><div class="overlay" id="overlay"></div>`;

const panel = new ChatPanel({
  onLoadModel: async (url) => avatar.loadModel(url),
  onSendMessage: async (text) => sendMessage(text),
  onEmotionChange: (emotion) => avatar.setEmotion(emotion),
  onLightChange: (ambient, directional) => avatar.setLighting(ambient, directional)
});

app.appendChild(panel.root);
app.appendChild(viewer);

const canvas = viewer.querySelector("canvas");
if (!canvas) {
  throw new Error("canvas not found");
}

const avatar = new AvatarScene(canvas);
const overlay = viewer.querySelector("#overlay") as HTMLDivElement;

const client = new ChatApiClient({
  httpUrl: import.meta.env.VITE_BACKEND_HTTP_URL ?? "/api/v1/chat/",
  websocketUrl: import.meta.env.VITE_BACKEND_WS_URL
});
const defaultWs = `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/ws/chat`;
const wsClient = new ChatWsClient(import.meta.env.VITE_BACKEND_WS_URL ?? defaultWs);

const audioManager = new AudioPlaybackManager(
  (time, fallbackAmp) => {
    avatar.updateAudioClock(time, fallbackAmp);
  },
  () => {
    avatar.clearLipSync();
  }
);

panel.setStatus("Ready");
void avatar.loadModel("/model/sample.vrm").catch(() => {
  panel.setStatus("Default model load failed. Check /model mount.");
});

async function sendMessage(text: string): Promise<void> {
  panel.appendChat("user", text);
  panel.setStatus("Waiting for backend...");
  overlay.textContent = "";

  try {
    const result = await wsClient.sendMessage(text, {
      onToken: (token) => {
        overlay.textContent += token;
      },
      onThinking: (thinking) => {
        panel.setStatus(thinking);
      }
    });
    panel.appendChat("assistant", result.text);
    avatar.setEmotion(result.emotion);
    panel.setStatus("Streaming completed.");

    if (result.audioUrl) {
      avatar.setVisemesFromBackend(result.visemes);
      await audioManager.playFromUrl(result.audioUrl, result.visemes);
      return;
    }

    avatar.setVisemesFromBackend(result.visemes);
    panel.setStatus(
      result.visemes.length > 0
        ? "No audio_url. Applied viseme timeline without audio playback."
        : "No audio/viseme from backend. Text response only."
    );
  } catch (error) {
    if (error instanceof WsClientError && error.code === "WS_STREAM_FAILED") {
      panel.appendChat("system", "Stream interrupted. Not retrying to avoid duplicate response.");
      panel.setStatus("WebSocket interrupted. Please resend once.");
      return;
    }

    try {
      const result = await client.sendMessage(text);
      panel.appendChat("assistant", result.text);
      avatar.setEmotion(result.emotion);

      if (result.audioUrl) {
        avatar.setVisemesFromBackend(result.visemes);
        await audioManager.playFromUrl(result.audioUrl, result.visemes);
      } else {
        avatar.setVisemesFromBackend(result.visemes);
        panel.setStatus(
          result.visemes.length > 0
            ? "No audio_url. Applied viseme timeline without audio playback."
            : "No audio/viseme from backend. Text response only."
        );
      }
    } catch (fallbackError) {
      panel.appendChat("system", `Error: ${String(fallbackError)}`);
      panel.setStatus("Request failed.");
    }
  }
}
