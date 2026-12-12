"""LINE 對話服務（手冊 UC-05、圖 5-3-5、表 6-1-12～6-1-14、圖 7-4-5）。

對話狀態（line_accounts）：
  未綁定 ──傳送有效綁定碼──▶ 已綁定、未選課（idle，active_course_id NULL）
  「切換課程」──▶ awaiting_course_selection（列出最多 4 門課的按鈕）
  點選課程（再確認修課資格、已發布、有影片）──▶ 已選課（idle，active_course_id 有值）
  已選課時的一般文字 ──▶ 走跟網頁相同的問答流程（同一套次數限制、快取、檢索與生成）

按鈕回傳的 postback 可以被偽造，所以點選後一律重新檢查狀態與修課資格（表 6-1-13 設計理由）。
"""
import hashlib
import logging
import re
import secrets
from urllib.parse import parse_qs, quote

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .. import qa
from ..config import settings
from ..db import pool
from . import client
from .client import text

log = logging.getLogger("focusflow.line")

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"     # 去掉容易看錯的 0/O、1/I
CODE_LENGTH = 8
MAX_COURSE_BUTTONS = 4                                 # LINE 按鈕範本最多 4 個按鈕
MAX_SOURCES = 3

CMD_SWITCH = "切換課程"
CMD_HELP = {"說明", "幫助", "help", "?", "？"}
CMD_CURRENT = "目前課程"
_BIND = re.compile(r"^綁定\s*[:：]?\s*([A-Za-z0-9]{4})-?([A-Za-z0-9]{4})$")

HELP = (
    "FocusFlow 課程問答小幫手\n"
    "・輸入「切換課程」選擇要提問的課程\n"
    f"・選好課程後，直接輸入問題（{settings.question_max_chars} 字以內）\n"
    "・輸入「目前課程」查看正在提問的課程"
    + (f"\n・每天最多 {settings.daily_question_limit} 題，與網站合併計算（直接由常見問題回覆的不計）"
       if settings.daily_question_limit > 0 else "")
)
NOT_BOUND = "你還沒有綁定 FocusFlow 帳號。請先登入網站，到「LINE 綁定」頁取得綁定碼，再把「綁定 綁定碼」傳給我。"


# ---------------------------------------------------------------- 綁定碼

def hash_code(code: str) -> str:
    return hashlib.sha256(code.encode()).hexdigest()


def new_bind_code() -> str:
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))


def format_code(code: str) -> str:
    return f"{code[:4]}-{code[4:]}"


def bind_message(code: str) -> str:
    return f"綁定 {format_code(code)}"


def add_friend_url() -> str | None:
    return f"https://line.me/R/ti/p/{quote(settings.line_bot_id)}" if settings.line_bot_id else None


def send_message_url(message: str) -> str | None:
    """在手機上開啟 LINE、對官方帳號預先填好訊息（使用者仍需自己按送出）。"""
    if not settings.line_bot_id:
        return None
    return f"https://line.me/R/oaMessage/{quote(settings.line_bot_id)}/?{quote(message)}"


MUST_CHANGE_PASSWORD = "你的密碼還是初始密碼（學號），請先登入 FocusFlow 網站，到「個人資料」修改密碼後再提問。"


# ---------------------------------------------------------------- 共用查詢

def _account(cur, line_user_id: str) -> dict | None:
    cur.execute(
        """SELECT la.user_id, la.active_course_id, la.chat_state, u.name, u.role, u.is_active,
                  u.must_change_password
           FROM line_accounts la JOIN users u ON u.user_id = la.user_id
           WHERE la.line_user_id = %s""",
        (line_user_id,),
    )
    return cur.fetchone()


def accessible_course(cur, user_id: int, course_id: int) -> dict | None:
    """學生有效修課且已發布的課程，附上已處理完成的影片數。"""
    cur.execute(
        """SELECT c.course_id, c.title,
                  (SELECT count(*) FROM course_videos cv JOIN videos v ON v.video_id = cv.video_id
                   WHERE cv.course_id = c.course_id AND v.status = 'completed') AS ready_videos
           FROM courses c
           JOIN enrollments e ON e.course_id = c.course_id AND e.student_id = %s AND e.status = 'active'
           WHERE c.course_id = %s AND c.status = 'published'""",
        (user_id, course_id),
    )
    return cur.fetchone()


def _select_course(cur, user_id: int, course: dict) -> None:
    cur.execute(
        """UPDATE line_accounts SET active_course_id = %s, chat_state = 'idle', context_since = now()
           WHERE user_id = %s""",
        (course["course_id"], user_id),
    )


def _clear_course(cur, user_id: int) -> None:
    cur.execute(
        """UPDATE line_accounts SET active_course_id = NULL, chat_state = 'idle', context_since = now()
           WHERE user_id = %s""",
        (user_id,),
    )


# ---------------------------------------------------------------- 事件分派

def handle_events(events: list[dict]) -> None:
    """逐一處理；單一事件失敗只記錄，不影響下一個（表 9-1-23）。"""
    for event in events:
        try:
            handle_event(event)
        except Exception:
            log.exception("LINE 事件處理失敗：type=%s", event.get("type"))


