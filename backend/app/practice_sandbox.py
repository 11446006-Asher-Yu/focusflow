"""SQL 練習的執行沙盒（v0.14）。

學生寫的 SQL 一律在「練習專用資料庫」（PRACTICE_DATABASE_URL，與正式資料庫分開、權限只有自己這個庫）執行：
  1. 每次執行開一條新連線、一個交易，建立隨機名稱的 schema，把題組的資料表建在裡面
  2. 學生的查詢包成 SELECT * FROM (...) 子查詢，並用 extended protocol（prepare=True）送出：
     只能是單一一條查詢，不能夾帶 COMMIT、DROP 等第二條指令；只能查詢，不能新增修改（資料修改的 WITH 也不行）
  3. statement_timeout 限制執行時間、最多取 MAX_ROWS+1 筆
  4. 最後一律 ROLLBACK：學生做什麼都不會留下來
教師寫的建表 SQL 可以有多條指令，但只能是建表、新增資料等指令（見 ALLOWED_STATEMENT、FORBIDDEN_CALL）。
"""
import re
import secrets
from collections import Counter
from dataclasses import dataclass, field
from decimal import Decimal

import psycopg
from psycopg import sql as pgsql

from .config import settings

MAX_ROWS = 200           # 執行結果最多回傳幾筆（批改時比對上限另計）
GRADE_ROWS = 2000

# 建表 SQL 只允許這些指令開頭（先去掉字串與註解再檢查），另外不能呼叫系統函式
ALLOWED_STATEMENT = re.compile(
    r"^(create\s+(unique\s+)?index|create\s+table|create\s+view|insert\s+into|alter\s+table|update|comment\s+on)\b",
    re.IGNORECASE)
FORBIDDEN_CALL = re.compile(r"\b(pg_\w+|set_config|current_setting|dblink\w*|lo_\w+|txid_\w+)\b", re.IGNORECASE)
_STRING = re.compile(r"'(?:[^']|'')*'")
_LINE_COMMENT = re.compile(r"--[^\n]*")
_BLOCK_COMMENT = re.compile(r"/\*.*?\*/", re.DOTALL)


class SandboxError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


@dataclass
class Result:
    ok: bool
    columns: list[str] = field(default_factory=list)
    rows: list[list] = field(default_factory=list)
    truncated: bool = False
    error: str | None = None


def enabled() -> bool:
    return bool(settings.practice_database_url)


def strip_sql(sql: str) -> str:
    return _STRING.sub("''", _BLOCK_COMMENT.sub(" ", _LINE_COMMENT.sub(" ", sql)))


def check_schema_sql(sql: str) -> None:
    if not sql.strip():
        raise SandboxError("schema_empty", "請輸入建立資料表的 SQL")
    if len(sql) > settings.practice_schema_max_chars:
        raise SandboxError("schema_too_long", f"建表 SQL 最多 {settings.practice_schema_max_chars} 個字")
    stripped = strip_sql(sql)
    if m := FORBIDDEN_CALL.search(stripped):
        raise SandboxError("schema_forbidden", f"建表 SQL 不能呼叫「{m.group(0)}」")
    for stmt in (x.strip() for x in stripped.split(";")):
        if stmt and not ALLOWED_STATEMENT.match(stmt):
            first = " ".join(stmt.split()[:2])
            raise SandboxError("schema_forbidden",
                               f"建表 SQL 只能使用 CREATE TABLE、CREATE INDEX、CREATE VIEW、INSERT、ALTER TABLE、UPDATE，不能使用「{first}」")


def clean_query(sql: str) -> str:
    """學生的查詢：去掉結尾分號；空白或太長時拒絕。"""
    q = sql.strip()
    while q.endswith(";"):
        q = q[:-1].rstrip()
    if not q:
        raise SandboxError("query_empty", "請輸入 SQL")
    if len(q) > settings.practice_query_max_chars:
        raise SandboxError("query_too_long", f"SQL 最多 {settings.practice_query_max_chars} 個字")
    return q


