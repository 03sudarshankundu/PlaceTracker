"""
PlaceTracker Backend Server (Zero external dependencies!)
Uses Python's built-in http.server and sqlite3 database.

Serves:
  - Frontend static files from ../frontend/
  - REST API endpoints under /api/*
  - SQLite database from ../database/placetrack.db (override with DATABASE_PATH)

How to run (from PlaceTracker root):
    python backend/server.py
Then open:
    http://127.0.0.1:8000
"""

from contextlib import closing
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse
import csv
import io
import json
import math
import mimetypes
import os
import re
import signal
import sqlite3
import threading
import time
import uuid

# Project directories (works regardless of current working directory)
BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_DIR = BACKEND_DIR.parent
FRONTEND_DIR = PROJECT_DIR / "frontend"
DATABASE_DIR = PROJECT_DIR / "database"
SCHEMA_PATH = DATABASE_DIR / "schema.sql"
DB_PATH = Path(os.environ.get("DATABASE_PATH", str(DATABASE_DIR / "placetrack.db")))

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8000"))

STATUS_ORDER = ("Applied", "Online Test", "Interview", "Offer", "Rejected")
VALID_STATUSES = set(STATUS_ORDER)
VALID_TYPES = {"Full-Time", "Internship"}
STATIC_FILES = {"index.html", "style.css", "script.js"}
LOCAL_ORIGIN_RE = re.compile(r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$")
MAX_BODY_BYTES = 2 * 1024 * 1024  # 2 MB safety limit


def get_offset_iso(days: int = 0) -> str:
    """Return today's date shifted by `days` in YYYY-MM-DD format."""
    return (date.today() + timedelta(days=days)).isoformat()


def get_sample_applications() -> list[dict]:
    """Return the 3 starter applications seeded on first database creation."""
    return [
        {
            "id": "sample-1",
            "company": "Razorpay",
            "role": "SDE Intern",
            "type": "Internship",
            "packageLpa": "18",
            "date": get_offset_iso(-7),
            "deadline": get_offset_iso(2),
            "status": "Online Test",
            "notes": "HackerRank link expires soon. Revise arrays, strings & DP.",
        },
        {
            "id": "sample-2",
            "company": "TCS Digital",
            "role": "Software Engineer",
            "type": "Full-Time",
            "packageLpa": "7.5",
            "date": get_offset_iso(-11),
            "deadline": "",
            "status": "Applied",
            "notes": "Applied through campus placement portal.",
        },
        {
            "id": "sample-3",
            "company": "Atlassian",
            "role": "Frontend Engineer Intern",
            "type": "Internship",
            "packageLpa": "24",
            "date": get_offset_iso(-16),
            "deadline": get_offset_iso(0),
            "status": "Interview",
            "notes": "Technical round 1: JavaScript, DOM & React fundamentals.",
        },
    ]


def get_connection() -> sqlite3.Connection:
    """Open a connection to the SQLite database file."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    """Create tables from database/schema.sql and seed 3 sample apps once."""
    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    with closing(get_connection()) as conn:
        with conn:
            conn.executescript(schema_sql)

            # Seed sample data only once (so Clear All stays empty after restart)
            already_seeded = conn.execute(
                "SELECT value FROM meta WHERE key = 'seeded'"
            ).fetchone()
            if already_seeded is None:
                now = time.time()
                for idx, app in enumerate(get_sample_applications()):
                    conn.execute(
                        """
                        INSERT INTO applications
                        (id, company, role, type, package_lpa, applied_date, deadline, status, notes, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            app["id"],
                            app["company"],
                            app["role"],
                            app["type"],
                            app["packageLpa"],
                            app["date"],
                            app["deadline"],
                            app["status"],
                            app["notes"],
                            now - idx,
                        ),
                    )
                conn.execute("INSERT INTO meta (key, value) VALUES ('seeded', '1')")


