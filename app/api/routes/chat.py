from collections.abc import AsyncIterator
from importlib import import_module
from typing import Any, AsyncGenerator, Literal, Protocol, cast
from uuid import uuid4

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import Response, StreamingResponse
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage, HumanMessage
from loguru import logger

from app.core.config import settings
from app.graph import get_lumi_graph
from app.schemas.chat import ChatRequest, ChatResponse, StreamEvent, Viseme

router = APIRouter()

EmotionKey = Literal["neutral", "happy", "sad", "angry"]

SESSION_STORE: dict[str, list[BaseMessage]] = {}
AUDIO_STORE: dict[str, tuple[bytes, str]] = {}


class _GraphRunner(Protocol):
    async def ainvoke(self, state: dict[str, Any]) -> dict[str, Any]: ...

    def astream(
        self, state: dict[str, Any], stream_mode: list[str]
    ) -> AsyncIterator[tuple[str, Any]]: ...


def _normalize_emotion(value: str | None) -> EmotionKey:
    if value in {"neutral", "happy", "sad", "angry"}:
        return cast(EmotionKey, value)
    return "neutral"


def _generate_visemes(text: str) -> list[Viseme]:
    visemes: list[Viseme] = []
    t = 0.0
    step = 0.11
    for ch in text.lower():
        if ch in {"a", "i", "u", "e", "o"}:
            if ch == "a":
                phoneme: Literal["a", "i", "u", "e", "o"] = "a"
            elif ch == "i":
                phoneme = "i"
            elif ch == "u":
                phoneme = "u"
            elif ch == "e":
                phoneme = "e"
            else:
                phoneme = "o"
            start = round(t, 3)
            end = round(t + step, 3)
            visemes.append(Viseme(phoneme=phoneme, start=start, end=end))
            t += step
        elif ch.isspace():
            t += 0.03
        else:
            t += 0.02
    return visemes


async def _maybe_synthesize_audio_url(text: str) -> str | None:
    if settings.tts_provider != "edge":
        return None

    try:
        edge_tts = import_module("edge_tts")
    except ImportError:
        logger.warning("edge-tts 미설치로 audio_url 생성을 건너뜁니다.")
        return None

    try:
        communicate = edge_tts.Communicate(text=text, voice=settings.edge_tts_voice)
        audio = bytearray()
        async for chunk in communicate.stream():
            if chunk.get("type") == "audio":
                audio.extend(chunk.get("data", b""))
    except Exception as exc:
        logger.warning(f"TTS 생성 실패, audio_url 없이 응답합니다: {exc}")
        return None

    if not audio:
        return None

    audio_id = uuid4().hex
    AUDIO_STORE[audio_id] = (bytes(audio), "audio/mpeg")
    return f"/api/v1/chat/audio/{audio_id}"


async def _run_graph(
    message: str, session_id: str, user_id: str | None
) -> dict[str, Any]:
    graph = cast(_GraphRunner, cast(object, get_lumi_graph()))
    history = SESSION_STORE.get(session_id, [])
    new_message = HumanMessage(content=message)
    initial_state = {
        "messages": history + [new_message],
        "intent": None,
        "retrieved_docs": [],
        "tool_name": None,
        "tool_args": None,
        "tool_result": None,
        "emotion": None,
        "session_id": session_id,
        "user_id": user_id,
    }

    final_state = await graph.ainvoke(initial_state)
    messages = final_state["messages"]
    if len(messages) < 2:
        raise ValueError("응답 메시지가 없습니다.")

    ai_response = messages[-1].content
    SESSION_STORE.setdefault(session_id, []).extend(
        [new_message, AIMessage(content=ai_response)]
    )
    return {
        "text": ai_response,
        "tool_used": final_state.get("tool_name"),
        "emotion": final_state.get("emotion") or "neutral",
    }


@router.get("/audio/{audio_id}")
async def get_audio(audio_id: str) -> Response:
    if audio_id not in AUDIO_STORE:
        raise HTTPException(status_code=404, detail="audio not found")
    payload, mime = AUDIO_STORE[audio_id]
    return Response(content=payload, media_type=mime)


@router.post("/", response_model=ChatResponse)
async def chat(request: ChatRequest) -> ChatResponse:
    logger.info(f"📩 채팅 요청: session={request.session_id}")
    try:
        result = await _run_graph(request.message, request.session_id, request.user_id)
        text = result["text"]
        visemes = _generate_visemes(text)
        audio_url = await _maybe_synthesize_audio_url(text)
        return ChatResponse(
            message=text,
            text=text,
            emotion=result["emotion"],
            audio_url=audio_url,
            visemes=visemes,
            tool_used=result["tool_used"],
            cached=False,
        )
    except Exception as exc:
        logger.error(f"채팅 처리 오류: {exc}")
        raise HTTPException(status_code=500, detail=str(exc))


