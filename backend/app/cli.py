"""管理指令：建立教師或管理員帳號（手冊：教師與管理員帳號由管理流程建立，不開放自助註冊）。

用法（在 backend/ 目錄下）：
    python -m app.cli create-user --role admin --email admin@example.com --name 管理員
密碼會以不顯示字元的方式詢問，不會出現在指令列、畫面或 shell 歷史紀錄中。
"""
import argparse
import getpass
import sys

from email_validator import EmailNotValidError, validate_email
from psycopg import connect

from .config import settings
from .security import PASSWORD_MAX_BYTES, hash_password


def create_user(args: argparse.Namespace) -> int:
    try:
        email = validate_email(args.email, check_deliverability=False).normalized.lower()
    except EmailNotValidError as e:
        print(f"Email 格式錯誤：{e}", file=sys.stderr)
        return 1

    password = getpass.getpass("密碼（至少 8 字元）：")
    if len(password) < 8 or len(password.encode("utf-8")) > PASSWORD_MAX_BYTES:
        print("密碼長度須為 8 字元以上、256 位元組以內", file=sys.stderr)
        return 1
    if getpass.getpass("再輸入一次：") != password:
        print("兩次密碼不一致", file=sys.stderr)
        return 1

    with connect(settings.database_url) as conn:
        row = conn.execute(
            """INSERT INTO users (name, email, password_hash, role)
               VALUES (%s, %s, %s, %s)
               ON CONFLICT (email) DO NOTHING
               RETURNING user_id""",
            (args.name, email, hash_password(password), args.role),
        ).fetchone()
    if row is None:
        print(f"{email} 已經存在，未建立", file=sys.stderr)
        return 1
    print(f"已建立 {args.role} 帳號：{email}（user_id={row[0]}）")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("create-user", help="建立教師或管理員帳號")
    p.add_argument("--role", choices=["teacher", "admin", "student"], required=True)
    p.add_argument("--email", required=True)
    p.add_argument("--name", required=True)
    p.set_defaults(func=create_user)
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
