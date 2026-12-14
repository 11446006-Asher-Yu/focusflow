"""觀念測驗練習區 API（v0.17）。規則與 AI 提示詞在 app/quiz.py。

權限：
  教師／管理員（課程擁有者）：所有題目（含草稿與答案）、新增、修改、刪除、AI 出題、作答統計；
    自己試作答會批改但不記錄。
  學生（有效修課、課程已發布、老師開了觀念測驗）：只看得到已上架的題目，作答前看不到答案；
    作答後回傳對錯、正確答案、解析與影片時間點。
簡答題由 AI 評分，每題每人每天最多 settings.quiz_short_daily 次（控制 AI 費用）。
"""
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, StringConstraints

from .. import coins, quiz
from ..config import settings
from ..db import pool
from ..deps import CurrentUser
from ..pipeline import PipelineError
from ..pipeline.embedding import embed_texts, query_text, to_pgvector
from ..qa import _retrieve
from .courses import get_course_for_manage, get_course_for_view
from .practice import enable_area

router = APIRouter(prefix="/api", tags=["quiz"])

ANSWER_FIELDS = ("correct_option", "correct_bool", "accepted_answers", "numeric_answer", "tolerance",
                 "reference_answer", "rubric", "explanation")
QUESTION_COLUMNS = """q.question_id, q.course_id, q.position, q.qtype, q.prompt, q.options, q.correct_option,
                      q.correct_bool, q.accepted_answers, q.numeric_answer, q.tolerance, q.reference_answer,
                      q.rubric, q.explanation, q.video_id, q.start_sec, q.status, q.ai_generated,
                      v.title AS video_title, q.created_at, q.updated_at"""
QUESTION_FROM = "quiz_questions q LEFT JOIN videos v ON v.video_id = q.video_id"


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


def _is_manager(user: dict) -> bool:
    return user["role"] in ("teacher", "admin")


def _public(q: dict, *, reveal: bool) -> dict:
    """給學生的題目：作答前拿掉所有答案欄位。"""
    out = {k: v for k, v in q.items() if k not in ANSWER_FIELDS}
    if reveal:
        out["answer_text"] = quiz.answer_text(q)
        out["explanation"] = q["explanation"]
    return out


def _question_for(cur, question_id: int, user: dict, manage: bool = False) -> tuple[dict, dict]:
    cur.execute(f"SELECT {QUESTION_COLUMNS} FROM {QUESTION_FROM} WHERE q.question_id = %s", (question_id,))
    q = cur.fetchone()
    if q is None:
        raise _err(404, "quiz_not_found", "找不到這一題")
    try:
        if manage or _is_manager(user):
            if manage and not _is_manager(user):
                raise _err(403, "forbidden", "沒有權限")
            course = get_course_for_manage(cur, q["course_id"], user)
        else:
            course = get_course_for_view(cur, q["course_id"], user)
            if q["status"] != "published" or "quiz" not in course["practice_areas"]:
                raise _err(404, "quiz_not_found", "找不到這一題")
    except HTTPException as e:
        if e.status_code == 404:
            raise _err(404, "quiz_not_found", "找不到這一題")
        raise
    return q, course


def _check_video(cur, course_id: int, video_id: int | None) -> None:
    if video_id is None:
        return
    cur.execute("SELECT 1 FROM course_videos WHERE course_id = %s AND video_id = %s", (course_id, video_id))
    if cur.fetchone() is None:
        raise _err(400, "quiz_video_invalid", "對應的影片不在這門課裡")


# ---------------------------------------------------------------- 列表