async def stream_with_status(
    message: str,
    session_id: str,
    user_id: str | None = None,
) -> AsyncGenerator[
    tuple[str | None, str | None, str | None, str | None, str | None], None
]:
    graph = cast(_GraphRunner, cast(object, get_lumi_graph()))
    session_id = session_id or "default"
    history = SESSION_STORE.get(session_id, [])
    new_message = HumanMessage(content=message)

    initial_state = {
        "messages": history + [new_message],
        "intent": None,
        "retrieved_docs": [],
        "tool_name": None,
        "tool_args": None,
        "tool_result": None,
        "emotion": None,
        "session_id": session_id,
        "user_id": user_id,
    }

    final_response = ""
    final_tool_name = None
    final_emotion: EmotionKey = "neutral"
    node_status = {
        "router": "🔀 루미 생각 중...",
        "rag": "📚 정보 찾는 중...",
        "tool": "🔧 Tool 실행 중...",
        "response": "💬 답변 정리 중...",
    }

    async for mode, event in graph.astream(
        initial_state, stream_mode=["updates", "messages"]
    ):
        if mode == "updates":
            for node_name, node_output in event.items():
                status_msg = node_status.get(node_name)
                if status_msg:
                    yield (status_msg, None, None, None, None)
                if isinstance(node_output, dict):
                    tool_name = node_output.get("tool_name")
                    if tool_name:
                        final_tool_name = tool_name
                    emotion = node_output.get("emotion")
                    if isinstance(emotion, str):
                        final_emotion = _normalize_emotion(emotion)
                    for msg in node_output.get("messages") or []:
                        if isinstance(msg, AIMessage):
                            content = msg.content
                            if isinstance(content, str):
                                final_response = content

        elif mode == "messages":
            msg, meta = event
            node_name = (
                (meta or {}).get("langgraph_node") if isinstance(meta, dict) else None
            )
            if node_name and node_name != "response":
                continue
            if isinstance(msg, AIMessageChunk):
                token = msg.content if isinstance(msg.content, str) else ""
                if token:
                    final_response += token
                    yield (None, token, None, None, None)
            elif isinstance(msg, AIMessage):
                content = msg.content if isinstance(msg.content, str) else ""
                if content and not final_response:
                    final_response = content

    if final_response:
        SESSION_STORE.setdefault(session_id, []).extend(
            [new_message, AIMessage(content=final_response)]
        )

    yield (None, None, final_response, final_tool_name, final_emotion)


@router.post("/stream")
async def chat_stream(request: ChatRequest) -> StreamingResponse:
    logger.info(f"📩 [Stream] 스트리밍 요청: session={request.session_id}")

    async def generate() -> AsyncGenerator[str, None]:
        try:
            async for status, token, final, tool_used, emotion in stream_with_status(
                request.message,
                request.session_id,
                request.user_id,
            ):
                if status:
                    yield StreamEvent(type="thinking", content=status).to_sse()
                if token:
                    yield StreamEvent(type="token", content=token).to_sse()
                if final:
                    visemes = _generate_visemes(final)
                    audio_url = await _maybe_synthesize_audio_url(final)
                    yield StreamEvent(
                        type="response",
                        content=final,
                        text=final,
                        emotion=_normalize_emotion(emotion),
                        tool_used=tool_used,
                        audio_url=audio_url,
                        visemes=visemes,
                    ).to_sse()
            yield StreamEvent(type="done").to_sse()
        except Exception as exc:
            logger.error(f"❌ [Stream] 오류: {exc}")
            yield StreamEvent(type="error", error=str(exc)).to_sse()
            yield StreamEvent(type="done").to_sse()

    return StreamingResponse(generate(), media_type="text/event-stream")


async def websocket_chat(websocket: WebSocket) -> None:
    await websocket.accept()
    try:
        while True:
            payload = await websocket.receive_json()
            message = str(payload.get("message", "")).strip()
            session_id = str(payload.get("session_id", "default")).strip() or "default"
            user_id = payload.get("user_id")
            if not message:
                await websocket.send_json(
                    {"type": "error", "error": "message is required"}
                )
                continue

            async for status, token, final, tool_used, emotion in stream_with_status(
                message=message,
                session_id=session_id,
                user_id=user_id,
            ):
                if status:
                    await websocket.send_json({"type": "thinking", "content": status})
                if token:
                    await websocket.send_json({"type": "token", "token": token})
                if final:
                    visemes = _generate_visemes(final)
                    audio_url = await _maybe_synthesize_audio_url(final)
                    await websocket.send_json(
                        {
                            "type": "response",
                            "text": final,
                            "emotion": _normalize_emotion(emotion),
                            "audio_url": audio_url,
                            "visemes": [item.model_dump() for item in visemes],
                            "tool_used": tool_used,
                        }
                    )
            await websocket.send_json({"type": "done", "done": True})
    except WebSocketDisconnect:
        return
    except Exception as exc:
        await websocket.send_json({"type": "error", "error": str(exc)})
        await websocket.close()
