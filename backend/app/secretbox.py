"""資料庫裡的機密值加密（目前只用於 YouTube refresh token）。

refresh token 可以長期代表管理員操作 YouTube 頻道（上傳、刪除影片），只要拿到資料庫或備份檔就能使用。
加密後資料庫只存密文，金鑰 YOUTUBE_TOKEN_KEY 只放在主機 .env；兩者分開存放，單獨外流都無法使用。

- 演算法：cryptography 的 Fernet（AES-128-CBC＋HMAC-SHA256，含時間戳與完整性檢查），不自己實作密碼學
- 格式：「fernet:」＋密文；沒有前綴的視為舊的明文（v0.11 之前），讀取時照常使用，
  `python -m app.cli encrypt-youtube-token` 會把它改成密文
- 沒設定金鑰時（本機開發、測試）照舊存明文
- cryptography 含原生模組，只在真的需要加解密時才匯入（本機 Windows 的應用程式控制原則會擋）
"""
from .config import settings

PREFIX = "fernet:"


class SecretError(Exception):
    pass


def _fernet():
    from cryptography.fernet import Fernet
    try:
        return Fernet(settings.youtube_token_key.encode())
    except ValueError:
        raise SecretError("YOUTUBE_TOKEN_KEY 格式錯誤（須為 Fernet 金鑰）")


def enabled() -> bool:
    return bool(settings.youtube_token_key)


def is_sealed(value: str | None) -> bool:
    return bool(value) and value.startswith(PREFIX)


def seal(value: str) -> str:
    """加密；沒設定金鑰時原樣回傳。"""
    if not enabled():
        return value
    return PREFIX + _fernet().encrypt(value.encode()).decode()


def unseal(value: str) -> str:
    """解密；舊的明文原樣回傳。金鑰遺失或不符時丟出 SecretError。"""
    if not is_sealed(value):
        return value
    if not enabled():
        raise SecretError("資料庫裡的 token 已加密，但主機沒有設定 YOUTUBE_TOKEN_KEY")
    from cryptography.fernet import InvalidToken
    try:
        return _fernet().decrypt(value[len(PREFIX):].encode()).decode()
    except InvalidToken:
        raise SecretError("YOUTUBE_TOKEN_KEY 與加密時使用的金鑰不同，請重新連線 YouTube")
