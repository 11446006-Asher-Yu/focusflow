"""問題回報（手冊 FR-23、UC-06 步驟 6 與 E6、UC-09 步驟 5）。"""
import pytest

from app.config import settings

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
WEBP = b"RIFF\x00\x00\x00\x00WEBPVP8 " + b"\x00" * 64

FORM = {"category": "ai_qa", "severity": "partial", "description": "  回答沒有附上影片時間點  ",
        "page_context": "/courses/1/ask"}


def submit(client, headers, files=(), **kw):
    return client.post("/api/feedback", data=FORM | kw, files=[("files", f) for f in files], headers=headers)


@pytest.fixture
def people(auth):
    return {"student": auth("s@example.com"), "teacher": auth("t@example.com", "teacher"),
            "admin": auth("a@example.com", "admin"), "other": auth("o@example.com")}


def test_student_submits_with_screenshots(client, sql, people):
    r = submit(client, people["student"], [("a.png", PNG, "image/png"), ("b.jpg", JPEG, "image/jpeg"),
                                           ("c.webp", WEBP, "image/webp")])
    assert r.status_code == 201, r.text
    f = r.json()["feedback"]
    assert f["status"] == "open" and f["reporter_role"] == "student"
    assert f["description"] == "回答沒有附上影片時間點"
    assert [a["mime_type"] for a in f["attachments"]] == ["image/png", "image/jpeg", "image/webp"]
    assert "data" not in f["attachments"][0]                     # 列表不帶影像本體
    assert sql("SELECT count(*) FROM feedback_attachments") == [(3,)]


def test_teacher_can_submit_admin_cannot(client, people):
    assert submit(client, people["teacher"]).status_code == 201
    assert submit(client, people["admin"]).status_code == 403


def test_rejects_fake_image_and_writes_nothing(client, sql, people):
    # 副檔名與 Content-Type 都說是 PNG，但內容不是：整筆拒絕（E6），回報也不留
    r = submit(client, people["student"], [("ok.png", PNG, "image/png"), ("evil.png", b"<svg>", "image/png")])
    assert r.status_code == 400 and r.json()["detail"]["code"] == "not_image"
    assert sql("SELECT count(*) FROM feedbacks") == [(0,)]


def test_limits(client, people, monkeypatch):
    h = people["student"]
    four = [(f"{i}.png", PNG, "image/png") for i in range(4)]
    assert submit(client, h, four).json()["detail"]["code"] == "too_many_files"
    big = PNG + b"\x00" * (10 * 1024 * 1024)
    r = submit(client, h, [("big.png", big, "image/png")])
    assert r.status_code == 413
    assert submit(client, h, description="   ").json()["detail"]["code"] == "description_required"
    assert submit(client, h, description="字" * 2001).json()["detail"]["code"] == "description_too_long"
    assert submit(client, h, category="bad").status_code == 422
    assert submit(client, h, severity="bad").status_code == 422
    r = submit(client, h, page_context="/x" * 300)
    assert r.status_code == 201 and len(r.json()["feedback"]["page_context"]) == 200   # 自動帶入的欄位截斷

    monkeypatch.setattr(settings, "feedback_daily_limit", 2)   # 前面成功 1 筆
    assert submit(client, h).status_code == 201
    r = submit(client, h)
    assert r.status_code == 429 and r.json()["detail"]["code"] == "feedback_limit"


def test_attachment_access(client, people):
    f = submit(client, people["student"], [("a.png", PNG, "image/png")]).json()["feedback"]
    url = f"/api/feedback/attachments/{f['attachments'][0]['attachment_id']}"
    r = client.get(url, headers=people["student"])
    assert r.status_code == 200 and r.content == PNG
    assert r.headers["content-type"] == "image/png" and r.headers["x-content-type-options"] == "nosniff"
    assert client.get(url, headers=people["admin"]).status_code == 200
    assert client.get(url, headers=people["other"]).status_code == 404     # 別人看不到
    assert client.get(url).status_code == 401


def test_my_feedback_lists_only_own(client, people):
    submit(client, people["student"])
    submit(client, people["other"], description="別人的")
    mine = client.get("/api/feedback", headers=people["student"]).json()["feedback"]
    assert len(mine) == 1 and mine[0]["description"] == "回答沒有附上影片時間點"


def test_admin_lists_filters_and_updates(client, people):
    s = submit(client, people["student"], [("a.png", PNG, "image/png")]).json()["feedback"]
    submit(client, people["teacher"], category="course_video", severity="blocking")
    a = people["admin"]

    r = client.get("/api/admin/feedback", headers=a).json()
    assert len(r["feedback"]) == 2 and r["counts"] == {"open": 2}
    assert r["feedback"][1]["reporter_email"] == "s@example.com" and r["feedback"][1]["attachment_count"] == 1
    assert len(client.get("/api/admin/feedback?category=course_video", headers=a).json()["feedback"]) == 1
    assert client.get("/api/feedback", headers=a).json()["feedback"] == []
    assert client.get("/api/admin/feedback", headers=people["teacher"]).status_code == 403

    url = f"/api/admin/feedback/{s['feedback_id']}"
    r = client.patch(url, json={"status": "in_progress", "admin_note": " 已確認，修正中 "}, headers=a)
    assert r.status_code == 200
    d = r.json()["feedback"]
    assert d["status"] == "in_progress" and d["admin_note"] == "已確認，修正中" and d["handled_by_name"] == "測試者"
    # 只改狀態時備註保留；備註給空字串則清除
    d = client.patch(url, json={"status": "resolved"}, headers=a).json()["feedback"]
    assert d["status"] == "resolved" and d["admin_note"] == "已確認，修正中"
    assert client.patch(url, json={"admin_note": ""}, headers=a).json()["feedback"]["admin_note"] is None
    assert client.patch(url, json={}, headers=a).json()["detail"]["code"] == "nothing_to_update"
    assert client.patch(url, json={"status": "done"}, headers=a).status_code == 422
    assert client.patch("/api/admin/feedback/999999", json={"status": "closed"}, headers=a).status_code == 404

    # 回報者看得到處理結果
    mine = client.get("/api/feedback", headers=people["student"]).json()["feedback"]
    assert mine[0]["status"] == "resolved"
    assert client.get("/api/admin/stats", headers=a).json()["totals"]["feedback_pending"] == 1
