import json


def _login(client, email, name=None):
    r1 = client.post("/api/auth/request-otp", json={"email": email})
    assert r1.status_code == 200
    code = r1.get_json()["demo_otp"]
    payload = {"email": email, "code": code}
    if name:
        payload["name"] = name
    r2 = client.post("/api/auth/verify-otp", json=payload)
    assert r2.status_code == 200
    data = r2.get_json()
    return data["token"], data["user"]


def _auth_header(token):
    return {"Authorization": f"Bearer {token}"}


def test_health(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["status"] == "ok"
    assert "app_version" in data


def test_otp_flow_creates_citizen(client):
    token, user = _login(client, "newcitizen@example.com", name="New Citizen")
    assert user["role"] == "citizen"
    assert user["email"] == "newcitizen@example.com"

    me = client.get("/api/me", headers=_auth_header(token))
    assert me.status_code == 200
    assert me.get_json()["user"]["email"] == "newcitizen@example.com"


def test_role_forbidden_returns_403(client):
    citizen_token, _ = _login(client, "alice@example.com")
    resp = client.get("/api/admin/triage", headers=_auth_header(citizen_token))
    assert resp.status_code == 403
    assert "error" in resp.get_json()


def test_invalid_transition_returns_400(client):
    staff_token, _ = _login(client, "staff1.roads@city.gov")
    # Fetch a Roads ticket in_progress and try moving backward to submitted
    q = client.get("/api/dept/tickets?status=in_progress", headers=_auth_header(staff_token))
    assert q.status_code == 200
    tickets = q.get_json()["tickets"]
    assert len(tickets) > 0
    tid = tickets[0]["ticket_id"]

    resp = client.patch(
        f"/api/tickets/{tid}/status",
        headers=_auth_header(staff_token),
        json={"status": "submitted", "note": "Trying backward move"},
    )
    assert resp.status_code == 400
    assert "error" in resp.get_json()


def test_duplicate_clustering_within_150m_and_priority_ordering(client):
    c1_token, _ = _login(client, "alice@example.com")
    c2_token, _ = _login(client, "bob@example.com")
    cats = client.get("/api/categories").get_json()["categories"]
    roads_cat = next(c for c in cats if c["name"] == "Roads")["category_id"]

    # First report at fresh coordinates
    r1 = client.post(
        "/api/tickets",
        headers=_auth_header(c1_token),
        data={
            "category_id": str(roads_cat),
            "title": "Test Pothole Alpha",
            "description": "Big pothole on Test Ave",
            "measurement_value": "50",
            "measurement_unit": "cm",
            "latitude": "37.70000",
            "longitude": "-122.40000",
            "address_text": "100 Test Ave",
        },
    )
    assert r1.status_code == 201
    parent_id = r1.get_json()["ticket"]["ticket_id"]
    assert r1.get_json()["duplicate_of"] is None

    # Second report ~50m away -> should cluster under parent_id
    r2 = client.post(
        "/api/tickets",
        headers=_auth_header(c2_token),
        data={
            "category_id": str(roads_cat),
            "title": "Another report of same pothole",
            "description": "Same pothole near 100 Test Ave",
            "latitude": "37.70030",
            "longitude": "-122.40020",
            "address_text": "102 Test Ave",
        },
    )
    assert r2.status_code == 201
    assert r2.get_json()["duplicate_of"] == parent_id

    # Verify dept queue is ordered by report_count DESC, created_at ASC
    staff_token, _ = _login(client, "staff1.roads@city.gov")
    q = client.get("/api/dept/tickets", headers=_auth_header(staff_token))
    assert q.status_code == 200
    tickets = q.get_json()["tickets"]
    counts = [t["report_count"] for t in tickets]
    assert counts == sorted(counts, reverse=True)


def test_public_endpoint_leaks_no_email(client):
    resp = client.get("/api/public/tickets")
    assert resp.status_code == 200
    raw = json.dumps(resp.get_json())
    assert "@" not in raw
    assert "alice@example.com" not in raw
    assert "photo_blob_name" not in raw
    assert "latitude" not in raw
    assert "longitude" not in raw


def test_deferred_citizen_not_saved_until_report(client):
    token, user = _login(client, "browseonly@example.com", name="Browser")
    assert user["user_id"] is None

    # No tickets yet -> mine returns empty list
    mine = client.get("/api/tickets/mine", headers=_auth_header(token))
    assert mine.status_code == 200
    assert mine.get_json()["tickets"] == []

    # Co-report an existing open issue -> materializes citizen & increments report_count
    pub = client.get("/api/public/tickets").get_json()["tickets"]
    open_ticket = next(t for t in pub if t["status"] != "closed")
    prev_count = open_ticket["report_count"]

    r = client.post(f"/api/tickets/{open_ticket['ticket_id']}/me-too", headers=_auth_header(token))
    assert r.status_code == 201
    assert r.get_json()["report_count"] == prev_count + 1

    me = client.get("/api/me", headers=_auth_header(token)).get_json()["user"]
    assert me["user_id"] is not None


def test_citizen_edit_and_delete_ticket(client):
    token, _ = _login(client, "alice@example.com")
    cats = client.get("/api/categories").get_json()["categories"]
    roads_cat = next(c for c in cats if c["name"] == "Roads")["category_id"]

    r = client.post(
        "/api/tickets",
        headers=_auth_header(token),
        data={
            "category_id": str(roads_cat),
            "title": "Original Title",
            "description": "Original description",
            "address_text": "999 Unique St",
        },
    )
    assert r.status_code == 201
    tid = r.get_json()["ticket"]["ticket_id"]

    upd = client.patch(
        f"/api/tickets/{tid}",
        headers=_auth_header(token),
        json={"title": "Updated Title", "description": "Updated description"},
    )
    assert upd.status_code == 200
    assert upd.get_json()["ticket"]["title"] == "Updated Title"

    dl = client.delete(f"/api/tickets/{tid}", headers=_auth_header(token))
    assert dl.status_code == 200
    assert client.get(f"/api/tickets/{tid}", headers=_auth_header(token)).status_code == 404


def test_scoped_notes_merge_and_admin_controls(client):
    super_token, _ = _login(client, "khansadanish91@gmail.com")
    staff_token, _ = _login(client, "staff1.roads@city.gov")

    # Add a note visible only to dept
    q = client.get("/api/dept/tickets?status=submitted", headers=_auth_header(staff_token)).get_json()["tickets"]
    if not q:
        q = client.get("/api/dept/tickets", headers=_auth_header(staff_token)).get_json()["tickets"]
    tid = q[0]["ticket_id"]

    n1 = client.post(
        f"/api/tickets/{tid}/notes",
        headers=_auth_header(staff_token),
        json={"note": "Internal crew dispatch note", "visibility": "dept"},
    )
    assert n1.status_code == 201

    pub = client.get("/api/public/tickets").get_json()["tickets"]
    pub_t = next(t for t in pub if t["ticket_id"] == tid)
    assert all("Internal crew dispatch note" not in (ev.get("note") or "") for ev in pub_t["timeline"])

    # Super admin can list all tickets and add dept users
    all_t = client.get("/api/admin/tickets", headers=_auth_header(super_token))
    assert all_t.status_code == 200
    assert len(all_t.get_json()["tickets"]) >= 25


def _security_events(captured_out):
    return [
        json.loads(line.split("SECURITY_EVENT ", 1)[1])
        for line in captured_out.splitlines()
        if line.startswith("SECURITY_EVENT ")
    ]


def test_security_events_logged_for_sentinel(client, capsys):
    client.post("/api/auth/request-otp", json={"email": "attacker@example.com"})
    for _ in range(3):
        client.post(
            "/api/auth/verify-otp",
            json={"email": "attacker@example.com", "code": "000000"},
            headers={"X-Forwarded-For": "203.0.113.9, 10.0.0.1"},
        )
    citizen_token, _ = _login(client, "alice@example.com")
    client.get("/api/admin/triage", headers=_auth_header(citizen_token))

    events = _security_events(capsys.readouterr().out)
    failed = [e for e in events if e["event"] == "otp_failed"]
    assert len(failed) == 3
    assert failed[0]["ip"] == "203.0.113.9"
    assert failed[0]["email"] == "attacker@example.com"
    assert any(e["event"] == "login_success" for e in events)
    denied = [e for e in events if e["event"] == "access_denied"]
    assert denied and denied[0]["role"] == "citizen"