@router.get("/courses/{course_id}/quiz")
def list_questions(course_id: int, user: CurrentUser):
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        course = get_course_for_view(cur, course_id, user)
        if _is_manager(user):
            cur.execute(f"""SELECT {QUESTION_COLUMNS},
                                   (SELECT count(*) FROM quiz_attempts a WHERE a.question_id = q.question_id) AS attempts,
                                   (SELECT count(DISTINCT a.user_id) FROM quiz_attempts a
                                     WHERE a.question_id = q.question_id) AS students,
                                   (SELECT count(DISTINCT a.user_id) FROM quiz_attempts a
                                     WHERE a.question_id = q.question_id AND a.is_correct) AS solved
                            FROM {QUESTION_FROM} WHERE q.course_id = %s ORDER BY q.position, q.question_id""",
                        (course_id,))
            return {"questions": cur.fetchall(), "enabled": "quiz" in course["practice_areas"]}
        if "quiz" not in course["practice_areas"]:
            return {"questions": [], "enabled": False}
        cur.execute(f"""SELECT {QUESTION_COLUMNS},
                               (SELECT count(*) FROM quiz_attempts a
                                 WHERE a.question_id = q.question_id AND a.user_id = %(u)s) AS my_attempts,
                               (SELECT bool_or(a.is_correct) FROM quiz_attempts a
                                 WHERE a.question_id = q.question_id AND a.user_id = %(u)s) AS my_solved,
                               (SELECT a.answer FROM quiz_attempts a WHERE a.question_id = q.question_id
                                 AND a.user_id = %(u)s ORDER BY a.created_at DESC LIMIT 1) AS my_last_answer
                        FROM {QUESTION_FROM}
                        WHERE q.course_id = %(c)s AND q.status = 'published'
                        ORDER BY q.position, q.question_id""", {"u": user["user_id"], "c": course_id})
        rows = cur.fetchall()
    return {"questions": [_public(q, reveal=q["my_attempts"] > 0) for q in rows], "enabled": True}


# ---------------------------------------------------------------- 教師：新增、修改、刪除

class QuestionBody(BaseModel):
    qtype: Literal["choice", "truefalse", "fill", "short"]
    prompt: str
    options: list[str] | None = None
    correct_option: int | None = None
    correct_bool: bool | None = None
    accepted_answers: list[str] | None = None
    numeric_answer: str | float | None = None
    tolerance: str | float | None = None
    reference_answer: str | None = None
    rubric: str | None = None
    explanation: str = ""
    video_id: int | None = None
    start_sec: float | None = Field(None, ge=0)


def _clean(body: dict) -> dict:
    try:
        return quiz.clean_question(body)
    except quiz.QuizError as e:
        raise _err(400, "quiz_invalid", e.message)


def _get(cur, question_id: int) -> dict:
    cur.execute(f"SELECT {QUESTION_COLUMNS} FROM {QUESTION_FROM} WHERE q.question_id = %s", (question_id,))
    return cur.fetchone()


def _insert(cur, course_id: int, q: dict, user: dict, *, video_id, start_sec, ai: bool) -> int:
    cur.execute("SELECT COALESCE(max(position), 0) + 1 AS n FROM quiz_questions WHERE course_id = %s", (course_id,))
    pos = cur.fetchone()["n"]
    cur.execute(
        """INSERT INTO quiz_questions (course_id, position, qtype, prompt, options, correct_option, correct_bool,
                                       accepted_answers, numeric_answer, tolerance, reference_answer, rubric,
                                       explanation, video_id, start_sec, ai_generated, created_by)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING question_id""",
        (course_id, pos, q["qtype"], q["prompt"], Jsonb(q["options"]) if q["options"] is not None else None,
         q["correct_option"], q["correct_bool"], q["accepted_answers"], q["numeric_answer"], q["tolerance"],
         q["reference_answer"], q["rubric"], q["explanation"], video_id, start_sec, ai, user["user_id"]))
    return cur.fetchone()["question_id"]


@router.post("/courses/{course_id}/quiz/questions", status_code=201)
def create_question(course_id: int, body: QuestionBody, user: CurrentUser):
    if not _is_manager(user):
        raise _err(403, "forbidden", "沒有權限")
    q = _clean(body.model_dump())
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
        _check_video(cur, course_id, body.video_id)
        qid = _insert(cur, course_id, q, user, video_id=body.video_id,
                      start_sec=body.start_sec if body.video_id else None, ai=False)
        enable_area(cur, course_id, "quiz")
        return {"question": _get(cur, qid)}


class QuestionPatch(QuestionBody):
    qtype: Literal["choice", "truefalse", "fill", "short"] | None = None
    prompt: str | None = None
    explanation: str | None = None
    status: Literal["draft", "published"] | None = None
    position: int | None = Field(None, ge=1)


