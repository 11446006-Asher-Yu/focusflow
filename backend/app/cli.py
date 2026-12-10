"""管理指令（在 backend/ 目錄下執行）。

    python -m app.cli create-user --role admin --email admin@example.com --name 管理員
        建立教師或管理員帳號（手冊：不開放自助註冊）。密碼以不顯示字元的方式詢問，不會留在 shell 歷史紀錄。
    python -m app.cli encrypt-youtube-token
        把資料庫裡舊的明文 YouTube refresh token 改成密文（需先在 .env 設定 YOUTUBE_TOKEN_KEY）。
    python -m app.cli purge-old-records [--days 365] [--yes]
        刪除超過保存期限（預設 1 年）的提問紀錄與使用紀錄：先列出筆數，輸入 yes 才刪除。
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


def encrypt_youtube_token(args: argparse.Namespace) -> int:
    from . import secretbox
    if not secretbox.enabled():
        print("尚未設定 YOUTUBE_TOKEN_KEY，無法加密", file=sys.stderr)
        return 1
    with connect(settings.database_url) as conn:
        row = conn.execute("SELECT refresh_token FROM youtube_credentials WHERE credential_id = 1 FOR UPDATE").fetchone()
        if row is None:
            print("尚未連線 YouTube 頻道，沒有需要加密的 token")
            return 0
        if secretbox.is_sealed(row[0]):
            secretbox.unseal(row[0])  # 確認目前的金鑰解得開
            print("token 已是密文，且目前的金鑰可以解密；不需處理")
            return 0
        conn.execute("UPDATE youtube_credentials SET refresh_token = %s WHERE credential_id = 1",
                     (secretbox.seal(row[0]),))
    print("已將 YouTube refresh token 改為密文")
    return 0


# 保存期限到期要刪除的資料。question_sources 由外鍵 CASCADE 一起刪；
# 對話只刪「裡面已經沒有提問、且超過期限沒有更新」的，避免刪掉仍在使用的對話。
PURGE_COUNTS = {
    "提問紀錄（questions）": "SELECT count(*) FROM questions WHERE asked_at < now() - make_interval(days => %(days)s)",
    "引用片段（question_sources，隨提問刪除）":
        "SELECT count(*) FROM question_sources qs JOIN questions q USING (question_id) "
        "WHERE q.asked_at < now() - make_interval(days => %(days)s)",
    "使用紀錄（usage_logs）": "SELECT count(*) FROM usage_logs WHERE created_at < now() - make_interval(days => %(days)s)",
    "教 AI 學弟練習（teach_sessions，含對話與評分）":
        "SELECT count(*) FROM teach_sessions WHERE created_at < now() - make_interval(days => %(days)s)",
    "SQL 練習作答（practice_attempts）":
        "SELECT count(*) FROM practice_attempts WHERE created_at < now() - make_interval(days => %(days)s)",
}
PURGE_STEPS = [
    "DELETE FROM questions WHERE asked_at < now() - make_interval(days => %(days)s)",
    """DELETE FROM conversations c WHERE c.updated_at < now() - make_interval(days => %(days)s)
         AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.conversation_id = c.conversation_id)""",
    "DELETE FROM usage_logs WHERE created_at < now() - make_interval(days => %(days)s)",
    "DELETE FROM teach_sessions WHERE created_at < now() - make_interval(days => %(days)s)",
    "DELETE FROM practice_attempts WHERE created_at < now() - make_interval(days => %(days)s)",
]


def purge_old_records(args: argparse.Namespace) -> int:
    if args.days < 1:
        print("--days 至少為 1", file=sys.stderr)
        return 1
    params = {"days": args.days}
    with connect(settings.database_url) as conn:
        cutoff = conn.execute("SELECT (now() - make_interval(days => %(days)s))::date", params).fetchone()[0]
        counts = {label: conn.execute(q, params).fetchone()[0] for label, q in PURGE_COUNTS.items()}
        print(f"保存期限 {args.days} 天：將刪除 {cutoff} 以前的紀錄")
        for label, n in counts.items():
            print(f"  {label}：{n} 筆")
        if not any(counts.values()):
            print("沒有超過保存期限的紀錄")
            return 0
        if not args.yes and input("確定永久刪除？無法復原（輸入 yes 確認）：").strip() != "yes":
            print("已取消，沒有刪除任何資料")
            return 1
        deleted = [conn.execute(q, params).rowcount for q in PURGE_STEPS]
    print(f"已刪除：提問 {deleted[0]} 筆、空對話 {deleted[1]} 筆、使用紀錄 {deleted[2]} 筆、教學練習 {deleted[3]} 筆、SQL 作答 {deleted[4]} 筆")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("create-user", help="建立教師或管理員帳號")
    p.add_argument("--role", choices=["teacher", "admin", "student"], required=True)
    p.add_argument("--email", required=True)
    p.add_argument("--name", required=True)
    p.set_defaults(func=create_user)
    p = sub.add_parser("encrypt-youtube-token", help="把明文的 YouTube refresh token 改成密文")
    p.set_defaults(func=encrypt_youtube_token)
    p = sub.add_parser("purge-old-records", help="刪除超過保存期限的提問與使用紀錄")
    p.add_argument("--days", type=int, default=365, help="保存天數（預設 365）")
    p.add_argument("--yes", action="store_true", help="不詢問直接刪除（排程用）")
    p.set_defaults(func=purge_old_records)
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
