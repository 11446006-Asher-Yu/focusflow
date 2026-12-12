"""實作練習區 API（v0.14）：SQL 查詢練習。沙盒在 app/practice_sandbox.py，AI 出題在 app/practice.py。

權限：
  教師／管理員（可管理課程者）：建立、AI 出題、編輯、驗證、上下架、刪除、看統計；看得到標準答案
  學生（能打開課程者）：只看得到已上架題組裡已上架的題目，看不到標準答案；可執行、提交
  作答紀錄：教師看得到學生的作答與答對情形（使用者決定，2026-12-04：老師看得到學生的紀錄或得分）
"""
import threading
import time
from collections import defaultdict, deque
from typing import Annotated

from fastapi import APIRouter, HTTPException
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, StringConstraints

from .. import practice
from .. import practice_sandbox as sb
from ..config import settings
from ..db import pool
from ..deps import CurrentUser
from ..pipeline import PipelineError
from ..pipeline.embedding import embed_texts, query_text, to_pgvector
from ..qa import _retrieve
from .courses import get_course_for_manage, get_course_for_view

router = APIRouter(prefix="/api", tags=["practice"])

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)]
Prompt = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
Sql = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20000)]


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


def _sb_err(e: sb.SandboxError) -> HTTPException:
    status = 503 if e.code in ("practice_unconfigured", "practice_unavailable") else 400
    return _err(status, e.code, e.message)


# ---------------------------------------------------------------- 執行次數限制（每人每分鐘）

_runs: dict[int, deque] = defaultdict(deque)
_runs_lock = threading.Lock()


def _throttle(user_id: int) -> None:
    now = time.monotonic()
    with _runs_lock:
        q = _runs[user_id]
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= settings.practice_runs_per_minute:
            raise _err(429, "practice_too_fast", "執行太頻繁了，請等一下再試")
        q.append(now)


# ---------------------------------------------------------------- 權限與讀取


def enable_area(cur, course_id: int, area: str) -> None:
    """建立第一個題組／題目時順便開啟該練習區（v0.17：有內容的練習區視為已開啟）。"""
    cur.execute("""UPDATE courses SET practice_areas = array_append(practice_areas, %s::varchar), updated_at = now()
                   WHERE course_id = %s AND NOT (%s::varchar = ANY (practice_areas))""", (area, course_id, area))


def _is_manager(user: dict) -> bool:
    return user["role"] in ("teacher", "admin")


def _set_for(cur, set_id: int, user: dict, manage: bool = False, lock: bool = False) -> dict:
    """取得題組並檢查權限。學生只能看已上架的題組。沒有權限一律 404。"""
    cur.execute("SELECT * FROM practice_sets WHERE set_id = %s" + (" FOR UPDATE" if lock else ""), (set_id,))
    s = cur.fetchone()
    if s is None:
        raise _err(404, "practice_not_found", "找不到這個練習")
    try:
        if manage or _is_manager(user):
            get_course_for_manage(cur, s["course_id"], user)
        else:
            course = get_course_for_view(cur, s["course_id"], user)
            if s["status"] != "published" or "sql" not in course["practice_areas"]:
                raise _err(404, "practice_not_found", "找不到這個練習")
    except HTTPException as e:
        if e.status_code == 404:
            raise _err(404, "practice_not_found", "找不到這個練習")
        raise
    return s


def _problem_for(cur, problem_id: int, user: dict, manage: bool = False, lock: bool = False) -> tuple[dict, dict]:
    cur.execute("SELECT * FROM practice_problems WHERE problem_id = %s" + (" FOR UPDATE" if lock else ""),
                (problem_id,))
    p = cur.fetchone()
    if p is None:
        raise _err(404, "practice_not_found", "找不到這個題目")
    s = _set_for(cur, p["set_id"], user, manage=manage)
    if not _is_manager(user) and p["status"] != "published":
        raise _err(404, "practice_not_found", "找不到這個題目")
    return s, p


SET_LIST_COLUMNS = "set_id, course_id, kind, title, description, status, ai_generated, created_at, updated_at"
PROBLEM_PUBLIC = ["problem_id", "position", "title", "prompt", "order_matters", "hint", "status"]


