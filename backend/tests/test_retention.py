"""保存期限（1 年）到期的提問與使用紀錄清除指令：先列筆數、確認後才刪，只刪過期的。"""
import argparse

from app import cli


def _seed(sql, make_user):
    uid = make_user("s@example.com")
    cid = sql("INSERT INTO courses (title, teacher_id) SELECT '課', %s RETURNING course_id", (uid,))[0][0]
    conv_old = sql("""INSERT INTO conversations (user_id, course_id, updated_at)
                      VALUES (%s, %s, now() - interval '400 days') RETURNING conversation_id""", (uid, cid))[0][0]
    conv_new = sql("INSERT INTO conversations (user_id, course_id) VALUES (%s, %s) RETURNING conversation_id",
                   (uid, cid))[0][0]
    for days, conv in ((400, conv_old), (10, conv_new)):
        sql("""INSERT INTO questions (user_id, course_id, conversation_id, channel, question_text, status, asked_at)
               VALUES (%s, %s, %s, 'web', '問題', 'answered', now() - make_interval(days => %s))""",
            (uid, cid, conv, days))
        sql("INSERT INTO usage_logs (user_id, event, created_at) VALUES (%s, 'login', now() - make_interval(days => %s))",
            (uid, days))
    return conv_old, conv_new


def test_purge_cancel_keeps_everything(sql, make_user, monkeypatch, capsys):
    _seed(sql, make_user)
    monkeypatch.setattr("builtins.input", lambda _: "no")
    assert cli.purge_old_records(argparse.Namespace(days=365, yes=False)) == 1
    out = capsys.readouterr().out
    assert "提問紀錄（questions）：1 筆" in out and "使用紀錄（usage_logs）：1 筆" in out and "已取消" in out
    assert sql("SELECT count(*) FROM questions")[0][0] == 2
    assert sql("SELECT count(*) FROM usage_logs")[0][0] == 2


def test_purge_deletes_only_expired(sql, make_user, monkeypatch):
    conv_old, conv_new = _seed(sql, make_user)
    monkeypatch.setattr("builtins.input", lambda _: "yes")
    assert cli.purge_old_records(argparse.Namespace(days=365, yes=False)) == 0
    assert sql("SELECT count(*) FROM questions WHERE asked_at > now() - interval '30 days'")[0][0] == 1
    assert sql("SELECT count(*) FROM questions")[0][0] == 1
    assert sql("SELECT count(*) FROM usage_logs")[0][0] == 1
    assert [r[0] for r in sql("SELECT conversation_id FROM conversations")] == [conv_new]
    # 再跑一次沒有東西可刪
    assert cli.purge_old_records(argparse.Namespace(days=365, yes=True)) == 0
