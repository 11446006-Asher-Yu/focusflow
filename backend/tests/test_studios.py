import base64

import pytest


CAMPUS = "/api/campus"
MY_ROOM = f"{CAMPUS}/studios/me"
LAYOUT = {"wall": "sage", "floor": "birch", "objects": [{"id": "one", "kind": "chair", "x": 43, "y": 65}]}
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lH0AAAAASUVORK5CYII=")


@pytest.fixture
def campus(auth, sql):
    headers = {
        "teacher": auth("studio-teacher@example.com", role="teacher", name="老師"),
        "learner": auth("studio-learner@example.com", name="同學"),
        "outsider": auth("studio-outsider@example.com", name="其他學生"),
    }
    users = dict(sql("SELECT name, user_id FROM users"))
    course = sql("INSERT INTO courses (teacher_id,title,status) VALUES (%s,'測試課','published') RETURNING course_id",
                 (users["老師"],))[0][0]
    sql("INSERT INTO enrollments (course_id,student_id) VALUES (%s,%s)", (course, users["同學"]))
    return headers, users, course


def save(client, headers, revision=0, visibility="private", layout=LAYOUT, invitees=()):
    return client.put(MY_ROOM, headers=headers, json={
        "revision": revision, "visibility": visibility, "layout": layout, "invitees": list(invitees),
    })


def test_layout_is_individual_and_stale_edits_cannot_overwrite(client, campus):
    headers, users, _ = campus
    assert client.get(MY_ROOM).status_code == 401
    assert client.get(MY_ROOM, headers=headers["teacher"]).json()["room"]["visibility"] == "private"
    layout = save(client, headers["teacher"])
    assert layout.status_code == 200, layout.text
    assert layout.json()["room"]["layout"]["objects"][0]["x"] == 43
    assert save(client, headers["teacher"]).status_code == 409
    assert client.get(MY_ROOM, headers=headers["learner"]).json()["room"]["layout"]["objects"] == []
    restricted_room = f'{CAMPUS}/studios/{users["老師"]}'
    assert client.get(restricted_room, headers=headers["learner"]).status_code == 404
    assert client.put(restricted_room, headers=headers["learner"], json={}).status_code == 405
    invalid = {"objects": [{"id": "frame", "kind": "frame", "x": 80, "y": 55}]}
    assert save(client, headers["teacher"], revision=1, layout=invalid).status_code == 422


def test_room_visitors_only_receive_published_work(client, campus, sql):
    headers, users, course = campus
    teacher = headers["teacher"]
    student = headers["learner"]
    outsider = headers["outsider"]
    save(client, teacher)
    created = client.post(f"{CAMPUS}/artwork", headers=teacher, data={"title": "校園速寫"},
                          files={"file": ("work.png", PNG, "image/png")})
    assert created.status_code == 201, created.text
    work_id = created.json()["artwork"]["artwork_id"]
    image = f"{CAMPUS}/artwork/{work_id}/image"
    room = f'{CAMPUS}/studios/{users["老師"]}'
    frame = {"objects": [{"id": "frame", "kind": "frame", "x": 42, "y": 32, "work": work_id}]}
    assert client.get(image, headers=teacher).content == PNG
    assert save(client, student, layout=frame).status_code == 422
    assert save(client, teacher, 1, "invited", frame, [users["其他學生"]]).status_code == 422
    assert save(client, teacher, 1, "invited", frame, [users["同學"]]).status_code == 200
    assert client.get(room, headers=outsider).status_code == 404
    view = client.get(room, headers=student).json()
    assert not view["editable"]
    assert "invitees" not in view["room"]
    assert view["artwork"] == [] and view["room"]["layout"]["objects"] == []
    assert client.get(image, headers=student).status_code == 404

    public_settings = {"room_public": True, "exhibit": False}
    assert client.patch(f"{CAMPUS}/artwork/{work_id}", headers=student, json=public_settings).status_code == 404
    assert client.patch(f"{CAMPUS}/artwork/{work_id}", headers=teacher, json=public_settings).status_code == 200
    view = client.get(room, headers=student).json()
    assert view["room"]["layout"]["objects"][0]["work"] == work_id
    assert view["artwork"][0]["artwork_id"] == work_id
    assert client.get(image, headers=student).status_code == 200

    assert save(client, teacher, 2, "course", frame).status_code == 200
    assert client.get(room, headers=student).status_code == 200
    sql("DELETE FROM enrollments WHERE course_id = %s AND student_id = %s", (course, users["同學"]))
    assert client.get(room, headers=student).status_code == 404
    assert client.patch(f"{CAMPUS}/artwork/{work_id}", headers=teacher,
                        json={"room_public": False, "exhibit": True}).status_code == 200
    assert client.get(f"{CAMPUS}/exhibition", headers=outsider).json()["artwork"][0]["artwork_id"] == work_id
    assert client.get(image, headers=outsider).status_code == 200


