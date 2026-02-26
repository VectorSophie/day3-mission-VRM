"""
Lumi Agent FastAPI 애플리케이션

이 파일은 FastAPI 애플리케이션의 진입점입니다.
서버 실행, 미들웨어 설정, 라우터 등록 등을 담당합니다.

실행 방법:
    # 개발 서버 (자동 리로드)
    uv run uvicorn app.main:app --reload

    # 프로덕션 서버
    uv run uvicorn app.main:app --host 0.0.0.0 --port 8000

API 문서:
    - Swagger UI: http://localhost:8000/docs
    - ReDoc: http://localhost:8000/redoc

3강 추가 내용:
    - SSE 스트리밍 엔드포인트 (/api/v1/chat/stream)
    - 노드별 실행 상황 실시간 전송
"""

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from loguru import logger
import sys

from app.core.config import settings
from app.api.routes import api_router
from app.api.routes.chat import websocket_chat


# ===== 로깅 설정 =====
# loguru를 사용하여 구조화된 로깅 설정
logger.remove()  # 기본 핸들러 제거
logger.add(
    sys.stdout,
    format="<green>{time:YYYY-MM-DD HH:mm:ss}</green> | <level>{level: <8}</level> | <cyan>{name}</cyan>:<cyan>{function}</cyan>:<cyan>{line}</cyan> - <level>{message}</level>",
    level="DEBUG" if settings.debug else "INFO",
    colorize=True,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    애플리케이션 생명주기 관리

    FastAPI의 lifespan 이벤트 핸들러입니다.
    서버 시작/종료 시 실행되는 로직을 정의합니다.

    시작 시 (yield 이전):
        - 데이터베이스 연결 설정
        - 캐시 연결 설정
        - LangGraph 그래프 컴파일

    종료 시 (yield 이후):
        - 연결 정리
        - 리소스 해제

    Args:
        app: FastAPI 애플리케이션 인스턴스
    """
    # ===== 서버 시작 시 실행 =====
    logger.info("=" * 50)
    logger.info("Lumi Agent 서버를 시작합니다...")
    logger.info(f"환경: {settings.environment}")
    logger.info(f"디버그 모드: {settings.debug}")
    logger.info("=" * 50)

    # 설정 검증 (필수 환경변수 확인)
    _validate_settings()

    # LangGraph 그래프 초기화 (워밍업)
    try:
        from app.graph import get_lumi_graph

        graph = get_lumi_graph()
        logger.info("✅ LangGraph 그래프 컴파일 완료")
    except Exception as e:
        logger.error(f"LangGraph 초기화 실패: {e}")

    yield  # 이 지점에서 서버가 요청을 처리함

    # ===== 서버 종료 시 실행 =====
    logger.info("Lumi Agent 서버를 종료합니다...")


def _validate_settings():
    """
    필수 설정값 검증

    서버 시작 시 필수 환경변수가 설정되어 있는지 확인합니다.
    설정되지 않은 경우 경고 로그를 출력합니다.
    """
    if not settings.upstage_api_key:
        logger.warning(
            "⚠️ UPSTAGE_API_KEY가 설정되지 않았습니다. LLM 기능을 사용할 수 없습니다."
        )

    if not settings.supabase_url or not settings.supabase_key:
        logger.warning(
            "⚠️ Supabase 설정이 완료되지 않았습니다. Mock 데이터를 사용합니다."
        )

    # Production 환경에서는 디버그 모드 비활성화 필요
    if settings.environment == "production" and settings.debug:
        logger.warning("⚠️ Production 환경에서 DEBUG 모드가 활성화되어 있습니다!")


# ===== FastAPI 애플리케이션 생성 =====
app = FastAPI(
    # 기본 정보
    title="Lumi Agent API",
    description="""
    ## 루미(Lumi) - 버추얼 아이돌 AI 에이전트

    팬들의 덕질을 도와주는 AI 에이전트 서비스입니다.

    ### 주요 기능
    - **대화**: 루미와 자연스러운 대화
    - **정보 제공**: 스케줄, 프로필 조회
    - **액션 수행**: 캘린더 등록, 팬레터 저장

    ### 기술 스택
    - LangGraph: 에이전트 워크플로우
    - Upstage Solar: LLM API
    - FastAPI: 웹 프레임워크
    - Supabase: 데이터베이스

    ### 기능
    - LangGraph 그래프 구현 (router, rag, tool, response 노드)
    - Tool Calling (스케줄 조회, 팬레터 저장, 노래 추천 등)
    - POST /chat API 엔드포인트

    ### 추가 기능
    - SSE 스트리밍 채팅 (POST /chat/stream)
    - 노드별 실행 상황 실시간 전송
    - 에러 발생 시 스트림으로 에러 전송
    """,
    version="0.3.0",  # 버전 업데이트
    # 생명주기 관리
    lifespan=lifespan,
    # 문서 경로 설정
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
)

# ===== CORS 미들웨어 설정 =====
# Cross-Origin Resource Sharing 설정
# 프론트엔드에서 API를 호출할 수 있도록 허용
app.add_middleware(
    CORSMiddleware,
    # 개발 환경: 모든 origin 허용 (Gradio 포함)
    # Production: 특정 도메인만 허용하도록 변경 필요
    allow_origins=["*"] if settings.debug else [],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ===== 라우터 등록 =====
# API 라우터 등록 (/api/v1 prefix)
# 버전 관리를 위해 /api/v1 prefix 사용
app.include_router(api_router, prefix="/api/v1")
app.add_api_websocket_route("/ws/chat", websocket_chat)


# ===== Static 파일 마운트 =====
# favicon, og-image 등 정적 파일 서빙
static_dir = Path(__file__).parent / "static"
if static_dir.exists():
    app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")


project_root = Path(__file__).resolve().parent.parent
model_dir = project_root / "model"
if model_dir.exists():
    app.mount("/model", StaticFiles(directory=str(model_dir)), name="model")

frontend_dist = project_root / "frontend" / "dist"
if frontend_dist.exists():
    app.mount(
        "/ui", StaticFiles(directory=str(frontend_dist), html=True), name="frontend"
    )


# ===== 루트 엔드포인트 =====
@app.get("/", tags=["Root"])
async def root():
    return RedirectResponse(url="/ui")


@app.get("/favicon.ico", include_in_schema=False)
async def favicon():
    """브라우저 기본 favicon 요청 처리"""
    return RedirectResponse(url="/static/favicon.svg")


@app.get("/api", tags=["Root"])
async def api_info() -> dict[str, object]:
    """API 정보"""
    return {
        "message": "Lumi Agent API",
        "docs": "/docs",
        "ui": "/ui",
        "model": "/model/sample.vrm",
        "endpoints": {
            "health": "/api/v1/health",
            "chat": "/api/v1/chat",
            "chat_stream": "/api/v1/chat/stream",  # 스트리밍 엔드포인트
        },
    }


# ===== 직접 실행 시 =====
if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host=settings.host,
        port=settings.port,
        reload=settings.debug,
    )
