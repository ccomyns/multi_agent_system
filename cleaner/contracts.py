import hashlib
import json
import re
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


def encode(v):
    return json.dumps(
        v, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False
    ).encode()


def digest(v):
    return hashlib.sha256(v if isinstance(v, bytes) else encode(v)).hexdigest()


def path(v):
    if len(v) > 180 or not all(
        re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", s) for s in v.split("/")
    ):
        raise ValueError("Expected relative dataset name")
    return v


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Constraints(Strict):
    max_cost_usd: float = Field(default=5, gt=0)
    target_duration_minutes: int = Field(default=60, ge=1, le=1440)
    optimization: Literal["cost", "balanced", "speed"] = "balanced"


class Submission(Strict):
    script: str
    input: str
    output: str
    revision: int | None = Field(default=None, gt=0)
    constraints: Constraints = Field(default_factory=Constraints)
    model: str | None = None
    instructions: str = Field(default="", max_length=2000)
    _paths = field_validator("script", "input", "output")(path)


class Finding(Strict):
    acquirer: str | None
    target: str | None
    status: Literal["signed", "closed", "terminated", "speculative", "historical"]
    signed: date | None
    closed: date | None
    ownership: float | None = Field(ge=0, le=100)
    cash_paid: float | None
    net_consideration: float | None
    amount: float | None
    currency: str | None
    amount_basis: str | None
    evidence: list[str] = Field(min_length=1)
    deal_reference: str | None


class Response(Strict):
    events: list[Finding]


class Source(Strict):
    document_id: str
    key: str
    version: str
    url: str
    format: Literal["html", "txt", "json", "pdf"]
    size: int = Field(ge=1)
    expanded: int = Field(ge=1)
    ingested: str
    metadata: dict
    sha256: str


class Profile(Strict):
    model: str
    revision: str = Field(pattern="^[0-9a-f]{40}$")
    tokenizer: str = Field(pattern="^[0-9a-f]{40}$")
    image: str = Field(pattern=r"^[\w.:/-]+@sha256:[a-f0-9]{64}$")
    precision: Literal["bfloat16", "float16"]
    context: int = Field(gt=0)
    output: int = Field(gt=0)
    license: str = Field(min_length=1)
    cards: list[str] = Field(min_length=1)
    locations: list[str] = Field(min_length=1)
    min_gib: float = Field(gt=0)
    disk: int = Field(gt=0)
    storage_hourly: float = Field(ge=0)
    cuda: str = Field(pattern=r"^\d+\.\d+$")
    prefill: float = Field(gt=0)
    decode: float = Field(gt=0)


class CloudPolicy(Strict):
    provider: Literal["cloud"]
    paid: bool = False
    external_gpu: bool = False
    image: str = Field(pattern=r"^[\w.:/-]+@sha256:[a-f0-9]{64}$")
    cpu_rate: float = Field(gt=0)
    gpu_rate: float = Field(gt=0)
    budget: float = Field(gt=0)
    transfer_per_gb: float = Field(ge=0)
    workers: int = Field(ge=1, le=32)
    timeout: int = Field(ge=180, le=3600)
    targets: list[str] = Field(default_factory=list)
    profile: Profile | None = None


class Metrics(Strict):
    elapsed: float = Field(gt=0)
    cpu: float = Field(ge=0)
    peak_rss: int = Field(ge=0)
    bytes: int = Field(ge=0)
    records: int = Field(ge=0)
    output: int = Field(ge=0)


class InferenceRow(Strict):
    id: str
    candidate_id: str
    model: str
    result: Response
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    finish: Literal["stop"]
    attempt: int = Field(ge=1)
    latency: float = Field(ge=0)
    error: None


class Attempt(Strict):
    rows: list[dict]
    coverage: list[str]
    metrics: Metrics
