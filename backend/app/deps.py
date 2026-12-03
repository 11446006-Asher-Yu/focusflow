"""共用的 FastAPI 依賴：取得目前登入者、檢查角色。"""
from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from psycopg.rows import dict_row

from .db import pool
from .security import decode_token

_bearer = HTTPBearer(auto_error=False)

# 回傳給前端的使用者欄位（絕不含 password_hash）
USER_PUBLIC_COLUMNS = "user_id, name, email, role, is_active, must_change_password, created_at"

# 密碼版本：password_changed_at 的毫秒數，沒改過為 0（簽進登入憑證，改密碼後舊憑證失效）
PASSWORD_VERSION = "COALESCE((EXTRACT(EPOCH FROM password_changed_at) * 1000)::bigint, 0) AS pv"


def _unauthorized(code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail={"code": code, "message": message},
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_user(
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> dict:
    if creds is None:
        raise _unauthorized("not_authenticated", "請先登入")
    claims = decode_token(creds.credentials)
    if claims is None:
        raise _unauthorized("invalid_token", "登入已失效，請重新登入")
    user_id, token_pv = claims

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"SELECT {USER_PUBLIC_COLUMNS}, {PASSWORD_VERSION} FROM users WHERE user_id = %s",
            (user_id,),
        )
        user = cur.fetchone()

    if user is None:
        raise _unauthorized("invalid_token", "登入已失效，請重新登入")
    # 改過密碼：之前簽發的憑證失效
    if user.pop("pv") != token_pv:
        raise _unauthorized("password_changed", "密碼已變更，請重新登入")
    if not user["is_active"]:
        raise HTTPException(status.HTTP_403_FORBIDDEN, {"code": "inactive", "message": "帳號已停用"})
    return user


CurrentUser = Annotated[dict, Depends(get_current_user)]


def require_roles(*roles: str):
    """用法：`user: dict = Depends(require_roles("teacher", "admin"))`"""

    def checker(user: CurrentUser) -> dict:
        if user["role"] not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, {"code": "forbidden", "message": "沒有權限"})
        return user

    return checker
