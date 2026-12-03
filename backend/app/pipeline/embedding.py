"""⑤ 片段向量（之後問答的 ⑦ 問題向量也共用這裡）。

用 Gemini API 的 REST 介面（httpx），不另裝 SDK。
gemini-embedding-2 不支援 task_type，改用官方建議的文字前綴區分用途：
  片段：title: {影片標題} | text: {內容}
  問題：task: search result | query: {問題}
片段與問題必須用完全相同的模型、維度與規則，否則向量不能互相比較，
所以把規則寫成 EMBEDDING_RULE 存進 segments.embedding_model，規則一變就重新向量化。
"""
import math
import time

import httpx

from ..config import settings
from . import PipelineError

API = "https://generativelanguage.googleapis.com/v1beta"
BATCH_SIZE = 50
EMBEDDING_RULE = f"{settings.embedding_model}@{settings.embedding_dim}:prefix-v1"


def document_text(title: str, text: str) -> str:
    return f"title: {title or 'none'} | text: {text}"


def query_text(question: str) -> str:
    return f"task: search result | query: {question}"


def to_pgvector(values: list[float]) -> str:
    return "[" + ",".join(f"{v:.7f}" for v in values) + "]"


def _normalize(values: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in values)) or 1.0
    return [v / norm for v in values]


def embed_texts(texts: list[str]) -> list[list[float]]:
    if not settings.gemini_api_key:
        raise PipelineError("embedding_unconfigured", "尚未設定 Gemini API 金鑰，逐字稿已保存，設定後按重試即可完成向量化")

    model = settings.embedding_model
    results: list[list[float]] = []
    with httpx.Client(timeout=60) as client:
        for i in range(0, len(texts), BATCH_SIZE):
            batch = texts[i:i + BATCH_SIZE]
            body = {"requests": [
                {"model": f"models/{model}", "content": {"parts": [{"text": t}]},
                 "outputDimensionality": settings.embedding_dim}
                for t in batch
            ]}
            for attempt in range(4):
                try:
                    r = client.post(f"{API}/models/{model}:batchEmbedContents", json=body,
                                    headers={"x-goog-api-key": settings.gemini_api_key})
                except httpx.HTTPError:
                    r = None
                if r is not None and r.status_code == 200:
                    break
                if r is not None and r.status_code not in (429, 500, 502, 503, 504):
                    # 不印出回應內容以外的任何東西，金鑰只在 header 裡
                    detail = r.json().get("error", {}).get("message", "") if r.headers.get(
                        "content-type", "").startswith("application/json") else ""
                    raise PipelineError("embedding_failed", f"向量化失敗（HTTP {r.status_code}）{detail[:200]}")
                time.sleep(2 ** attempt * 2)
            else:
                raise PipelineError("embedding_failed", "向量化服務暫時無法使用，請稍後重試")

            embeddings = r.json().get("embeddings", [])
            if len(embeddings) != len(batch):
                raise PipelineError("embedding_failed", "向量化回傳的筆數不符")
            for e in embeddings:
                values = e.get("values", [])
                if len(values) != settings.embedding_dim:
                    raise PipelineError("embedding_failed",
                                        f"向量維度 {len(values)} 與設定的 {settings.embedding_dim} 不符")
                results.append(_normalize(values))
    return results
