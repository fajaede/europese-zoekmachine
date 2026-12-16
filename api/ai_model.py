"""One place for the OpenAI model choice, its options and the fallback.

OpenAI stops gpt-4o and gpt-4o-mini on 14 January 2027; remove the fallback after that date.
"""

from __future__ import annotations

import logging
from typing import Any

import openai

logger = logging.getLogger(__name__)

DEFAULT_MODEL = "gpt-6-luna"


def model_options(
    model: str, max_tokens: int, temperature: float | None = None, effort: str | None = None
) -> dict[str, Any]:
    """GPT-5 and later use another token limit (it includes thinking) and a fixed temperature."""
    if model.startswith("gpt-4"):
        options: dict[str, Any] = {"model": model, "max_tokens": max_tokens}
        if temperature is not None:
            options["temperature"] = temperature
        return options
    options = {"model": model, "max_completion_tokens": max_tokens * 2}
    if effort is not None:
        options["reasoning_effort"] = effort
    return options


async def complete(
    client: openai.AsyncOpenAI,
    model: str,
    fallback: str,
    max_tokens: int,
    *,
    temperature: float | None = None,
    effort: str | None = None,
    **request: Any,
) -> str:
    """The answer of the main model, or of the fallback when the key has no access to the main one."""
    try:
        response = await client.chat.completions.create(
            **model_options(model, max_tokens, temperature, effort), **request
        )
    except (openai.PermissionDeniedError, openai.NotFoundError):
        if model == fallback:
            raise
        logger.warning("OpenAI model %s is not available, using %s", model, fallback)
        response = await client.chat.completions.create(
            **model_options(fallback, max_tokens, temperature, effort), **request
        )
    return response.choices[0].message.content or ""
