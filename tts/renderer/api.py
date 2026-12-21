"""The authenticated HTTP endpoint of the GPU speech render worker."""
from __future__ import annotations

import hmac
import json
import os
import uuid
from typing import Sequence

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from .contract import SpeechRenderJob
from .engine import RenderEngine, RenderedClip

RENDERER_ID = "libra-openvoice-v2"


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
            raw_job = await request.json()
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
            clips = await run_in_threadpool(engine.render, job)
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