def _value(v):
    if v is None or isinstance(v, (bool, int, str)):
        return v
    if isinstance(v, float):
        return round(v, 6)
    if isinstance(v, Decimal):
        n = v.normalize()
        return int(n) if n == n.to_integral_value() else float(round(n, 6))
    if isinstance(v, (bytes, memoryview)):
        return "<binary>"
    return str(v)          # 日期、時間、interval、JSON 等一律轉文字


def _message(e: psycopg.Error) -> str:
    if isinstance(e, psycopg.errors.QueryCanceled):
        return "執行超過時間限制（可能是查詢太複雜或少了 JOIN 條件）"
    diag = getattr(e, "diag", None)
    msg = (diag.message_primary if diag and diag.message_primary else str(e)).strip()
    if "cannot insert multiple commands" in msg:
        return "一次只能執行一條 SELECT 查詢"
    return msg.splitlines()[0][:300]


def run(schema_sql: str, queries: list[str], max_rows: int = MAX_ROWS) -> list[Result]:
    """在一次性的 schema 裡建表，依序執行 queries（每條都包成子查詢），回傳每條的結果。建表失敗丟 SandboxError。"""
    if not enabled():
        raise SandboxError("practice_unconfigured", "主機尚未設定 SQL 練習資料庫")
    check_schema_sql(schema_sql)                 # 每次執行前都再檢查一次（資料庫裡的內容也不直接信任）
    schema = "practice_" + secrets.token_hex(6)
    try:
        conn = psycopg.connect(settings.practice_database_url, connect_timeout=5)
    except psycopg.Error:
        raise SandboxError("practice_unavailable", "SQL 練習資料庫暫時無法連線")
    results = []
    try:
        with conn.cursor() as cur:
            cur.execute(f"SET LOCAL statement_timeout = '{int(settings.practice_timeout_ms)}ms'")
            cur.execute("SET LOCAL lock_timeout = '1s'")
            cur.execute(f"CREATE SCHEMA {schema}")
            cur.execute(f"SET LOCAL search_path = {schema}")
            try:
                cur.execute(schema_sql)
            except psycopg.Error as e:
                raise SandboxError("schema_error", f"建立練習資料表失敗：{_message(e)}")
            for q in queries:
                try:
                    q = clean_query(q)
                except SandboxError as e:
                    results.append(Result(False, error=e.message))
                    continue
                cur.execute("SAVEPOINT q")
                try:
                    cur.execute(f"SELECT * FROM (\n{q}\n) AS your_query LIMIT {max_rows + 1}", prepare=True)
                    cols = [d.name for d in cur.description]
                    rows = [[_value(v) for v in r] for r in cur.fetchall()]
                    results.append(Result(True, cols, rows[:max_rows], len(rows) > max_rows))
                    cur.execute("RELEASE SAVEPOINT q")
                except psycopg.Error as e:
                    cur.execute("ROLLBACK TO SAVEPOINT q")
                    results.append(Result(False, error=_message(e)))
    finally:
        try:
            conn.rollback()
        finally:
            conn.close()
    return results


