"""影片處理流程：音訊抽取 → 語音辨識 → 切段 → 向量化（手冊表 7-2-2 的步驟 ①～⑥）。"""


class PipelineError(Exception):
    """可預期的處理失敗：code 寫入 videos.error_code，message 給教師看。"""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message
