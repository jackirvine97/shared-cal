from fastapi import FastAPI
from fastapi.testclient import TestClient


def _event(client: TestClient) -> int:
    res = client.post(
        "/api/events", json={"title": "Trip", "start_date": "2027-05-01", "end_date": "2027-05-03"}
    )
    return res.json()["id"]


def test_upload_download_and_delete(jack: TestClient, liv: TestClient) -> None:
    event_id = _event(jack)
    res = jack.post(
        f"/api/events/{event_id}/attachments",
        files={"file": ("C:\\Users\\me\\boarding-pass.pdf", b"%PDF-1.4 test", "application/pdf")},
    )
    assert res.status_code == 201, res.text
    att = res.json()
    assert att["filename"] == "boarding-pass.pdf"
    assert att["size_bytes"] == 13

    # Shared: Liv sees and can download what Jack uploaded.
    event = liv.get(f"/api/events/{event_id}").json()
    assert [a["id"] for a in event["attachments"]] == [att["id"]]
    download = liv.get(f"/api/attachments/{att['id']}")
    assert download.status_code == 200
    assert download.content == b"%PDF-1.4 test"
    assert download.headers["content-disposition"].startswith("inline")

    assert jack.delete(f"/api/attachments/{att['id']}").status_code == 204
    assert jack.get(f"/api/attachments/{att['id']}").status_code == 404


def test_scriptable_types_are_forced_to_download(jack: TestClient) -> None:
    event_id = _event(jack)
    att = jack.post(
        f"/api/events/{event_id}/attachments",
        files={"file": ("x.html", b"<script>alert(1)</script>", "text/html")},
    ).json()
    res = jack.get(f"/api/attachments/{att['id']}")
    assert res.headers["content-type"] == "application/octet-stream"
    assert res.headers["content-disposition"].startswith("attachment")
    assert res.headers["x-content-type-options"] == "nosniff"


def test_upload_size_limit(jack: TestClient, app: FastAPI) -> None:
    event_id = _event(jack)
    too_big = b"0" * (1024 * 1024 + 1)
    res = jack.post(f"/api/events/{event_id}/attachments", files={"file": ("big.bin", too_big)})
    assert res.status_code == 413
    assert list(app.state.storage.root.iterdir()) == []


def test_deleting_event_removes_files(jack: TestClient, app: FastAPI) -> None:
    event_id = _event(jack)
    jack.post(f"/api/events/{event_id}/attachments", files={"file": ("a.txt", b"hello")})
    assert len(list(app.state.storage.root.iterdir())) == 1
    jack.delete(f"/api/events/{event_id}")
    assert list(app.state.storage.root.iterdir()) == []


def test_attachments_require_login(anon: TestClient) -> None:
    assert anon.get("/api/attachments/1").status_code == 401