def tables(schema_sql: str, sample: int = 5) -> list[dict]:
    """題組的資料表結構與前幾筆資料（學生看題目時參考）。"""
    if not enabled():
        raise SandboxError("practice_unconfigured", "主機尚未設定 SQL 練習資料庫")
    check_schema_sql(schema_sql)                 # 每次執行前都再檢查一次（資料庫裡的內容也不直接信任）
    schema = "practice_" + secrets.token_hex(6)
    conn = psycopg.connect(settings.practice_database_url, connect_timeout=5)
    try:
        with conn.cursor() as cur:
            cur.execute(f"SET LOCAL statement_timeout = '{int(settings.practice_timeout_ms)}ms'")
            cur.execute(f"CREATE SCHEMA {schema}")
            cur.execute(f"SET LOCAL search_path = {schema}")
            try:
                cur.execute(schema_sql)
            except psycopg.Error as e:
                raise SandboxError("schema_error", f"建立練習資料表失敗：{_message(e)}")
            cur.execute("""SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod),
                                  EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary
                                          AND a.attnum = ANY(i.indkey)) AS pk
                           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                           JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                           WHERE n.nspname = %s AND c.relkind = 'r'
                           ORDER BY c.oid, a.attnum""", (schema,))
            out: dict[str, dict] = {}
            for t, col, typ, pk in cur.fetchall():
                out.setdefault(t, {"name": t, "columns": []})["columns"].append({"name": col, "type": typ, "pk": pk})
            for t in out.values():
                cur.execute(pgsql.SQL("SELECT * FROM {} LIMIT %s").format(pgsql.Identifier(t["name"])),
                            (sample,))
                t["rows"] = [[_value(v) for v in r] for r in cur.fetchall()]
                cur.execute(pgsql.SQL("SELECT count(*) FROM {}").format(pgsql.Identifier(t["name"])))
                t["row_count"] = cur.fetchone()[0]
            return list(out.values())
    finally:
        conn.rollback()
        conn.close()


@dataclass
class Grade:
    correct: bool
    message: str
    student: Result
    expected_rows: int | None = None
    expected_columns: int | None = None
    missing: list[list] = field(default_factory=list)   # 正確結果有、你的沒有（最多 3 筆）
    extra: list[list] = field(default_factory=list)     # 你的結果有、正確結果沒有（最多 3 筆）


def _key(row):
    return tuple(repr(v) for v in row)


def compare(student: Result, expected: Result, order_matters: bool) -> Grade:
    """比對結果：欄位名稱不比（別名可以不同），比欄位數與每一列的值；order_matters 時連順序一起比。"""
    if not expected.ok:
        raise SandboxError("answer_error", f"這題的標準答案執行失敗：{expected.error}")
    base = {"student": student, "expected_rows": len(expected.rows), "expected_columns": len(expected.columns)}
    if not student.ok:
        return Grade(False, f"SQL 執行錯誤：{student.error}", **base)
    if student.truncated:
        return Grade(False, f"結果超過 {GRADE_ROWS} 筆，請檢查 JOIN 或 WHERE 條件", **base)
    if len(student.columns) != len(expected.columns):
        return Grade(False, f"欄位數不對：你的結果有 {len(student.columns)} 欄，正確結果有 {len(expected.columns)} 欄", **base)
    s_rows, e_rows = [_key(r) for r in student.rows], [_key(r) for r in expected.rows]
    same_rows = sorted(s_rows) == sorted(e_rows)
    if same_rows and (not order_matters or s_rows == e_rows):
        return Grade(True, "答對了！", **base)
    if same_rows:
        return Grade(False, "資料對了，但排列順序不對（這題要依題目指定的順序排序）", **base)
    sc, ec = Counter(s_rows), Counter(e_rows)
    missing, extra, seen = [], [], Counter()
    for r in expected.rows:                      # 每種多出／缺少的列只列一次
        k = _key(r)
        if ec[k] > sc[k] and not seen[("m", k)]:
            seen[("m", k)] += 1
            missing.append(r)
    for r in student.rows:
        k = _key(r)
        if sc[k] > ec[k] and not seen[("e", k)]:
            seen[("e", k)] += 1
            extra.append(r)
    msg = f"結果不對：你的結果有 {len(s_rows)} 筆，正確結果有 {len(e_rows)} 筆"
    return Grade(False, msg, **base, missing=missing[:3], extra=extra[:3])


def grade(schema_sql: str, student_sql: str, answer_sql: str, order_matters: bool) -> Grade:
    s, e = run(schema_sql, [student_sql, answer_sql], max_rows=GRADE_ROWS)
    return compare(s, e, order_matters)
