import asyncio
import hmac
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, Request

from .qwen import QwenBookingModel
from .schemas import BookingQuestion, BookingUpdate


@asynccontextmanager
async def lifespan(app: FastAPI):
    runtime = Path(os.environ['BOOKING_QWEN_DIR'])
    with ThreadPoolExecutor(max_workers=1) as executor:
        loop = asyncio.get_running_loop()
        app.state.model = await loop.run_in_executor(executor, QwenBookingModel, runtime / 'model', runtime / 'adapter')
        app.state.executor = executor
        app.state.lock = asyncio.Lock()
        yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
internal_token = os.environ.get('INTERNAL_TOKEN', '').encode()


def require_internal_token(x_internal_token: Annotated[str, Header()] = '') -> None:
    if not internal_token or not hmac.compare_digest(x_internal_token.encode(), internal_token):
        raise HTTPException(status_code=403)


@app.get('/health')
def health() -> dict[str, str]:
    return {'status': 'ok', 'backend': 'qwen-lora'}


@app.post('/interpret', dependencies=[Depends(require_internal_token)], response_model_exclude_defaults=True)
async def parse_booking(question: BookingQuestion, request: Request) -> BookingUpdate:
    state = request.app.state
    if state.lock.locked():
        raise HTTPException(status_code=503, detail='Booking model is busy')
    async with state.lock:
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(state.executor, state.model.interpret, question)