def handle_event(event: dict) -> None:
    source = event.get("source") or {}
    line_user_id = source.get("userId")
    if source.get("type") != "user" or not line_user_id:
        return                                         # 只處理一對一聊天
    token = event.get("replyToken")
    kind = event.get("type")

    if kind == "follow":
        client.reply(token, line_user_id, [text("歡迎使用 FocusFlow！\n" + NOT_BOUND)])
    elif kind == "message" and (event.get("message") or {}).get("type") == "text":
        on_text(line_user_id, token, event["message"]["text"].strip())
    elif kind == "message":
        client.reply(token, line_user_id, [text("目前只看得懂文字訊息喔。")])
    elif kind == "postback":
        on_postback(line_user_id, token, (event.get("postback") or {}).get("data", ""))


def on_text(line_user_id: str, token: str | None, message: str) -> None:
    if m := _BIND.match(message):
        return bind(line_user_id, token, (m.group(1) + m.group(2)).upper())

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        account = _account(cur, line_user_id)
    if account is None:
        return client.reply(token, line_user_id, [text(NOT_BOUND)])
    if not account["is_active"]:
        return client.reply(token, line_user_id, [text("你的 FocusFlow 帳號已停用，請聯絡老師或管理員。")])
    if account["must_change_password"]:
        return client.reply(token, line_user_id, [text(MUST_CHANGE_PASSWORD)])

    if message in CMD_HELP:
        return client.reply(token, line_user_id, [text(HELP)])
    if message == CMD_SWITCH:
        return list_courses(line_user_id, token, account)
    if message == CMD_CURRENT:
        return current_course(line_user_id, token, account)
    ask(line_user_id, token, account, message)


# ---------------------------------------------------------------- 綁定（表 6-1-12）

def bind(line_user_id: str, token: str | None, code: str) -> None:
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """DELETE FROM line_bind_tokens WHERE token = %s
               RETURNING user_id, course_id, expires_at > now() AS valid""",
            (hash_code(code),),
        )
        row = cur.fetchone()                           # 用過即刪，過期的也一併刪掉
        if row is None or not row["valid"]:
            conn.commit()
            return client.reply(token, line_user_id, [text("綁定碼無效或已過期，請重新從網站取得。")])

        cur.execute("SELECT user_id, name, role, is_active FROM users WHERE user_id = %s", (row["user_id"],))
        user = cur.fetchone()
        if user is None or not user["is_active"] or user["role"] != "student":
            conn.commit()
            return client.reply(token, line_user_id, [text("這個帳號無法綁定 LINE，請聯絡老師或管理員。")])

        # 同一個 LINE 帳號改綁：以最新一次為準，先解除舊綁定再寫入（line_user_id 唯一）
        cur.execute("DELETE FROM line_accounts WHERE line_user_id = %s AND user_id <> %s",
                    (line_user_id, user["user_id"]))
        cur.execute(
            """INSERT INTO line_accounts (user_id, line_user_id) VALUES (%s, %s)
               ON CONFLICT (user_id) DO UPDATE
                 SET line_user_id = EXCLUDED.line_user_id, active_course_id = NULL, chat_state = 'idle',
                     context_since = now(), bound_at = now()""",
            (user["user_id"], line_user_id),
        )
        cur.execute("INSERT INTO usage_logs (user_id, event, metadata) VALUES (%s, 'line_bind', %s)",
                    (user["user_id"], Jsonb({"course_id": row["course_id"]})))

        reply = f"綁定成功！{user['name']}，你好。"
        # 從課程頁取得的綁定碼：直接選定那門課（同樣確認資格與是否有影片）
        course = accessible_course(cur, user["user_id"], row["course_id"]) if row["course_id"] else None
        if course and course["ready_videos"] > 0:
            _select_course(cur, user["user_id"], course)
            reply += f"\n目前提問課程：{course['title']}\n直接輸入問題就可以了。"
        else:
            reply += "\n請輸入「切換課程」選擇要提問的課程。"
    client.reply(token, line_user_id, [text(reply)])


# ---------------------------------------------------------------- 切換課程（表 6-1-13）

def list_courses(line_user_id: str, token: str | None, account: dict) -> None:
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """SELECT c.course_id, c.title FROM courses c
               JOIN enrollments e ON e.course_id = c.course_id AND e.student_id = %s AND e.status = 'active'
               WHERE c.status = 'published' ORDER BY c.title, c.course_id""",
            (account["user_id"],),
        )
        courses = cur.fetchall()
        if not courses:
            return client.reply(token, line_user_id, [text("目前沒有可切換的課程。老師把你加入課程並發布後就能提問。")])
        cur.execute("UPDATE line_accounts SET chat_state = 'awaiting_course_selection' WHERE user_id = %s",
                    (account["user_id"],))

    shown = courses[:MAX_COURSE_BUTTONS]
    prompt = "請選擇要提問的課程"
    if len(courses) > MAX_COURSE_BUTTONS:
        prompt += f"（共 {len(courses)} 門，這裡只列出前 {MAX_COURSE_BUTTONS} 門，其他課程請在網站提問）"
    template = {
        "type": "template",
        "altText": prompt,
        "template": {
            "type": "buttons",
            "text": prompt[:160],
            "actions": [
                {"type": "postback", "label": _label(c["title"]), "displayText": c["title"][:300],
                 "data": f"action=select_course&course_id={c['course_id']}"}
                for c in shown
            ],
        },
    }
    client.reply(token, line_user_id, [template])