def test_campus_presence_respects_course_membership_and_expires(client, campus, sql):
    headers, users, _ = campus
    address = f"{CAMPUS}/presence"
    pose = {"x": 49, "y": 82, "facing": "right", "walking": True}
    assert client.put(address, headers=headers["teacher"], json=pose).status_code == 200
    peers = client.put(address, headers=headers["learner"], json=pose).json()["people"]
    assert [person["user_id"] for person in peers] == [users["老師"]]
    assert client.put(address, headers=headers["outsider"], json=pose).json()["people"] == []
    sql("UPDATE campus_presence SET seen_at = now() - interval '30 seconds' WHERE user_id = %s", (users["老師"],))
    assert client.put(address, headers=headers["learner"], json=pose).json()["people"] == []


def test_delete_artwork_empties_frame_and_leaves_exhibition(client, campus):
    headers, users, _ = campus
    learner, other = headers["learner"], headers["outsider"]
    work_id = client.post(f"{CAMPUS}/artwork", headers=learner, data={"title": "要刪的作品"},
                          files={"file": ("work.png", PNG, "image/png")}).json()["artwork"]["artwork_id"]
    keep_id = client.post(f"{CAMPUS}/artwork", headers=learner, data={"title": "保留的作品"}).json()["artwork"]["artwork_id"]
    client.patch(f"{CAMPUS}/artwork/{work_id}", headers=learner, json={"room_public": True, "exhibit": True})
    layout = {"objects": [{"id": "f1", "kind": "frame", "x": 42, "y": 32, "work": work_id},
                          {"id": "f2", "kind": "frame", "x": 30, "y": 30, "work": keep_id},
                          {"id": "c1", "kind": "chair", "x": 43, "y": 65}]}
    assert save(client, learner, layout=layout).status_code == 200
    # 別人不能刪
    assert client.delete(f"{CAMPUS}/artwork/{work_id}", headers=other).status_code == 404
    assert client.delete(f"{CAMPUS}/artwork/{work_id}").status_code == 401
    assert client.delete(f"{CAMPUS}/artwork/{work_id}", headers=learner).status_code == 200
    assert client.delete(f"{CAMPUS}/artwork/{work_id}", headers=learner).status_code == 404
    room = client.get(MY_ROOM, headers=learner).json()
    assert [a["artwork_id"] for a in room["artwork"]] == [keep_id]
    objects = {o["id"]: o for o in room["room"]["layout"]["objects"]}
    assert objects["f1"]["work"] is None and objects["f2"]["work"] == keep_id and "c1" in objects
    assert client.get(f"{CAMPUS}/artwork/{work_id}/image", headers=learner).status_code == 404
    assert all(a["artwork_id"] != work_id for a in client.get(f"{CAMPUS}/exhibition", headers=other).json()["artwork"])
    # 刪除後可以照常儲存（空畫框合法）
    assert save(client, learner, room["room"]["revision"], layout=room["room"]["layout"]).status_code == 200
