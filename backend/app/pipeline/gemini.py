"""呼叫 Gemini 產生 JSON 回應的共用函式（教 AI 學弟、SQL 練習出題使用）。

問答（generation.py）與投影片（slides.py）各自有一份較早寫的呼叫程式，行為相同：
429／5xx 重試 3 次，其他錯誤直接失敗；回傳內容必須是符合 schema 的 JSON。
"""
import json
import time
from dataclasses import dataclass

import httpx

from ..config import settings
from . import PipelineError

API = "https://generativelanguage.googleapis.com/v1beta"


@dataclass
class JsonReply:
    data: dict
    prompt_tokens: int
    output_tokens: int


def parse_reply(raw: dict, code: str, message: str) -> JsonReply:
    try:
        text = "".join(p.get("text", "") for p in raw["candidates"][0]["content"]["parts"])
        data = json.loads(text)
        if not isinstance(data, dict):
            raise ValueError
    except (KeyError, IndexError, TypeError, ValueError):
        raise PipelineError(code, message)
    usage = raw.get("usageMetadata") or {}
    n = lambda k: usage.get(k) if isinstance(usage.get(k), int) else 0  # noqa: E731
    return JsonReply(data, n("promptTokenCount"), n("candidatesTokenCount") + n("thoughtsTokenCount"))


def generate_json(system: str, prompt: str, schema: dict, *, temperature: float = 0.3,
                  max_tokens: int = 1024, code: str = "generation_failed",
                  failure: str = "AI 服務暫時無法使用，請稍後再試") -> JsonReply:
    if not settings.gemini_api_key:
        raise PipelineError("generation_unconfigured", "尚未設定 Gemini API 金鑰")
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": temperature, "maxOutputTokens": max_tokens,
                             "responseMimeType": "application/json", "responseSchema": schema},
    }
    with httpx.Client(timeout=90) as client:
        for attempt in range(3):
            try:
                r = client.post(f"{API}/models/{settings.generation_model}:generateContent", json=body,
                                headers={"x-goog-api-key": settings.gemini_api_key})
            except httpx.HTTPError:
                r = None
            if r is not None and r.status_code == 200:
                break
            if r is not None and r.status_code not in (429, 500, 502, 503, 504):
                raise PipelineError(code, f"{failure}（HTTP {r.status_code}）")
            time.sleep(2 ** attempt * 2)
        else:
            raise PipelineError(code, failure)
    return parse_reply(r.json(), code, "AI 回傳格式錯誤，請再試一次")
