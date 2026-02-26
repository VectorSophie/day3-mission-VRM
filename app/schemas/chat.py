"""
채팅 API 요청/응답 스키마

이 모듈에서 채팅 관련 API의 데이터 모델을 정의합니다.

  3강 추가 내용:
    - StreamEvent: SSE 스트리밍 이벤트 스키마
    - StreamEventType: 이벤트 타입 (thinking, tool, token, done)
"""

from pydantic import BaseModel, Field
from typing import Optional, Literal, Any
from datetime import datetime, timezone


class ChatRequest(BaseModel):
    """
    채팅 요청 스키마

    클라이언트에서 서버로 보내는 채팅 메시지 형식입니다.

    Attributes:
        message: 사용자 메시지 내용
        session_id: 세션 식별자 (대화 지속성)
        user_id: 사용자 식별자 (선택)

    Example:
        >>> request = ChatRequest(
        ...     message="오늘 방송 언제야?",
        ...     session_id="user123",
        ... )
    """

    message: str = Field(
        ...,
        min_length=1,
        max_length=2000,
        description="사용자 메시지",
    )

    session_id: str = Field(
        ...,
        min_length=1,
        max_length=100,
        description="세션 식별자",
    )

    user_id: Optional[str] = Field(
        default=None,
        max_length=100,
        description="사용자 식별자 (선택)",
    )


class ChatResponse(BaseModel):
    """
    채팅 응답 스키마

    서버에서 클라이언트로 보내는 응답 형식입니다.

    Attributes:
        message: 루미의 응답 메시지
        tool_used: 사용된 Tool 이름 (있는 경우)
        cached: 캐시된 응답 여부
        timestamp: 응답 생성 시간

    Example:
        >>> response = ChatResponse(
        ...     message="금요일에 뮤직뱅크 나와!",
        ...     tool_used="get_schedule",
        ... )
    """

    message: str = Field(..., description="루미의 응답 메시지 (legacy)")

    text: str = Field(..., description="루미의 응답 메시지")

    emotion: Literal["neutral", "happy", "sad", "angry"] = Field(
        default="neutral",
        description="응답 감정 상태",
    )

    audio_url: str | None = Field(
        default=None,
        description="생성된 TTS 오디오 URL",
    )

    visemes: list["Viseme"] = Field(
        default_factory=list,
        description="립싱크를 위한 음소 타임라인",
    )

    tool_used: Optional[str] = Field(
        default=None,
        description="사용된 Tool 이름",
        examples=["get_schedule", "recommend_song", None],
    )

    cached: bool = Field(
        default=False,
        description="캐시된 응답 여부",
    )

    timestamp: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc),
        description="응답 생성 시간 (UTC)",
    )


# =============================================================
# 스트리밍 관련 스키마
# =============================================================

# TODO 1: StreamEventType 정의
StreamEventType = Literal["thinking", "tool", "token", "response", "error", "done"]


class Viseme(BaseModel):
    phoneme: Literal["a", "i", "u", "e", "o"]
    start: float = Field(ge=0)
    end: float = Field(ge=0)


class StreamEvent(BaseModel):
    """
    SSE 스트리밍 이벤트 스키마

    Server-Sent Events로 전송되는 이벤트 형식입니다.
    각 이벤트 타입에 따라 다른 필드가 채워집니다.

    Attributes:
        type: 이벤트 타입
            - thinking: 노드 실행 시작 (어떤 노드가 실행 중인지)
            - tool: Tool 실행 결과
            - token: LLM 토큰 스트리밍
            - response: 최종 응답 완료
            - error: 에러 발생
            - done: 스트리밍 종료
        node: 현재 실행 중인 노드 이름 (thinking, tool 이벤트)
        content: 텍스트 내용 (token, response 이벤트)
        tool_name: 실행된 Tool 이름 (tool 이벤트)
        tool_result: Tool 실행 결과 (tool 이벤트)
        error: 에러 메시지 (error 이벤트)

    Example:
        >>> # 노드 실행 시작 이벤트
        >>> event = StreamEvent(type="thinking", node="router")

        >>> # Tool 실행 결과 이벤트
        >>> event = StreamEvent(
        ...     type="tool",
        ...     node="tool",
        ...     tool_name="get_schedule",
        ...     tool_result={"schedules": [...]}
        ... )

        >>> # 토큰 스트리밍 이벤트
        >>> event = StreamEvent(type="token", content="안녕")

        >>> # 최종 응답 이벤트
        >>> event = StreamEvent(
        ...     type="response",
        ...     content="금요일에 뮤직뱅크 나와!",
        ...     tool_used="get_schedule"
        ... )
    """

    # TODO 2: type 필드 정의
    type: StreamEventType = Field(
        ...,
        description=("이벤트 타입 (thinking, tool, token, response, error, done)"),
    )

    # TODO 3: content 필드 정의
    content: str | None = Field(
        default=None,
        description="이벤트 텍스트 내용 (토큰/응답/상태)",
    )

    node: str | None = Field(
        default=None,
        description="현재 실행 중인 노드 이름",
        examples=["router", "rag", "tool", "response"],
    )

    tool_name: str | None = Field(
        default=None,
        description="실행된 Tool 이름",
        examples=["get_schedule", "recommend_song"],
    )

    tool_result: Any | None = Field(
        default=None,
        description="Tool 실행 결과",
    )

    tool_used: str | None = Field(
        default=None,
        description="최종 응답에서 사용된 Tool",
    )

    text: str | None = Field(
        default=None,
        description="최종 응답 텍스트",
    )

    emotion: Literal["neutral", "happy", "sad", "angry"] | None = Field(
        default=None,
        description="최종 응답 감정 상태",
    )

    audio_url: str | None = Field(
        default=None,
        description="TTS 오디오 URL",
    )

    visemes: list[Viseme] | None = Field(
        default=None,
        description="립싱크 음소 데이터",
    )

    error: str | None = Field(
        default=None,
        description="에러 메시지",
    )

    def to_sse(self) -> str:
        """
        SSE 형식 문자열로 변환

        Returns:
            str: SSE 형식 (data: {...}\n\n)
        """
        import orjson

        # TODO 4: SSE 형식으로 변환. utf-8로 디코딩
        payload = self.model_dump(exclude_none=True)
        data = orjson.dumps(payload).decode("utf-8")
        return f"data: {data}\n\n"
