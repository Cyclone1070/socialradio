"""The authenticated HTTP endpoint of the GPU speech render worker."""
from __future__ import annotations

import hmac
import json
import logging
import os
from collections import OrderedDict
from hashlib import sha256
from threading import Lock
import uuid
from typing import Sequence

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from .contract import SpeechRenderJob
from .engine import (
    RenderDeadlineExceeded,
    RenderEngine,
    RenderedClip,
    VoiceAssetError,
)

RENDERER_ID = "libra-openvoice-v2"
MAX_RENDER_CACHE_BYTES = 64 * 1024 * 1024
MAX_RENDER_CACHE_ENTRIES = 8
MAX_REQUEST_BYTES = 2 * 1024 * 1024

logger = logging.getLogger(__name__)


class RequestTooLarge(Exception):
    pass


async def _read_json_body(request: Request) -> object:
    """Read with a hard cap before parsing; an unlimited JSON read is a paid-path DoS."""
    declared = request.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared) > MAX_REQUEST_BYTES:
        raise RequestTooLarge()
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_REQUEST_BYTES:
            raise RequestTooLarge()
        chunks.append(chunk)
    return json.loads(b"".join(chunks))


def _manifest_clip_part(turn_id: str, index: int) -> dict[str, str]:
    return {"turnId": turn_id, "part": f"clip-{index}"}


def build_render_response(
    job: SpeechRenderJob,
    clips: Sequence[RenderedClip],
    *,
    boundary: str | None = None,
) -> tuple[bytes, str]:
    """Build the one multipart response shape the TypeScript adapter parses."""
    if [clip.turn_id for clip in clips] != [turn.turn_id for turn in job.turns]:
        raise ValueError("rendered clips do not match the job turn order")
    boundary = boundary or f"voice-render-{uuid.uuid4().hex}"
    manifest = {
        "protocolVersion": 1,
        "jobId": job.job_id,
        "rendererId": RENDERER_ID,
        "clips": [_manifest_clip_part(clip.turn_id, i) for i, clip in enumerate(clips)],
    }
    chunks: list[bytes] = [
        (
            f"--{boundary}\r\n"
            "Content-Disposition: form-data; name=\"manifest\"\r\n"
            "Content-Type: application/json\r\n\r\n"
            f"{json.dumps(manifest)}\r\n"
        ).encode("utf-8")
    ]
    for index, clip in enumerate(clips):
        chunks.append(
            (
                f"--{boundary}\r\n"
                f"Content-Disposition: form-data; name=\"clip-{index}\"; "
                f"filename=\"clip-{index}.wav\"\r\n"
                "Content-Type: audio/wav\r\n\r\n"
            ).encode("ascii")
        )
        chunks.append(clip.audio)
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("ascii"))
    return b"".join(chunks), boundary


def create_api(
    engine: RenderEngine | None = None,
    token: str | None = None,
) -> FastAPI:
    api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    engine = engine or RenderEngine()
    expected_token = token if token is not None else os.environ.get("VOICE_RENDERER_TOKEN", "")
    cache: OrderedDict[str, list[RenderedClip]] = OrderedDict()
    cache_bytes = 0
    render_lock = Lock()

    def render_job(job: SpeechRenderJob) -> list[RenderedClip]:
        """Serialize GPU work and make an immediate retry join the same result.

        The cache is keyed by the whole canonical job, not by jobId alone: a
        caller cannot reuse an id to get audio for different text. It is
        in-process, bounded and disappears with the container.
        """
        nonlocal cache_bytes
        key = sha256(job.model_dump_json(by_alias=True).encode()).hexdigest()
        with render_lock:
            cached = cache.get(key)
            if cached is not None:
                cache.move_to_end(key)
                print(f"render_cache_hit job={job.job_id}", flush=True)
                return cached
            clips = engine.render(job)
            size = sum(len(clip.audio) for clip in clips)
            if size <= MAX_RENDER_CACHE_BYTES:
                cache[key] = clips
                cache_bytes += size
                while (
                    len(cache) > MAX_RENDER_CACHE_ENTRIES
                    or cache_bytes > MAX_RENDER_CACHE_BYTES
                ):
                    _, evicted = cache.popitem(last=False)
                    cache_bytes -= sum(len(clip.audio) for clip in evicted)
            return clips

    @api.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "rendererId": RENDERER_ID}

    @api.post("/v1/render")
    async def render(request: Request) -> Response:
        authorization = request.headers.get("authorization", "")
        expected = f"Bearer {expected_token}"
        if not expected_token:
            return JSONResponse(
                status_code=500,
                content={"error": "VOICE_RENDERER_TOKEN is not configured"},
            )
        if not hmac.compare_digest(authorization.encode(), expected.encode()):
            return JSONResponse(status_code=401, content={"error": "unauthorized"})

        try:
            raw_job = await _read_json_body(request)
        except RequestTooLarge:
            return JSONResponse(status_code=413, content={"error": "request body is too large"})
        except Exception:
            return JSONResponse(
                status_code=400, content={"error": "body is not JSON"}
            )
        try:
            job = SpeechRenderJob.model_validate(raw_job)
        except ValidationError as error:
            return JSONResponse(
                status_code=400,
                content={
                    "error": "body is not a speech render job",
                    "detail": error.errors(include_url=False),
                },
            )

        try:
            clips = await run_in_threadpool(render_job, job)
        except RenderDeadlineExceeded as error:
            logger.warning("render deadline exceeded job=%s: %s", job.job_id, error)
            return JSONResponse(
                status_code=504,
                content={
                    "error": "render deadline exceeded",
                    "code": "render_deadline_exceeded",
                },
            )
        except VoiceAssetError as error:
            logger.error("voice asset failure job=%s: %s", job.job_id, error)
            return JSONResponse(
                status_code=409,
                content={"error": "worker voice asset is invalid", "code": "voice_asset_error"},
            )
        except (ValueError, FileNotFoundError) as error:
            return JSONResponse(status_code=400, content={"error": str(error)})

        body, boundary = build_render_response(job, clips)
        return Response(
            content=body,
            headers={
                "content-type": f"multipart/form-data; boundary={boundary}",
            },
        )

    return api
