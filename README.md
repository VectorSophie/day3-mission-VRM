# Day 3 Mission

## Overview

This repository now uses a ChatVRM-based web frontend (under `frontend/`) while preserving the existing FastAPI + LangGraph backend.

- Backend: `app/` (unchanged orchestration flow)
- Frontend: `frontend/` (Three.js + WebVRM modular client)
- VRM model source: `model/sample.vrm`

## Architecture

```text
Browser (ChatVRM-style UI)
  ├─ /src/ui (chat panel, controls)
  ├─ /src/network (HTTP + optional WS adapters)
  ├─ /src/audio (Web Audio playback manager)
  └─ /src/avatar (VRM scene + lip sync + emotion)
        ↓
FastAPI /api/v1/chat and /api/v1/chat/stream
        ↓
LangGraph + LLM + Tools
```

### Data Flow Diagram

```text
User text
  -> ChatPanel
  -> ChatApiClient.sendMessage()
  -> POST /api/v1/chat/ (fallback: /api/v1/chat/stream)
  -> Backend reply (message/text, optional audio_url, optional visemes)
  -> UI append assistant text
  -> AudioPlaybackManager plays audio_url if present
  -> LipSyncController maps visemes (a/i/u/e/o) to VRM expressions (aa/ih/ou/ee/oh)
  -> AvatarScene render loop updates blendshapes + idle + blink
```

## Frontend Module Layout

```text
frontend/
  src/
    avatar/
      AvatarScene.ts
      LipSyncController.ts
    network/
      ChatApiClient.ts
      ChatWsClient.ts
      types.ts
    audio/
      AudioPlaybackManager.ts
    ui/
      ChatPanel.ts
    main.ts
    styles.css
```

## Lip Sync Timing

- Backend viseme timeline uses `{ phoneme, start, end }` seconds.
- `AudioPlaybackManager` drives a non-blocking clock from `AudioContext.currentTime`.
- `LipSyncController` computes active viseme per frame and interpolates with smoothing (`current += (target-current)*factor`).
- If visemes are absent, fallback mouth movement uses real-time waveform amplitude.
- End of playback resets all mouth blendshapes to neutral.

## Backend/Runtime Changes

- Gradio mount removed from runtime path in `app/main.py`.
- Static model serving added: `/model` -> `day3-mission/model`.
- Static frontend serving added when `frontend/dist` exists: `/ui`.
- Existing backend API contract remains available (`/api/v1/chat`, `/api/v1/chat/stream`).

## Setup

### 1) Backend

```bash
uv sync
cp .env.example .env
uv run uvicorn app.main:app --reload
```

### 2) Frontend (dev)

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

- Default frontend URL: `http://localhost:5173`
- Default backend URL in `.env`: `http://localhost:8000/api/v1/chat/`

### 3) Frontend build + FastAPI static serving

```bash
cd frontend
npm run build
```

Then open `http://localhost:8000/ui`.

## Environment Example

`frontend/.env.example`:

```bash
VITE_BACKEND_HTTP_URL=http://localhost:8000/api/v1/chat/
VITE_BACKEND_WS_URL=
```

## Dependency List

- Backend: FastAPI, LangGraph, LangChain, Uvicorn, Pydantic
- Frontend: Vite, TypeScript, Three.js, `@pixiv/three-vrm`

## Testing Strategy

- Backend regression: keep existing pytest suite (`tests/`).
- Frontend smoke tests:
  - Load `/model/sample.vrm`
  - Send message and verify assistant text appears
  - Verify render loop remains responsive while request is pending
  - Verify lip sync works with visemes and fallback mode
- Performance checks (i5 + integrated GPU target):
  - Keep DPR capped to 2
  - Avoid blocking operations in render loop
  - Lazy model load only when requested

## Extensibility Notes

- `ChatApiClient` isolates backend contract adaptation.
- `ChatWsClient` can be enabled when `/ws/chat` becomes available.
- `AvatarScene.setEmotion()` is ready for future emotional blending.
- `AudioPlaybackManager` can be swapped for streaming audio without changing UI code.