def row_to_dict(row: sqlite3.Row) -> dict:
    """Convert a SQLite row into the JSON format expected by the frontend."""
    return {
        "id": row["id"],
        "company": row["company"],
        "role": row["role"],
        "type": row["type"],
        "packageLpa": row["package_lpa"],
        "date": row["applied_date"],
        "deadline": row["deadline"],
        "status": row["status"],
        "notes": row["notes"],
    }


def clean_application(data: object, forced_id: str | None = None) -> dict:
    """Validate and clean incoming application JSON from the frontend."""
    if not isinstance(data, dict):
        raise ValueError("Invalid application payload.")

    company = str(data.get("company", "")).strip()[:80]
    role = str(data.get("role", "")).strip()[:80]
    if not company or not role:
        raise ValueError("Company name and role are required.")

    app_type = str(data.get("type", "Full-Time")).strip()
    if app_type not in VALID_TYPES:
        app_type = "Full-Time"

    status = str(data.get("status", "Applied")).strip()
    if status not in VALID_STATUSES:
        status = "Applied"

    package_raw = "" if data.get("packageLpa") is None else str(data.get("packageLpa")).strip()
    if package_raw:
        try:
            package_val = float(package_raw)
        except ValueError as exc:
            raise ValueError("Package (LPA) must be a valid non-negative number.") from exc
        if not math.isfinite(package_val) or package_val < 0:
            raise ValueError("Package (LPA) must be a valid non-negative number.")

    applied_date = str(data.get("date") or get_offset_iso(0)).strip()[:10]
    deadline = str(data.get("deadline") or "").strip()[:10]
    notes = str(data.get("notes") or "").strip()[:400]

    raw_id = forced_id or str(data.get("id") or "").strip()
    if not raw_id:
        raw_id = f"app-{int(time.time() * 1000)}-{uuid.uuid4().hex[:6]}"

    return {
        "id": raw_id[:80],
        "company": company,
        "role": role,
        "type": app_type,
        "packageLpa": package_raw,
        "date": applied_date,
        "deadline": deadline,
        "status": status,
        "notes": notes,
    }


def display_db_path() -> str:
    """Return DB path relative to PROJECT_DIR when inside the project."""
    try:
        return str(DB_PATH.resolve().relative_to(PROJECT_DIR.resolve()))
    except ValueError:
        return str(DB_PATH)


