"""Trusted inference boundary. Never pass a provider key to an agent or its tools."""

import httpx

from .contracts import Response, encode

PARAMETER = "/financial-research-agents/cleaner/openrouter-api-key"
URL = "https://openrouter.ai/api/v1/chat/completions"
MODEL = "mistralai/mistral-nemo"
TIER = "flex"
INPUT_PRICE = 0.0232
OUTPUT_PRICE = 0.024
PROFILE = {
    "revision": MODEL,
    "tier": TIER,
    "context": 131072,
    "output": 1024,
    "input_per_million": INPUT_PRICE,
    "output_per_million": OUTPUT_PRICE,
}
FORMAT = {
    "type": "json_schema",
    "json_schema": {
        "name": "acquisition_events",
        "strict": True,
        "schema": Response.model_json_schema(),
    },
}


def cost(inputs, outputs):
    return (inputs * INPUT_PRICE + outputs * OUTPUT_PRICE) / 1_000_000


def prompt_bound(messages):
    # Budget conservatively for byte fallback, chat formatting and schema.
    return len(encode(messages)) + len(encode(FORMAT)) + 512


class TemporaryError(Exception):
    """Retry only via a bounded queue attempt."""


class OpenRouter:
    def __init__(self, key, *, transport=None):
        if not key.strip() or any(c.isspace() for c in key):
            raise ValueError("Invalid cleaner credential")
        self.http = httpx.Client(
            headers={"Authorization": "Bearer " + key},
            trust_env=False,
            follow_redirects=False,
            timeout=httpx.Timeout(90, connect=10),
            transport=transport,
        )

    @classmethod
    def from_ssm(cls, ssm):
        secret = ssm.get_parameter(Name=PARAMETER, WithDecryption=True)["Parameter"]
        if secret["Type"] != "SecureString":
            raise ValueError("Cleaner requires an encrypted OpenRouter parameter")
        return cls(secret["Value"])

    def close(self):
        self.http.close()

    def __call__(self, req):
        if req["model"] != MODEL or req["cap"] != PROFILE["output"]:
            raise ValueError("Unapproved inference configuration")
        bound = prompt_bound(req["messages"])
        if bound + PROFILE["output"] > PROFILE["context"]:
            raise ValueError("Context overflow")
        # Never merge caller options into this payload, including provider routing.
        body = {
            "model": MODEL,
            "service_tier": TIER,
            "messages": req["messages"],
            "max_tokens": PROFILE["output"],
            "temperature": 0,
            "response_format": FORMAT,
            "provider": {
                "only": ["deepinfra/fp8/flex"],
                "allow_fallbacks": False,
                "require_parameters": True,
                "max_price": {"prompt": INPUT_PRICE, "completion": OUTPUT_PRICE},
            },
        }
        try:
            r = self.http.post(URL, json=body)
        except httpx.TransportError:
            raise TemporaryError("OpenRouter connection failed") from None
        if r.status_code == 429 or r.status_code >= 500:
            raise TemporaryError("OpenRouter temporarily unavailable")
        if r.status_code != 200:
            raise ValueError(f"OpenRouter rejected inference (HTTP {r.status_code})")
        try:
            data = r.json()
            (choice,) = data["choices"]
            usage = data["usage"]
            counts = [usage["prompt_tokens"], usage["completion_tokens"]]
            if (
                data["model"] != MODEL
                or data.get("service_tier", TIER) != TIER
                or choice["finish_reason"] != "stop"
                or choice.get("error")
                or any(type(v) is not int or v <= 0 for v in counts)
                or counts[0] > bound
                or counts[1] > PROFILE["output"]
            ):
                raise ValueError
            result = Response.model_validate_json(choice["message"]["content"])
        except (ValueError, TypeError, KeyError, IndexError):
            raise ValueError("Invalid or incomplete OpenRouter response") from None
        return result.model_dump(mode="json"), counts, "stop"