@router.patch("/quiz/questions/{question_id}")
def update_question(question_id: int, body: QuestionPatch, user: CurrentUser):
    """修改題目內容（整題重新驗證）、上下架、調整順序、對應影片。"""
    sent = body.model_dump(exclude_unset=True)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        old, course = _question_for(cur, question_id, user, manage=True)
        content_keys = {"qtype", "prompt", "options", "correct_option", "correct_bool", "accepted_answers",
                        "numeric_answer", "tolerance", "reference_answer", "rubric", "explanation"}
        sets, params = ["updated_at = now()"], []
        if content_keys & sent.keys():
            merged = {**old, **{k: v for k, v in sent.items() if k in content_keys}}
            q = _clean(merged)
            for k in ("qtype", "prompt", "correct_option", "correct_bool", "accepted_answers", "numeric_answer",
                      "tolerance", "reference_answer", "rubric", "explanation"):
                sets.append(f"{k} = %s")
                params.append(q[k])
            sets.append("options = %s")
            params.append(Jsonb(q["options"]) if q["options"] is not None else None)
        if "video_id" in sent:
            _check_video(cur, course["course_id"], sent["video_id"])
            sets += ["video_id = %s", "start_sec = %s"]
            params += [sent["video_id"], sent.get("start_sec") if sent["video_id"] else None]
        elif "start_sec" in sent and old["video_id"]:
            sets.append("start_sec = %s")
            params.append(sent["start_sec"])
        if sent.get("status"):
            sets.append("status = %s")
            params.append(sent["status"])
        if sent.get("position"):
            sets.append("position = %s")
            params.append(sent["position"])
        cur.execute(f"UPDATE quiz_questions SET {', '.join(sets)} WHERE question_id = %s", (*params, question_id))
        return {"question": _get(cur, question_id)}


@router.delete("/quiz/questions/{question_id}")
def delete_question(question_id: int, user: CurrentUser):
    """刪除題目：學生的作答紀錄一起刪除。"""
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        _question_for(cur, question_id, user, manage=True)
        cur.execute("DELETE FROM quiz_questions WHERE question_id = %s", (question_id,))
    return {"ok": True}


# ---------------------------------------------------------------- 教師：AI 出題草稿

class DraftBody(BaseModel):
    focus: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    count: int = Field(5, ge=1, le=10)
    qtypes: list[Literal["choice", "truefalse", "fill", "short"]] = Field(default_factory=lambda: ["choice", "truefalse"])


@router.post("/courses/{course_id}/quiz/draft", status_code=201)
def ai_draft(course_id: int, body: DraftBody, user: CurrentUser):
    """依測驗重點檢索課程片段 → AI 出題 → 逐題驗證 → 存成草稿（全部未上架，老師審核後才上架）。
    每題對應到它根據的第一個片段的影片與時間點。"""
    if not _is_manager(user):
        raise _err(403, "forbidden", "沒有權限")
    qtypes = list(dict.fromkeys(body.qtypes)) or ["choice"]
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        get_course_for_manage(cur, course_id, user)
    try:
        qvec = to_pgvector(embed_texts([query_text(body.focus)])[0])
        with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
            rows = _retrieve(cur, course_id, qvec, 10)
        if not rows:
            raise _err(409, "course_not_ready", "這門課的影片還沒有可以搜尋的內容，等影片處理完成後再出題")
        sources = [{"rank": i + 1, "video_id": r["video_id"], "video_title": r["video_title"],
                    "start_sec": float(r["start_sec"]), "end_sec": float(r["end_sec"]), "excerpt": r["text"],
                    "source": r["source"]} for i, r in enumerate(rows)]
        reply = quiz.draft(body.focus, body.count, qtypes, sources)
    except PipelineError as e:
        raise _err(503 if e.code.endswith("unconfigured") else 502, e.code, e.message)

    by_rank = {s["rank"]: s for s in sources}
    drafts = []
    for item in (reply.data.get("questions") or [])[:body.count]:
        if not isinstance(item, dict) or item.get("qtype") not in qtypes:
            continue
        try:
            q = quiz.clean_draft(item)
        except quiz.QuizError:
            continue                                   # 不合格的題目直接丟掉
        used = [n for n in (item.get("used") or []) if isinstance(n, int) and n in by_rank]
        src = by_rank[used[0]] if used else None
        drafts.append((q, src))
    if not drafts:
        raise _err(502, "quiz_draft_invalid", "AI 沒有產生可用的題目，請換個測驗重點再試一次")
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        ids = [_insert(cur, course_id, q, user, video_id=src["video_id"] if src else None,
                       start_sec=src["start_sec"] if src else None, ai=True) for q, src in drafts]
        enable_area(cur, course_id, "quiz")
        cur.execute(f"SELECT {QUESTION_COLUMNS} FROM {QUESTION_FROM} WHERE q.question_id = ANY(%s) ORDER BY q.position",
                    (ids,))
        return {"questions": cur.fetchall(), "skipped": min(body.count, len(reply.data.get("questions") or [])) - len(ids)}


