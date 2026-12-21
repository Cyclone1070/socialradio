"""Wire contract between voice-service and the GPU speech render worker.

The TypeScript side is the authority for the job. These models strictly reject
unknown fields, non-canonical audio formats, duplicate turn ids and recipes
that cross a host onto itself.
"""
from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

PROTOCOL_VERSION = 1
SAMPLE_RATE = 24000
CHANNELS = 1

BASE_VOICE_IDS = ("nina", "sofia", "aliya", "maya", "omar", "jon", "bob", "sam")
BaseVoiceId = Literal["nina", "sofia", "aliya", "maya", "omar", "jon", "bob", "sam"]

TURN_STYLES = (
    "warm",
    "cheerful",
    "excited",
    "sad",
    "frightened",
    "calm",
    "serious",
    "wry",
    "tender",
    "whispering",
    "dramatic",
    "documentary",
)
TurnStyle = Literal[
    "warm",
    "cheerful",
    "excited",
    "sad",
    "frightened",
    "calm",
    "serious",
    "wry",
    "tender",
    "whispering",
    "dramatic",
    "documentary",
]
TURN_PACES = ("slow", "fast")
TurnPace = Literal["slow", "fast"]
FX_CHAINS = ("telephone-band", "guest-room")
FxChain = Literal["telephone-band", "guest-room"]


class ContractModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        alias_generator=to_camel,
        populate_by_name=True,
    )


class TurnDelivery(ContractModel):
    style: TurnStyle
    pace: TurnPace | None = None


class VoiceReference(ContractModel):
    id: str = Field(min_length=1, pattern=r"^[a-z0-9_-]+$")
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class DirectVoice(ContractModel):
    kind: Literal["direct"]
    performer: BaseVoiceId


class DerivedVoice(ContractModel):
    kind: Literal["derived"]
    performer: BaseVoiceId
    target: BaseVoiceId
    reference: VoiceReference
    fx_chain: FxChain
    tau: float

    @model_validator(mode="after")
    def check_recipe(self) -> "DerivedVoice":
        if self.performer == self.target:
            raise ValueError("a derived voice must use a performer different from its target")
        if self.tau != 0.3:
            raise ValueError("the locked OpenVoice tau is 0.3")
        return self


RenderVoice = Annotated[DirectVoice | DerivedVoice, Field(discriminator="kind")]


class SpeechTurnPlan(ContractModel):
    turn_id: str = Field(min_length=1)
    text: str
    language: Literal["en"]
    delivery: TurnDelivery
    seed: int = Field(ge=0, le=0x7FFFFFFF)
    voice: RenderVoice


class SpeechOutput(ContractModel):
    encoding: Literal["wav"]
    sample_rate: Literal[24000]
    channels: Literal[1]
    sample_format: Literal["pcm_s16le"]


class SpeechRenderJob(ContractModel):
    protocol_version: Literal[1]
    job_id: str = Field(min_length=1)
    voice_catalog_version: str = Field(min_length=1)
    turns: list[SpeechTurnPlan] = Field(min_length=1)
    output: SpeechOutput
    deadline_at_epoch_ms: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def check_job(self) -> "SpeechRenderJob":
        seen: set[str] = set()
        for turn in self.turns:
            if turn.turn_id in seen:
                raise ValueError(f"duplicate turn id {turn.turn_id!r}")
            seen.add(turn.turn_id)
        if (self.output.sample_rate, self.output.channels, self.output.sample_format) != (
            SAMPLE_RATE,
            CHANNELS,
            "pcm_s16le",
        ):
            raise ValueError("output must be 24 kHz mono PCM16 WAV")
        return self
