"""YouTube refresh token 加密：寫入時加密、讀取時解密、舊明文相容、金鑰錯誤時視為未連線。
cryptography 含原生模組，本機 Windows 的應用程式控制原則會擋，此時略過（主機部署時會跑）。"""
import argparse

import pytest

from app import cli, secretbox, youtube
from app.config import settings
from app.db import pool

fernet = pytest.importorskip("cryptography.fernet")


@pytest.fixture
def key(monkeypatch):
    k = fernet.Fernet.generate_key().decode()
    monkeypatch.setattr(settings, "youtube_token_key", k)
    return k


def _creds():
    with pool.connection() as conn:
        return youtube.load_credentials(conn.cursor())


def test_seal_roundtrip(key):
    sealed = secretbox.seal("rt-secret")
    assert sealed.startswith("fernet:") and "rt-secret" not in sealed
    assert secretbox.unseal(sealed) == "rt-secret"
    assert secretbox.unseal("plain-old") == "plain-old"


def test_no_key_keeps_plaintext(monkeypatch):
    monkeypatch.setattr(settings, "youtube_token_key", "")
    assert secretbox.seal("rt") == "rt"
    with pytest.raises(secretbox.SecretError):
        secretbox.unseal("fernet:abc")


def test_cli_encrypts_existing_plaintext(sql, key, monkeypatch):
    sql("INSERT INTO youtube_credentials (refresh_token, channel_id, channel_title) VALUES ('rt-1', 'UC1', '頻道')")
    assert _creds()["token_encrypted"] is False
    assert cli.encrypt_youtube_token(argparse.Namespace()) == 0
    stored = sql("SELECT refresh_token FROM youtube_credentials")[0][0]
    assert stored.startswith("fernet:") and "rt-1" not in stored
    creds = _creds()
    assert creds["refresh_token"] == "rt-1" and creds["token_encrypted"] is True
    assert cli.encrypt_youtube_token(argparse.Namespace()) == 0        # 再跑一次不重複加密
    assert sql("SELECT refresh_token FROM youtube_credentials")[0][0] == stored

    # 金鑰換掉：讀不出來，視為未連線（需重新連線），不會把密文當 token 用
    monkeypatch.setattr(settings, "youtube_token_key", fernet.Fernet.generate_key().decode())
    assert _creds() is None