# ---------------------------------------------------------------- 作答

class AnswerBody(BaseModel):
    answer: str
    teach_check: int | None = None      # 校園地圖老師驗收：剛教完的那次練習 session_id（答對發學分幣）


def _teach_check_first_try(cur, session_id: int, q: dict, user_id: int) -> bool:
    """老師驗收能不能發學分幣：自己 3 天內完成的教學練習（同一門課），而且這題是練習結束後第一次作答。

    只算第一次作答，答錯後重答答對不發，避免用猜的領幣；同一次練習只發一次由帳本 UNIQUE 保證。
    """
    row = cur.execute(
        """SELECT finished_at FROM teach_sessions
           WHERE session_id = %s AND user_id = %s AND course_id = %s AND status = 'finished'
             AND finished_at >= now() - interval '3 days'""",
        (session_id, user_id, q["course_id"]),
    ).fetchone()
    if row is None:
        return False
    tried = cur.execute(
        "SELECT 1 FROM quiz_attempts WHERE question_id = %s AND user_id = %s AND created_at >= %s LIMIT 1",
        (q["question_id"], user_id, row["finished_at"]),
    ).fetchone()
    return tried is None


@router.post("/quiz/questions/{question_id}/answer")
def answer(question_id: int, body: AnswerBody, user: CurrentUser):
    text = body.answer.strip()
    if not text:
        raise _err(400, "answer_empty", "請先作答")
    if len(text) > quiz.MAX_ANSWER_CHARS:
        raise _err(400, "answer_too_long", f"答案最多 {quiz.MAX_ANSWER_CHARS} 個字")
    student = not _is_manager(user)
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        q, _ = _question_for(cur, question_id, user)
        if q["qtype"] == "short" and student:
            cur.execute("""SELECT count(*) AS n FROM quiz_attempts WHERE question_id = %s AND user_id = %s
                             AND created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Taipei') AT TIME ZONE 'Asia/Taipei'""",
                        (question_id, user["user_id"]))
            if cur.fetchone()["n"] >= settings.quiz_short_daily:
                raise _err(429, "quiz_short_limit", f"這題今天已經作答 {settings.quiz_short_daily} 次，明天再試")
    score = feedback = None
    tokens = (0, 0)
    if q["qtype"] == "short":
        try:
            score, feedback, reply = quiz.grade_short(q, text)
        except PipelineError as e:
            raise _err(503 if e.code.endswith("unconfigured") else 502, e.code, e.message)
        correct = score >= quiz.SHORT_PASS
        tokens = (reply.prompt_tokens, reply.output_tokens)
    else:
        correct = quiz.grade_auto(q, text)
    reward = None
    if student:
        with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
            first_try = body.teach_check is not None and _teach_check_first_try(cur, body.teach_check, q, user["user_id"])
            cur.execute("""INSERT INTO quiz_attempts (question_id, user_id, answer, is_correct, score, feedback,
                                                      prompt_tokens, output_tokens)
                           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                        (question_id, user["user_id"], text, correct, score, feedback, *tokens))
            if correct and first_try:
                reward = coins.award(cur, user["user_id"], "teach_check", f"teach_check:{body.teach_check}", q["course_id"])
    return {"reward": reward, "is_correct": correct, "score": score, "feedback": feedback, "answer_text": quiz.answer_text(q),
            "explanation": q["explanation"], "video_id": q["video_id"], "video_title": q["video_title"],
            "start_sec": q["start_sec"], "recorded": student}
