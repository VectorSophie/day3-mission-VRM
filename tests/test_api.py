"""
FastAPI 엔드포인트 테스트

pytest를 사용하여 API 엔드포인트를 테스트합니다.

실행 방법:
    uv run pytest tests/test_api.py -v
"""

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture
def client():
    """FastAPI 테스트 클라이언트를 생성합니다."""
    return TestClient(app)


class TestRootEndpoint:
    """루트 엔드포인트 테스트"""

    def test_root(self, client):
        response = client.get("/", follow_redirects=False)
        assert response.status_code == 307  # RedirectResponse
        assert "/ui" in response.headers.get("location", "")


from langchain_core.messages import HumanMessage, AIMessage
from unittest.mock import AsyncMock, patch


class TestChatEndpoints:
    """채팅 API 엔드포인트 테스트"""

    @patch("app.api.routes.chat.get_lumi_graph")
    def test_chat_success(self, mock_get_graph, client):
        mock_graph = AsyncMock()
        mock_get_graph.return_value = mock_graph

        mock_graph.ainvoke.return_value = {
            "messages": [
                HumanMessage(content="안녕"),
                AIMessage(content="반가워! 루미야~"),
            ],
            "tool_name": None,
        }

        response = client.post(
            "/api/v1/chat/",
            json={
                "message": "안녕",
                "session_id": "test-session",
            },
        )

        assert response.status_code == 200
        data = response.json()
        assert data["message"] == "반가워! 루미야~"
        assert data["text"] == "반가워! 루미야~"
        assert data["emotion"] in ["neutral", "happy", "sad", "angry"]
        assert data["audio_url"] is None or data["audio_url"].startswith(
            "/api/v1/chat/audio/"
        )
        assert isinstance(data["visemes"], list)
        assert data["tool_used"] is None

    def test_chat_validation_error(self, client):
        """유효성 검사 오류 테스트"""
        # message 누락
        response = client.post(
            "/api/v1/chat/",
            json={
                "session_id": "test-session",
            },
        )
        assert response.status_code == 422  # Validation Error

        # session_id 누락
        response = client.post(
            "/api/v1/chat/",
            json={
                "message": "안녕!",
            },
        )
        assert response.status_code == 422


class TestWebSocketChat:
    @patch("app.api.routes.chat.stream_with_status")
    def test_websocket_chat_stream(self, mock_stream_with_status, client):
        async def fake_stream(message: str, session_id: str, user_id=None):
            yield ("thinking", None, None, None, None)
            yield (None, "반", None, None, None)
            yield (None, "가워", None, None, None)
            yield (None, None, "반가워", None, "happy")

        mock_stream_with_status.side_effect = fake_stream

        with client.websocket_connect("/ws/chat") as ws:
            ws.send_json({"message": "안녕", "session_id": "ws-test"})
            events = [ws.receive_json() for _ in range(5)]

        assert events[0]["type"] == "thinking"
        assert events[1]["type"] == "token"
        assert events[2]["type"] == "token"
        assert events[3]["type"] == "response"
        assert events[3]["text"] == "반가워"
        assert events[3]["emotion"] == "happy"
        assert events[3]["audio_url"] is None or events[3]["audio_url"].startswith(
            "/api/v1/chat/audio/"
        )
        assert isinstance(events[3]["visemes"], list)
        assert events[4]["type"] == "done"
