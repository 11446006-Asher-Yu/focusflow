"""SQL 練習沙盒（v0.14）：只能單一查詢、不能修改資料、逾時、結果比對、建表 SQL 的限制。在測試資料庫實際執行。"""
import pytest

from app import practice_sandbox as sb
from app.config import settings
from app.db import pool

SCHEMA = """
CREATE TABLE customer (cust_id INT PRIMARY KEY, name VARCHAR(20), city VARCHAR(10));
CREATE TABLE orders (order_id INT PRIMARY KEY, cust_id INT REFERENCES customer, amount NUMERIC(8,2));
INSERT INTO customer VALUES (1, '王小明', '台北'), (2, '李小華', '台中'), (3, '陳大文', '台北');
INSERT INTO orders VALUES (10, 1, 100.50), (11, 1, 200), (12, 2, 50);
"""


def test_select_and_types():
    r = sb.run(SCHEMA, ["SELECT name, amount FROM customer JOIN orders USING (cust_id) ORDER BY order_id;"])[0]
    assert r.ok and r.columns == ["name", "amount"]
    assert r.rows == [["王小明", 100.5], ["王小明", 200], ["李小華", 50]]


def test_only_single_select_allowed():
    attacks = [
        "SELECT 1) x; COMMIT; CREATE TABLE leaked (id int); SELECT * FROM (SELECT 1",
        "SELECT 1; DROP TABLE customer",
        "DELETE FROM customer",
        "WITH d AS (DELETE FROM customer RETURNING *) SELECT * FROM d",
        "UPDATE customer SET name = 'x'",
    ]
    results = sb.run(SCHEMA, attacks + ["SELECT count(*) FROM customer"])
    assert all(not r.ok for r in results[:-1]), [r.error for r in results]
    assert results[-1].rows == [[3]]                       # 前面的嘗試都沒有改到資料
    with pool.connection() as conn:                        # 沒有任何東西留在資料庫
        assert conn.execute("SELECT to_regclass('public.leaked'), to_regclass('public.customer')").fetchone() == (None, None)
        assert conn.execute("SELECT count(*) FROM pg_namespace WHERE nspname LIKE 'practice\\_%'").fetchone()[0] == 0


def test_timeout_and_row_limit(monkeypatch):
    monkeypatch.setattr(settings, "practice_timeout_ms", 300)
    slow, many = sb.run(SCHEMA, ["SELECT count(*) FROM generate_series(1, 100000000)",
                                 "SELECT g FROM generate_series(1, 500) g"], max_rows=200)
    assert not slow.ok and "時間" in slow.error
    assert many.ok and len(many.rows) == 200 and many.truncated


def test_error_message_is_readable():
    r = sb.run(SCHEMA, ["SELECT nope FROM customer"])[0]
    assert not r.ok and "nope" in r.error


@pytest.mark.parametrize("bad", [
    "CREATE TABLE t (id int); COMMIT;",
    "CREATE FUNCTION f() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql;",
    "SELECT pg_sleep(10);",
    "INSERT INTO t VALUES (pg_read_file('/etc/passwd'));",
    "DROP TABLE t;",
    "",
])
def test_schema_sql_restrictions(bad):
    with pytest.raises(sb.SandboxError):
        sb.check_schema_sql(bad)


def test_schema_allows_strings_with_keywords():
    sb.check_schema_sql("CREATE TABLE note (owner TEXT, body TEXT); INSERT INTO note VALUES ('a', 'commit; drop table x');")


def test_compare():
    exp = sb.Result(True, ["a", "b"], [[1, "x"], [2, "y"]])
    assert sb.compare(sb.Result(True, ["p", "q"], [[2, "y"], [1, "x"]]), exp, False).correct      # 別名、順序不同
    g = sb.compare(sb.Result(True, ["p", "q"], [[2, "y"], [1, "x"]]), exp, True)
    assert not g.correct and "順序" in g.message
    g = sb.compare(sb.Result(True, ["a", "b"], [[1, "x"], [3, "z"]]), exp, False)
    assert not g.correct and g.missing == [[2, "y"]] and g.extra == [[3, "z"]]
    assert "欄位數" in sb.compare(sb.Result(True, ["a"], [[1], [2]]), exp, False).message
    assert "錯誤" in sb.compare(sb.Result(False, error="語法錯誤"), exp, False).message


def test_grade_end_to_end():
    ans = "SELECT c.name, sum(o.amount) FROM customer c JOIN orders o USING (cust_id) GROUP BY c.name"
    assert sb.grade(SCHEMA, "select name, sum(amount) as total from customer natural join orders group by name;",
                    ans, False).correct
    g = sb.grade(SCHEMA, "SELECT name, amount FROM customer JOIN orders USING (cust_id)", ans, False)
    assert not g.correct and g.expected_rows == 2


def test_tables_preview():
    t = {x["name"]: x for x in sb.tables(SCHEMA)}
    assert set(t) == {"customer", "orders"}
    assert t["customer"]["row_count"] == 3 and t["customer"]["columns"][0] == {"name": "cust_id", "type": "integer", "pk": True}
