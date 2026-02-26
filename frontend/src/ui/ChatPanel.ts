type PanelHandlers = {
  onLoadModel: (url: string) => Promise<void>;
  onSendMessage: (text: string) => Promise<void>;
  onEmotionChange: (emotion: "neutral" | "happy" | "sad" | "angry") => void;
  onLightChange: (ambient: number, directional: number) => void;
};

export class ChatPanel {
  readonly root: HTMLElement;
  private readonly logEl: HTMLDivElement;
  private readonly messageEl: HTMLTextAreaElement;
  private readonly modelUrlEl: HTMLInputElement;
  private readonly sendBtn: HTMLButtonElement;
  private readonly statusEl: HTMLDivElement;
  private readonly emotionSelect: HTMLSelectElement;
  private readonly ambientEl: HTMLInputElement;
  private readonly directionalEl: HTMLInputElement;

  constructor(private readonly handlers: PanelHandlers) {
    this.root = document.createElement("div");
    this.root.className = "panel";

    this.root.innerHTML = `
      <h1>Lumi ChatVRM Frontend</h1>
      <p class="subtitle">Gradio-like chat feel with VRM avatar view</p>
      <div class="group">
        <label>VRM URL</label>
        <input id="model-url" value="/model/sample.vrm" />
        <button id="load-model">Load Model</button>
      </div>
      <div class="group">
        <label>Message</label>
        <textarea id="message-text" placeholder="Ask something..."></textarea>
        <button id="send-btn">Send</button>
      </div>
      <div class="group">
        <label>Emotion</label>
        <select id="emotion">
          <option value="neutral">neutral</option>
          <option value="happy">happy</option>
          <option value="sad">sad</option>
          <option value="angry">angry</option>
        </select>
      </div>
      <div class="group">
        <label>Ambient Light</label>
        <input id="ambient-light" type="range" min="0" max="1" step="0.05" value="0.45" />
        <label>Directional Light</label>
        <input id="directional-light" type="range" min="0" max="1.2" step="0.05" value="0.7" />
      </div>
      <div id="status" class="group"></div>
      <div class="chat-log" id="chat-log"></div>
    `;

    this.logEl = this.root.querySelector("#chat-log") as HTMLDivElement;
    this.messageEl = this.root.querySelector("#message-text") as HTMLTextAreaElement;
    this.modelUrlEl = this.root.querySelector("#model-url") as HTMLInputElement;
    this.sendBtn = this.root.querySelector("#send-btn") as HTMLButtonElement;
    this.statusEl = this.root.querySelector("#status") as HTMLDivElement;
    this.emotionSelect = this.root.querySelector("#emotion") as HTMLSelectElement;
    this.ambientEl = this.root.querySelector("#ambient-light") as HTMLInputElement;
    this.directionalEl = this.root.querySelector("#directional-light") as HTMLInputElement;

    const loadBtn = this.root.querySelector("#load-model") as HTMLButtonElement;
    loadBtn.onclick = async () => {
      try {
        this.setStatus("Loading VRM...");
        await this.handlers.onLoadModel(this.modelUrlEl.value.trim());
        this.setStatus("VRM loaded.");
      } catch (err) {
        this.setStatus(`Model load failed: ${String(err)}`);
      }
    };

    this.sendBtn.onclick = async () => {
      const text = this.messageEl.value.trim();
      if (!text) return;
      this.sendBtn.disabled = true;
      try {
        await this.handlers.onSendMessage(text);
        this.messageEl.value = "";
      } finally {
        this.sendBtn.disabled = false;
      }
    };

    this.emotionSelect.onchange = () => {
      this.handlers.onEmotionChange(this.emotionSelect.value as "neutral" | "happy" | "sad" | "angry");
    };

    const syncLight = () => {
      this.handlers.onLightChange(Number(this.ambientEl.value), Number(this.directionalEl.value));
    };
    this.ambientEl.oninput = syncLight;
    this.directionalEl.oninput = syncLight;
  }

  appendChat(role: "user" | "assistant" | "system", text: string): void {
    const row = document.createElement("p");
    row.className = `chat-row chat-${role}`;
    row.innerHTML = `<strong>${role}</strong>: ${escapeHtml(text)}`;
    this.logEl.appendChild(row);
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  setStatus(text: string): void {
    this.statusEl.textContent = text;
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
