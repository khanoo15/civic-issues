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