class PlaceTrackerHandler(BaseHTTPRequestHandler):
    """Handles REST API requests (/api/...) and serves frontend static files."""

    def send_common_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        origin = self.headers.get("Origin", "")
        if origin and LOCAL_ORIGIN_RE.fullmatch(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header(
                "Access-Control-Allow-Methods",
                "GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD",
            )
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_common_headers()
        self.end_headers()

    def send_json(self, status_code: int, payload: object, head_only: bool = False) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_common_headers()
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    def send_csv(self, filename: str, content: str) -> None:
        body = content.encode("utf-8-sig")  # UTF-8 BOM opens cleanly in Excel
        self.send_response(200)
        self.send_header("Content-Type", "text/csv; charset=utf-8")
        self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_common_headers()
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self) -> object:
        raw_length = self.headers.get("Content-Length", "0")
        try:
            length = int(raw_length)
        except ValueError as exc:
            raise ValueError("Invalid Content-Length header.") from exc
        if length <= 0:
            return {}
        if length > MAX_BODY_BYTES:
            raise ValueError("Request body is too large.")
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw)

    def serve_static(self, path: str, head_only: bool = False) -> None:
        filename = "index.html" if path in ("/", "") else path.lstrip("/")
        if filename not in STATIC_FILES:
            self.send_json(404, {"error": "File not found"}, head_only=head_only)
            return

        file_path = FRONTEND_DIR / filename
        if not file_path.is_file():
            self.send_json(404, {"error": "File missing on disk"}, head_only=head_only)
            return

        data = file_path.read_bytes()
        mime_type, _ = mimetypes.guess_type(str(file_path))
        if not mime_type:
            mime_type = "application/octet-stream"
        if mime_type.startswith("text/") or mime_type in (
            "application/javascript",
            "text/javascript",
        ):
            mime_type += "; charset=utf-8"

        self.send_response(200)
        self.send_header("Content-Type", mime_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_common_headers()
        self.end_headers()
        if not head_only:
            self.wfile.write(data)

    # ---------- HEAD (used by hosting health checks) ----------
    def do_HEAD(self) -> None:
        path = unquote(urlparse(self.path).path)
        if path == "/api/health":
            self.send_json(200, {"status": "ok", "storage": "sqlite"}, head_only=True)
            return
        self.serve_static(path, head_only=True)

    # ---------- GET ----------
    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        params = parse_qs(parsed.query)

        if path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return

        if path == "/api/health":
            self.send_json(200, {"status": "ok", "storage": "sqlite"})
            return

        if path == "/api/stats":
            with closing(get_connection()) as conn:
                rows = conn.execute(
                    "SELECT status, type, package_lpa FROM applications"
                ).fetchall()
            by_status = {s: 0 for s in STATUS_ORDER}
            by_type = {"Full-Time": 0, "Internship": 0}
            highest = 0.0
            for row in rows:
                by_status[row["status"]] = by_status.get(row["status"], 0) + 1
                by_type[row["type"]] = by_type.get(row["type"], 0) + 1
                try:
                    pkg = float(row["package_lpa"])
                    if math.isfinite(pkg) and pkg > highest:
                        highest = pkg
                except (TypeError, ValueError):
                    pass
            total = len(rows)
            active = total - by_status.get("Offer", 0) - by_status.get("Rejected", 0)
            self.send_json(
                200,
                {
                    "total": total,
                    "active": active,
                    "interviews": by_status.get("Interview", 0),
                    "offers": by_status.get("Offer", 0),
                    "highestPackageLpa": highest,
                    "byStatus": by_status,
                    "byType": by_type,
                },
            )
            return

        if path == "/api/export/csv":
            with closing(get_connection()) as conn:
                rows = conn.execute(
                    "SELECT * FROM applications ORDER BY created_at DESC"
                ).fetchall()
            output = io.StringIO()
            writer = csv.writer(output)
            writer.writerow(
                [
                    "ID",
                    "Company",
                    "Role",
                    "Type",
                    "Package (LPA)",
                    "Stage",
                    "Applied Date",
                    "Deadline",
                    "Notes",
                ]
            )
            for row in rows:
                writer.writerow(
                    [
                        row["id"],
                        row["company"],
                        row["role"],
                        row["type"],
                        row["package_lpa"],
                        row["status"],
                        row["applied_date"],
                        row["deadline"],
                        row["notes"],
                    ]
                )
            self.send_csv("placetracker-applications.csv", output.getvalue())
            return

        if path == "/api/applications":
            clauses = []
            values = []

            status_filter = params.get("status", [""])[0].strip()
            if status_filter in VALID_STATUSES:
                clauses.append("status = ?")
                values.append(status_filter)

            type_filter = params.get("type", [""])[0].strip()
            if type_filter in VALID_TYPES:
                clauses.append("type = ?")
                values.append(type_filter)

            search = params.get("search", [""])[0].strip().lower()
            if search:
                clauses.append("(LOWER(company) LIKE ? OR LOWER(role) LIKE ?)")
                pattern = f"%{search}%"
                values.extend([pattern, pattern])

            sql = "SELECT * FROM applications"
            if clauses:
                sql += " WHERE " + " AND ".join(clauses)
            sql += " ORDER BY created_at DESC"

            with closing(get_connection()) as conn:
                rows = conn.execute(sql, values).fetchall()
            items = [row_to_dict(row) for row in rows]

            sort_by = params.get("sort", [""])[0].strip().lower()
            if sort_by == "oldest":
                items.sort(key=lambda x: x["date"] or "")
            elif sort_by == "newest":
                items.sort(key=lambda x: x["date"] or "", reverse=True)
            elif sort_by == "package":
                items.sort(
                    key=lambda x: float(x["packageLpa"]) if x["packageLpa"] else 0.0,
                    reverse=True,
                )
            elif sort_by == "deadline":
                items.sort(key=lambda x: x["deadline"] or "9999-12-31")
            elif sort_by == "company":
                items.sort(key=lambda x: x["company"].lower())

            self.send_json(200, items)
            return

        match = re.fullmatch(r"/api/applications/([^/]+)", path)
        if match:
            app_id = match.group(1)
            with closing(get_connection()) as conn:
                row = conn.execute(
                    "SELECT * FROM applications WHERE id = ?", (app_id,)
                ).fetchone()
            if row is None:
                self.send_json(404, {"error": "Application not found"})
                return
            self.send_json(200, row_to_dict(row))
            return

        self.serve_static(path)

    # ---------- POST ----------
    def do_POST(self) -> None:
        path = unquote(urlparse(self.path).path)

        try:
            body = self.read_json_body()
        except (ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            self.send_json(400, {"error": str(exc)})
            return

        if path == "/api/applications":
            try:
                app = clean_application(body)
            except ValueError as exc:
                self.send_json(400, {"error": str(exc)})
                return

            try:
                with closing(get_connection()) as conn:
                    with conn:
                        conn.execute(
                            """
                            INSERT INTO applications
                            (id, company, role, type, package_lpa, applied_date, deadline, status, notes, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                app["id"],
                                app["company"],
                                app["role"],
                                app["type"],
                                app["packageLpa"],
                                app["date"],
                                app["deadline"],
                                app["status"],
                                app["notes"],
                                time.time(),
                            ),
                        )
            except sqlite3.IntegrityError:
                self.send_json(
                    409, {"error": "An application with this ID already exists."}
                )
                return
            self.send_json(201, app)
            return

        if path == "/api/applications/replace":
            if not isinstance(body, list):
                self.send_json(400, {"error": "Expected a list of applications."})
                return

            cleaned_items = []
            seen_ids = set()
            try:
                for item in body:
                    cleaned = clean_application(item)
                    if cleaned["id"] in seen_ids:
                        raise ValueError(
                            f"Duplicate application ID in payload: {cleaned['id']}"
                        )
                    seen_ids.add(cleaned["id"])
                    cleaned_items.append(cleaned)
            except ValueError as exc:
                self.send_json(400, {"error": str(exc)})
                return

            now = time.time()
            try:
                with closing(get_connection()) as conn:
                    with conn:
                        conn.execute("DELETE FROM applications")
                        for idx, app in enumerate(cleaned_items):
                            conn.execute(
                                """
                                INSERT INTO applications
                                (id, company, role, type, package_lpa, applied_date, deadline, status, notes, created_at)
                                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                                """,
                                (
                                    app["id"],
                                    app["company"],
                                    app["role"],
                                    app["type"],
                                    app["packageLpa"],
                                    app["date"],
                                    app["deadline"],
                                    app["status"],
                                    app["notes"],
                                    now - idx,
                                ),
                            )
            except sqlite3.IntegrityError:
                self.send_json(
                    409, {"error": "Duplicate application ID encountered while saving."}
                )
                return

            self.send_json(200, cleaned_items)
            return

        self.send_json(404, {"error": "API endpoint not found"})

    # ---------- PUT ----------
    def do_PUT(self) -> None:
        path = unquote(urlparse(self.path).path)
        match = re.fullmatch(r"/api/applications/([^/]+)", path)
        if not match:
            self.send_json(404, {"error": "API endpoint not found"})
            return

        app_id = match.group(1)

        try:
            body = self.read_json_body()
            app = clean_application(body, forced_id=app_id)
        except (ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            self.send_json(400, {"error": str(exc)})
            return

        with closing(get_connection()) as conn:
            with conn:
                cursor = conn.execute(
                    """
                    UPDATE applications
                    SET company = ?, role = ?, type = ?, package_lpa = ?,
                        applied_date = ?, deadline = ?, status = ?, notes = ?
                    WHERE id = ?
                    """,
                    (
                        app["company"],
                        app["role"],
                        app["type"],
                        app["packageLpa"],
                        app["date"],
                        app["deadline"],
                        app["status"],
                        app["notes"],
                        app_id,
                    ),
                )

        if cursor.rowcount == 0:
            self.send_json(404, {"error": "Application not found"})
            return

        self.send_json(200, app)

    # ---------- PATCH ----------
    def do_PATCH(self) -> None:
        path = unquote(urlparse(self.path).path)
        match = re.fullmatch(r"/api/applications/([^/]+)", path)
        if not match:
            self.send_json(404, {"error": "API endpoint not found"})
            return

        app_id = match.group(1)
        try:
            updates = self.read_json_body()
            if not isinstance(updates, dict):
                raise ValueError("Invalid JSON object.")
        except (ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            self.send_json(400, {"error": str(exc)})
            return

        with closing(get_connection()) as conn:
            with conn:
                row = conn.execute(
                    "SELECT * FROM applications WHERE id = ?", (app_id,)
                ).fetchone()
                if row is None:
                    self.send_json(404, {"error": "Application not found"})
                    return

                merged = row_to_dict(row)
                merged.update(updates)

                try:
                    app = clean_application(merged, forced_id=app_id)
                except ValueError as exc:
                    self.send_json(400, {"error": str(exc)})
                    return

                conn.execute(
                    """
                    UPDATE applications
                    SET company = ?, role = ?, type = ?, package_lpa = ?,
                        applied_date = ?, deadline = ?, status = ?, notes = ?
                    WHERE id = ?
                    """,
                    (
                        app["company"],
                        app["role"],
                        app["type"],
                        app["packageLpa"],
                        app["date"],
                        app["deadline"],
                        app["status"],
                        app["notes"],
                        app_id,
                    ),
                )

        self.send_json(200, app)

    # ---------- DELETE ----------
    def do_DELETE(self) -> None:
        path = unquote(urlparse(self.path).path)

        if path == "/api/applications":
            with closing(get_connection()) as conn:
                with conn:
                    conn.execute("DELETE FROM applications")
            self.send_json(200, {"cleared": True})
            return

        match = re.fullmatch(r"/api/applications/([^/]+)", path)
        if match:
            app_id = match.group(1)
            with closing(get_connection()) as conn:
                with conn:
                    cursor = conn.execute(
                        "DELETE FROM applications WHERE id = ?", (app_id,)
                    )

            if cursor.rowcount == 0:
                self.send_json(404, {"error": "Application not found"})
                return

            self.send_json(200, {"deleted": app_id})
            return

        self.send_json(404, {"error": "API endpoint not found"})

    def log_message(self, format: str, *args) -> None:
        """Keep terminal and Render logs short and unbuffered."""
        print(f"[PlaceTracker] {self.address_string()} - {format % args}", flush=True)


if __name__ == "__main__":
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), PlaceTrackerHandler)

    def handle_shutdown(signum, _frame) -> None:
        print(f"\n[PlaceTracker] Received signal {signum}, shutting down...", flush=True)
        threading.Thread(target=server.shutdown, daemon=True).start()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, handle_shutdown)
        except (OSError, ValueError):
            pass

    display_host = "127.0.0.1" if HOST == "0.0.0.0" else HOST
    print("=" * 54, flush=True)
    print("  PlaceTracker is running!", flush=True)
    print(f"  Open in browser : http://{display_host}:{PORT}", flush=True)
    print(f"  Listening on    : {HOST}:{PORT}", flush=True)
    print(f"  Database file   : {display_db_path()}", flush=True)
    print("  Press Ctrl + C to stop the server.", flush=True)
    print("=" * 54, flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()
        print("[PlaceTracker] Server stopped.", flush=True)