def _recheck(cur, set_id: int, schema_sql: str) -> list[dict]:
    """在目前的資料表上重新執行題組所有標準答案：成功記下驗證時間；失敗或沒有結果則清除並下架。"""
    cur.execute("SELECT problem_id, answer_sql FROM practice_problems WHERE set_id = %s ORDER BY position", (set_id,))
    problems = cur.fetchall()
    if not problems:
        return []
    results = sb.run(schema_sql, [p["answer_sql"] for p in problems])
    report = []
    for p, r in zip(problems, results):
        error = r.error if not r.ok else ("標準答案沒有回傳任何資料" if not r.rows else None)
        if error:
            cur.execute("""UPDATE practice_problems SET answer_checked_at = NULL, check_error = %s, status = 'draft',
                                  updated_at = now() WHERE problem_id = %s""", (error, p["problem_id"]))
        else:
            cur.execute("""UPDATE practice_problems SET answer_checked_at = now(), check_error = NULL, updated_at = now()
                           WHERE problem_id = %s""", (p["problem_id"],))
        report.append({"problem_id": p["problem_id"], "ok": error is None, "error": error})
    return report


def _check_one(schema_sql: str, answer_sql: str) -> tuple[str | None, sb.Result | None]:
    r = sb.run(schema_sql, [answer_sql])[0]
    if not r.ok:
        return r.error, r
    return ("標準答案沒有回傳任何資料" if not r.rows else None), r


# ---------------------------------------------------------------- 列表

