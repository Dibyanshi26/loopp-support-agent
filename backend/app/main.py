import logging
import uuid

from fastapi import FastAPI, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app import chaos
from app.chat import stream_chat_turn
from app.config import settings
from app.events import to_sse
from app.voice.handler import handle_voice_websocket

# Our own loggers (e.g. app.voice.handler's "voice" logger) default to
# WARNING with no handler — INFO calls were silently dropped until this was
# added. basicConfig attaches a StreamHandler to the root logger so they
# actually reach stdout (and uvicorn's redirected log file).
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s: %(message)s")

app = FastAPI(title="Loopp Support Agent API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "environment": settings.environment}


class ChatRequest(BaseModel):
    session_id: str
    message: str


@app.post("/chat/stream")
async def chat_stream(req: ChatRequest) -> StreamingResponse:
    turn_id = uuid.uuid4().hex

    def event_stream():
        for event in stream_chat_turn(req.session_id, turn_id, req.message):
            yield to_sse(event)

    return StreamingResponse(event_stream(), media_type="text/event-stream")


class ChaosRequest(BaseModel):
    flag: str
    value: bool


@app.get("/chaos")
async def get_chaos() -> dict:
    return chaos.get_flags()


@app.post("/chaos")
async def set_chaos(req: ChaosRequest) -> dict:
    chaos.set_flag(req.flag, req.value)
    return chaos.get_flags()


@app.websocket("/voice/ws")
async def voice_ws(websocket: WebSocket) -> None:
    await handle_voice_websocket(websocket)