def _label(title: str) -> str:
    return title if len(title) <= 20 else title[:19] + "…"


def on_postback(line_user_id: str, token: str | None, data: str) -> None:
    params = parse_qs(data)
    if params.get("action") != ["select_course"]:
        return
    try:
        course_id = int(params["course_id"][0])
    except (KeyError, ValueError, IndexError):
        return

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        account = _account(cur, line_user_id)
        if account is None:
            return client.reply(token, line_user_id, [text(NOT_BOUND)])
        if not account["is_active"]:
            return client.reply(token, line_user_id, [text("你的 FocusFlow 帳號已停用，請聯絡老師或管理員。")])
        if account["must_change_password"]:
            return client.reply(token, line_user_id, [text(MUST_CHANGE_PASSWORD)])
        if account["chat_state"] != "awaiting_course_selection":
            return client.reply(token, line_user_id, [text("請先輸入「切換課程」，再點選課程。")])
        course = accessible_course(cur, account["user_id"], course_id)
        if course is None:                                                       # E4
            cur.execute("UPDATE line_accounts SET chat_state = 'idle' WHERE user_id = %s", (account["user_id"],))
            reply = "你沒有這門課的存取權限。請輸入「切換課程」重新選擇。"
        elif course["ready_videos"] == 0:                                        # E5
            cur.execute("UPDATE line_accounts SET chat_state = 'idle' WHERE user_id = %s", (account["user_id"],))
            reply = f"「{course['title']}」目前還沒有可提問的影片，暫時無法提問。"
        else:
            _select_course(cur, account["user_id"], course)
            reply = f"已切換到「{course['title']}」，直接輸入問題就可以了。"
    client.reply(token, line_user_id, [text(reply)])


def current_course(line_user_id: str, token: str | None, account: dict) -> None:
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        course = (accessible_course(cur, account["user_id"], account["active_course_id"])
                  if account["active_course_id"] else None)
    if course:
        reply = f"目前提問課程：{course['title']}\n要換課程請輸入「切換課程」。"
    else:
        reply = "你還沒有選擇課程，請輸入「切換課程」。"
    client.reply(token, line_user_id, [text(reply)])


# ---------------------------------------------------------------- 提問（表 6-1-14）

def ask(line_user_id: str, token: str | None, account: dict, message: str) -> None:
    if account["chat_state"] == "awaiting_course_selection":                     # E6
        return client.reply(token, line_user_id, [text("請先點選上方的課程按鈕，或重新輸入「切換課程」。")])
    if account["active_course_id"] is None:
        return client.reply(token, line_user_id, [text("請先輸入「切換課程」選擇要提問的課程。")])

    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        course = accessible_course(cur, account["user_id"], account["active_course_id"])
        if course is None:                                                       # E7
            _clear_course(cur, account["user_id"])
            conn.commit()
            return client.reply(token, line_user_id, [text(
                "你已經不在這門課的修課名單上，或課程已停止開放。請確認修課資格後輸入「切換課程」。")])

    user = {"user_id": account["user_id"], "role": account["role"]}
    try:
        created = qa.create_question(user, course["course_id"], message, None, channel="line")
    except qa.QAError as e:                                                      # E8
        return client.reply(token, line_user_id, [text(e.message)])

    client.show_loading(line_user_id)
    qa.answer_question(created["question_id"])
    with pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        q = qa.load_questions(cur, "q.question_id = %s", (created["question_id"],))[0]
    client.reply(token, line_user_id, [text(format_answer(q))])


def fmt_time(sec: float) -> str:
    s = int(sec)
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60:02d}:{s % 60:02d}"


def format_answer(q: dict) -> str:
    if q["status"] == "failed":                                                  # E9
        return "暫時無法回答，請稍後再問一次（這題不會扣次數）。"
    lines = [q["answer_text"] or qa.NO_MATCH_ANSWER]
    if q["status"] == "no_match":
        lines.append("可以換個說法，或問課程影片裡講過的內容。")
    sources, seen = [], set()
    for s in q["sources"]:
        key = (s["video_id"], int(float(s["start_sec"])))
        if s["video_id"] and key not in seen:
            seen.add(key)
            sources.append(s)
    if sources:
        lines.append("")
        lines.append("影片片段：")
        base = settings.public_base_url.rstrip("/")
        for i, s in enumerate(sources[:MAX_SOURCES], start=1):
            start = int(float(s["start_sec"]))
            kind = "（投影片）" if s.get("source") == "slide" else ""
            lines.append(f"{i}. {s['video_title']} {fmt_time(start)}{kind}")
            lines.append(f"{base}/videos/{s['video_id']}?t={start}")
    return "\n".join(lines)