@router.get("/courses/{course_id}/practice")
def list_sets(course_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        course = get_course_for_view(cur, course_id, user)
        manager = _is_manager(user)
        if not manager and "sql" not in course["practice_areas"]:
            return {"sets": [], "enabled": sb.enabled()}          # 老師沒開 SQL 練習：學生看不到（v0.17）
        cur.execute(
            f"""SELECT {SET_LIST_COLUMNS},
                       (SELECT count(*) FROM practice_problems p WHERE p.set_id = s.set_id
                          AND (%(m)s OR p.status = 'published')) AS problem_count,
                       (SELECT count(*) FROM practice_problems p WHERE p.set_id = s.set_id
                          AND p.status = 'published') AS published_count,
                       (SELECT count(DISTINCT a.problem_id) FROM practice_attempts a
                          JOIN practice_problems p ON p.problem_id = a.problem_id
                          WHERE p.set_id = s.set_id AND p.status = 'published'
                            AND a.user_id = %(u)s AND a.is_correct) AS solved_count
                FROM practice_sets s
                WHERE s.course_id = %(c)s AND (%(m)s OR s.status = 'published')
                ORDER BY s.created_at""",
            {"c": course_id, "u": user["user_id"], "m": manager})
        sets = cur.fetchall()
    return {"sets": [s for s in sets if manager or s["problem_count"] > 0], "enabled": sb.enabled()}


# ---------------------------------------------------------------- 教師：建立題組

class DraftBody(BaseModel):
    focus: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    count: int = Field(5, ge=1, le=8)


@router.post("/courses/{course_id}/practice/draft", status_code=201)
def ai_draft(course_id: int, body: DraftBody, user: CurrentUser):
    """AI 出題草稿：依練習重點檢索課程片段 → Gemini 出資料表與題目 → 實際執行驗證 → 存成草稿（全部未上架）。"""
    if not _is_manager(user):
        raise _err(403, "forbidden", "沒有權限")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
    if not sb.enabled():
        raise _err(503, "practice_unconfigured", "主機尚未設定 SQL 練習資料庫")
    try:
        qvec = to_pgvector(embed_texts([query_text(body.focus)])[0])
        with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
            rows = _retrieve(cur, course_id, qvec, 10)
        sources = [{"rank": i + 1, "video_id": r["video_id"], "video_title": r["video_title"],
                    "start_sec": float(r["start_sec"]), "end_sec": float(r["end_sec"]), "excerpt": r["text"],
                    "source": r["source"]} for i, r in enumerate(rows)]
        reply = practice.draft(body.focus, body.count, sources)
    except PipelineError as e:
        raise _err(503 if e.code.endswith("unconfigured") else 502, e.code, e.message)

    d = reply.data
    schema_sql = str(d.get("schema_sql") or "").strip()
    try:
        sb.check_schema_sql(schema_sql)
        sb.tables(schema_sql)                    # 實際建一次表，確認可以執行
    except sb.SandboxError as e:
        raise _err(502, "practice_draft_invalid", f"AI 產生的資料表無法使用，請再試一次（{e.message}）")
    by_rank = {s["rank"]: s for s in sources}
    problems = []
    for p in (d.get("problems") or [])[:body.count]:
        if not isinstance(p, dict) or not str(p.get("prompt") or "").strip() or not str(p.get("answer_sql") or "").strip():
            continue
        used = [n for n in (p.get("used") or []) if isinstance(n, int) and n in by_rank]
        problems.append({
            "title": str(p.get("title") or "").strip()[:100] or f"第 {len(problems) + 1} 題",
            "prompt": str(p["prompt"]).strip()[:4000],
            "answer_sql": sb.clean_query(str(p["answer_sql"])) if str(p["answer_sql"]).strip(" ;") else "",
            "order_matters": bool(p.get("order_matters")),
            "hint": str(p.get("hint") or "").strip()[:1000],
            "sources": [{k: by_rank[n][k] for k in ("video_id", "video_title", "start_sec", "end_sec", "excerpt", "source")}
                        for n in dict.fromkeys(used)],
        })
    if not problems:
        raise _err(502, "practice_draft_invalid", "AI 沒有產生可用的題目，請換個練習重點再試一次")

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute("""INSERT INTO practice_sets (course_id, title, description, schema_sql, ai_generated, created_by)
                       VALUES (%s, %s, %s, %s, TRUE, %s) RETURNING set_id""",
                    (course_id, str(d.get("title") or body.focus).strip()[:100] or body.focus,
                     str(d.get("description") or "").strip()[:4000], schema_sql, user["user_id"]))
        set_id = cur.fetchone()["set_id"]
        enable_area(cur, course_id, "sql")
        cur.executemany(
            """INSERT INTO practice_problems (set_id, position, title, prompt, answer_sql, order_matters, hint,
                                              ai_generated, sources) VALUES (%s, %s, %s, %s, %s, %s, %s, TRUE, %s)""",
            [(set_id, i + 1, p["title"], p["prompt"], p["answer_sql"] or "SELECT 1 WHERE FALSE", p["order_matters"],
              p["hint"], Jsonb(p["sources"])) for i, p in enumerate(problems)])
        _recheck(cur, set_id, schema_sql)
    return get_set(set_id, user)


class SetBody(BaseModel):
    title: Title
    description: Text = ""
    schema_sql: Sql


@router.post("/courses/{course_id}/practice", status_code=201)
def create_set(course_id: int, body: SetBody, user: CurrentUser):
    if not _is_manager(user):
        raise _err(403, "forbidden", "沒有權限")
    try:
        sb.check_schema_sql(body.schema_sql)
        sb.tables(body.schema_sql)
    except sb.SandboxError as e:
        raise _sb_err(e)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        cur.execute("""INSERT INTO practice_sets (course_id, title, description, schema_sql, created_by)
                       VALUES (%s, %s, %s, %s, %s) RETURNING set_id""",
                    (course_id, body.title, body.description, body.schema_sql, user["user_id"]))
        set_id = cur.fetchone()["set_id"]
        enable_area(cur, course_id, "sql")
    return get_set(set_id, user)


# ---------------------------------------------------------------- 題組內容

def _stats_by_problem(cur, set_id: int) -> dict[int, dict]:
    cur.execute("""SELECT a.problem_id, count(*) AS attempts, count(DISTINCT a.user_id) AS students,
                          count(DISTINCT a.user_id) FILTER (WHERE a.is_correct) AS solved
                   FROM practice_attempts a JOIN practice_problems p ON p.problem_id = a.problem_id
                   JOIN users u ON u.user_id = a.user_id AND u.role = 'student'
                   WHERE p.set_id = %s GROUP BY a.problem_id""", (set_id,))
    return {r.pop("problem_id"): r for r in cur.fetchall()}


@router.get("/practice/sets/{set_id}")
def get_set(set_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s = _set_for(cur, set_id, user)
        manager = _is_manager(user)
        cur.execute("SELECT * FROM practice_problems WHERE set_id = %s AND (%s OR status = 'published') "
                    "ORDER BY position", (set_id, manager))
        problems = cur.fetchall()
        cur.execute("""SELECT DISTINCT ON (problem_id) problem_id, sql_text, is_correct, created_at
                       FROM practice_attempts WHERE user_id = %s AND problem_id = ANY(%s)
                       ORDER BY problem_id, created_at DESC""", (user["user_id"], [p["problem_id"] for p in problems]))
        last = {r["problem_id"]: r for r in cur.fetchall()}
        cur.execute("""SELECT problem_id, bool_or(is_correct) AS solved, count(*) AS attempts
                       FROM practice_attempts WHERE user_id = %s AND problem_id = ANY(%s) GROUP BY problem_id""",
                    (user["user_id"], [p["problem_id"] for p in problems]))
        mine = {r["problem_id"]: r for r in cur.fetchall()}
        stats = _stats_by_problem(cur, set_id) if manager else {}
    out_problems = []
    for p in problems:
        row = {k: p[k] for k in PROBLEM_PUBLIC}
        row["solved"] = bool(mine.get(p["problem_id"], {}).get("solved"))
        row["attempts"] = mine.get(p["problem_id"], {}).get("attempts", 0)
        row["last_sql"] = last.get(p["problem_id"], {}).get("sql_text")
        if manager:
            row.update({k: p[k] for k in ("answer_sql", "ai_generated", "sources", "answer_checked_at", "check_error")})
            row["stats"] = stats.get(p["problem_id"], {"attempts": 0, "students": 0, "solved": 0})
        out_problems.append(row)
    out = {k: s[k] for k in ("set_id", "course_id", "kind", "title", "description", "status", "ai_generated",
                             "created_at", "updated_at")}
    if manager:
        out["schema_sql"] = s["schema_sql"]
    out["problems"] = out_problems
    out["viewer"] = "manager" if manager else "student"
    return out


@router.get("/practice/sets/{set_id}/tables")
def set_tables(set_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s = _set_for(cur, set_id, user)
    try:
        return {"tables": sb.tables(s["schema_sql"])}
    except sb.SandboxError as e:
        raise _sb_err(e)


class SetPatch(BaseModel):
    title: Title | None = None
    description: Text | None = None
    schema_sql: Sql | None = None
    status: str | None = Field(None, pattern="^(draft|published)$")


@router.patch("/practice/sets/{set_id}")
def update_set(set_id: int, body: SetPatch, user: CurrentUser):
    """修改題組；改了建表 SQL 會重新驗證所有標準答案，失敗的題目自動下架。"""
    if not _is_manager(user):
        raise _err(403, "forbidden", "沒有權限")
    if body.schema_sql is not None:
        try:
            sb.check_schema_sql(body.schema_sql)
            sb.tables(body.schema_sql)
        except sb.SandboxError as e:
            raise _sb_err(e)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s = _set_for(cur, set_id, user, manage=True, lock=True)
        if body.status == "published":
            cur.execute("SELECT count(*) AS n FROM practice_problems WHERE set_id = %s AND status = 'published'",
                        (set_id,))
            if cur.fetchone()["n"] == 0:
                raise _err(409, "no_published_problems", "請先上架至少一題，再上架題組")
        cur.execute("""UPDATE practice_sets SET title = COALESCE(%s, title), description = COALESCE(%s, description),
                              schema_sql = COALESCE(%s, schema_sql), status = COALESCE(%s, status), updated_at = now()
                       WHERE set_id = %s""",
                    (body.title, body.description, body.schema_sql, body.status, set_id))
        report = None
        if body.schema_sql is not None and body.schema_sql != s["schema_sql"]:
            report = _recheck(cur, set_id, body.schema_sql)
    out = get_set(set_id, user)
    out["recheck"] = report
    return out


@router.delete("/practice/sets/{set_id}")
def delete_set(set_id: int, user: CurrentUser):
    if not _is_manager(user):
        raise _err(403, "forbidden", "沒有權限")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        _set_for(cur, set_id, user, manage=True, lock=True)
        cur.execute("DELETE FROM practice_sets WHERE set_id = %s", (set_id,))
    return {"ok": True}


# ---------------------------------------------------------------- 題目

class ProblemBody(BaseModel):
    title: Title
    prompt: Prompt
    answer_sql: Sql
    order_matters: bool = False
    hint: Text = ""


@router.post("/practice/sets/{set_id}/problems", status_code=201)
def add_problem(set_id: int, body: ProblemBody, user: CurrentUser):
    if not _is_manager(user):
        raise _err(403, "forbidden", "沒有權限")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s = _set_for(cur, set_id, user, manage=True)
    try:
        answer = sb.clean_query(body.answer_sql)
        error, _ = _check_one(s["schema_sql"], answer)
    except sb.SandboxError as e:
        raise _sb_err(e)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        _set_for(cur, set_id, user, manage=True, lock=True)
        cur.execute("SELECT COALESCE(max(position), 0) + 1 AS n FROM practice_problems WHERE set_id = %s", (set_id,))
        pos = cur.fetchone()["n"]
        cur.execute("""INSERT INTO practice_problems (set_id, position, title, prompt, answer_sql, order_matters, hint,
                                                      answer_checked_at, check_error)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, CASE WHEN %s::text IS NULL THEN now() END, %s)""",
                    (set_id, pos, body.title, body.prompt, answer, body.order_matters, body.hint, error, error))
    return get_set(set_id, user)


class ProblemPatch(BaseModel):
    title: Title | None = None
    prompt: Prompt | None = None
    answer_sql: Sql | None = None
    order_matters: bool | None = None
    hint: Text | None = None
    status: str | None = Field(None, pattern="^(draft|published)$")


@router.patch("/practice/problems/{problem_id}")
def update_problem(problem_id: int, body: ProblemPatch, user: CurrentUser):
    if not _is_manager(user):
        raise _err(403, "forbidden", "沒有權限")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s, p = _problem_for(cur, problem_id, user, manage=True)
    answer = p["answer_sql"]
    checked = None
    if body.answer_sql is not None:
        try:
            answer = sb.clean_query(body.answer_sql)
            error, _ = _check_one(s["schema_sql"], answer)
        except sb.SandboxError as e:
            raise _sb_err(e)
        checked = {"error": error}
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        _, p = _problem_for(cur, problem_id, user, manage=True, lock=True)
        if checked is not None:
            cur.execute("""UPDATE practice_problems SET answer_sql = %s, check_error = %s,
                                  answer_checked_at = CASE WHEN %s::text IS NULL THEN now() END,
                                  status = CASE WHEN %s::text IS NULL THEN status ELSE 'draft' END
                           WHERE problem_id = %s""",
                        (answer, checked["error"], checked["error"], checked["error"], problem_id))
            p["answer_checked_at"] = None if checked["error"] else True
        if body.status == "published" and not p["answer_checked_at"]:
            raise _err(409, "answer_not_checked", "標準答案要先驗證成功（能執行且有結果）才能上架")
        cur.execute("""UPDATE practice_problems SET title = COALESCE(%s, title), prompt = COALESCE(%s, prompt),
                              order_matters = COALESCE(%s, order_matters), hint = COALESCE(%s, hint),
                              status = COALESCE(%s, status), updated_at = now()
                       WHERE problem_id = %s""",
                    (body.title, body.prompt, body.order_matters, body.hint, body.status, problem_id))
        # 題組裡已經沒有上架的題目時，題組也下架（學生不會看到空的題組）
        cur.execute("""UPDATE practice_sets SET status = 'draft', updated_at = now()
                       WHERE set_id = %s AND status = 'published' AND NOT EXISTS (
                           SELECT 1 FROM practice_problems WHERE set_id = %s AND status = 'published')""",
                    (p["set_id"], p["set_id"]))
    out = get_set(p["set_id"], user)
    if checked is not None:
        out["check_error"] = checked["error"]
    return out


@router.delete("/practice/problems/{problem_id}")
def delete_problem(problem_id: int, user: CurrentUser):
    if not _is_manager(user):
        raise _err(403, "forbidden", "沒有權限")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        _, p = _problem_for(cur, problem_id, user, manage=True, lock=True)
        cur.execute("DELETE FROM practice_problems WHERE problem_id = %s", (problem_id,))
        cur.execute("""UPDATE practice_sets SET status = 'draft', updated_at = now()
                       WHERE set_id = %s AND status = 'published' AND NOT EXISTS (
                           SELECT 1 FROM practice_problems WHERE set_id = %s AND status = 'published')""",
                    (p["set_id"], p["set_id"]))
    return get_set(p["set_id"], user)


# ---------------------------------------------------------------- 執行與提交

class SqlBody(BaseModel):
    sql: Annotated[str, StringConstraints(max_length=20000)]


def _result_json(r: sb.Result) -> dict:
    return {"ok": r.ok, "columns": r.columns, "rows": r.rows, "truncated": r.truncated, "error": r.error}


@router.post("/practice/sets/{set_id}/run")
def run_sql(set_id: int, body: SqlBody, user: CurrentUser):
    """執行（不批改、不記錄）：看看自己的查詢結果。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s = _set_for(cur, set_id, user)
    _throttle(user["user_id"])
    try:
        return _result_json(sb.run(s["schema_sql"], [body.sql])[0])
    except sb.SandboxError as e:
        raise _sb_err(e)


@router.post("/practice/problems/{problem_id}/submit")
def submit(problem_id: int, body: SqlBody, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s, p = _problem_for(cur, problem_id, user)
    if not body.sql.strip(" ;\n\t"):
        raise _err(400, "query_empty", "請輸入 SQL")
    _throttle(user["user_id"])
    try:
        g = sb.grade(s["schema_sql"], body.sql, p["answer_sql"], p["order_matters"])
    except sb.SandboxError as e:
        raise _sb_err(e)
    with pool.connection() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO practice_attempts (problem_id, user_id, sql_text, is_correct, message)
                       VALUES (%s, %s, %s, %s, %s)""",
                    (problem_id, user["user_id"], body.sql.strip()[:20000], g.correct, g.message))
        cur.execute("INSERT INTO usage_logs (user_id, course_id, event, metadata) VALUES (%s, %s, 'practice', %s)",
                    (user["user_id"], s["course_id"], Jsonb({"problem_id": problem_id, "correct": g.correct})))
    student = g.student
    return {
        "correct": g.correct, "message": g.message,
        "result": _result_json(sb.Result(student.ok, student.columns, student.rows[:sb.MAX_ROWS],
                                         student.truncated or len(student.rows) > sb.MAX_ROWS, student.error)),
        "expected_rows": g.expected_rows, "expected_columns": g.expected_columns,
        "missing": g.missing, "extra": g.extra,
        "sources": [] if g.correct else p["sources"],          # 答錯時附上相關的影片片段
    }


# ---------------------------------------------------------------- 教師：學生作答情形

@router.get("/practice/sets/{set_id}/stats")
def set_stats(set_id: int, user: CurrentUser):
    if not _is_manager(user):
        raise _err(403, "forbidden", "沒有權限")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        s = _set_for(cur, set_id, user, manage=True)
        cur.execute("SELECT count(*) AS n FROM practice_problems WHERE set_id = %s AND status = 'published'", (set_id,))
        total = cur.fetchone()["n"]
        # 修課中的學生（沒作答的也列出，老師才知道誰還沒開始）
        cur.execute(
            """SELECT u.user_id, u.name, u.email,
                      count(a.attempt_id) AS attempts,
                      count(DISTINCT a.problem_id) FILTER (WHERE a.is_correct AND p.status = 'published') AS solved,
                      max(a.created_at) AS last_at
               FROM enrollments e JOIN users u ON u.user_id = e.student_id
               LEFT JOIN practice_problems p ON p.set_id = %(s)s
               LEFT JOIN practice_attempts a ON a.problem_id = p.problem_id AND a.user_id = u.user_id
               WHERE e.course_id = %(c)s AND e.status = 'active'
               GROUP BY u.user_id, u.name, u.email
               ORDER BY solved DESC, u.name""", {"s": set_id, "c": s["course_id"]})
        students = cur.fetchall()
        # 每題最近的錯誤寫法（讓老師看常見錯誤）
        cur.execute("""SELECT a.problem_id, u.name AS student_name, a.sql_text, a.message, a.created_at
                       FROM practice_attempts a JOIN practice_problems p ON p.problem_id = a.problem_id
                       JOIN users u ON u.user_id = a.user_id AND u.role = 'student'
                       WHERE p.set_id = %s AND NOT a.is_correct
                       ORDER BY a.created_at DESC LIMIT 30""", (set_id,))
        wrong = cur.fetchall()
    return {"published_problems": total, "students": students, "recent_wrong": wrong}
