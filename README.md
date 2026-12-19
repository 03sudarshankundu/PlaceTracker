# PlaceTracker — Full-Stack Placement & Internship Tracker

A clean, zero-dependency full-stack web application for students to track job and internship applications on a 5-column Kanban board (**Applied → Online Test → Interview → Offer → Rejected**).

## Project Structure

```text
PlaceTracker/
├── frontend/
│   ├── index.html       # UI structure & Add/Edit application modal
│   ├── style.css        # Magenta theme, dark mode & responsive board
│   └── script.js        # Frontend logic connected to /api/* (localStorage fallback)
├── backend/
│   └── server.py        # Python REST API + static file server
├── database/
│   ├── schema.sql       # SQLite schema definition (loaded on server startup)
│   └── placetrack.db    # SQLite database (auto-created & seeded if missing)
├── .vscode/
│   ├── launch.json      # Press F5 in VS Code to run the server
│   └── tasks.json       # Press Ctrl+Shift+B in VS Code to start the server
├── render.yaml          # Render Blueprint config (one-click deployment)
├── requirements.txt     # Zero external pip dependencies (Python 3.10+)
├── start.bat            # One-click Windows launcher
├── .gitignore           # Project-specific ignore rules
└── README.md            # Setup, API, and deployment guide
```

## Features

- **5-column Kanban board** with drag-and-drop and mobile dropdown controls
- **Live stats & pipeline bar** (total applications, interviews, offers, highest LPA)
- **Search, type filter (All / Full-Time / Internship), and sorting** (newest, oldest, package, deadline, company)
- **Deadline badges** highlighting overdue and upcoming tasks
- **Light / dark mode** persisted in `localStorage`
- **Export & restore** via CSV download and JSON backup/restore
- **Offline fallback**: opening `frontend/index.html` directly switches to **Local Mode** (`localStorage`)

## How to Run in VS Code

### Requirements
- **Python 3.10+** (no `pip install` needed — uses only Python's standard library)

### Option 1 — Press `F5` (or `Ctrl+Shift+B`)
1. Open the **`PlaceTracker`** folder in VS Code (**File → Open Folder...**).
2. Press **`F5`** (uses `.vscode/launch.json`) or **`Ctrl+Shift+B`** (uses `.vscode/tasks.json`).
3. Open **http://127.0.0.1:8000** in your browser and confirm the green **`SQLite Backend`** badge appears in the top-right corner.

### Option 2 — VS Code Terminal
```bash
python backend/server.py
```
Then open **http://127.0.0.1:8000**. Press **`Ctrl + C`** to stop the server.

### Option 3 — VS Code Live Server (Optional)
If you open `frontend/index.html` with Live Server while `python backend/server.py` is running, the frontend automatically connects to `http://127.0.0.1:8000/api/applications` (or falls back to browser **Local Mode** if the backend is stopped).

### Option 4 — One-Click Windows Launcher
Double-click **`start.bat`** inside `PlaceTracker/`.

## Upload Fresh to GitHub

The old `.git` history has been removed so you can push this as a brand-new repository:

```bash
cd PlaceTracker
git init
git add .
git commit -m "Initial commit: PlaceTracker"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-new-repo>.git
git push -u origin main
```

## Deploy on Render

### Method 1 — Blueprint (Recommended)
1. Push `PlaceTracker/` to your new GitHub repository.
2. Go to [Render Dashboard](https://dashboard.render.com) → **New + → Blueprint**.
3. Connect your GitHub repository. Render reads `render.yaml` automatically.
4. Click **Apply**. Once deployed, open the generated `https://...onrender.com` URL.

### Method 2 — Manual Web Service
1. Go to **New + → Web Service** and connect your GitHub repository.
2. Use these exact settings:
   - **Runtime**: `Python`
   - **Root Directory**: *(leave empty if `PlaceTracker/` contents are at the repo root)*
   - **Build Command**: `pip install -r requirements.txt`
   - **Start Command**: `python backend/server.py`
   - **Health Check Path**: `/api/health`
3. Click **Create Web Service**.

> **Important note on Render Free Tier:** Free instances use an ephemeral filesystem, so changes written to `database/placetrack.db` reset when the service restarts or redeploys. For permanent storage across redeploys, upgrade to a **Starter** plan, add a **Persistent Disk** mounted at `/var/data`, and set the environment variable:
> ```text
> DATABASE_PATH=/var/data/placetrack.db
> ```

## Environment Variables (Optional)

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Interface to bind |
| `PORT` | `8000` | Port to listen on (automatically set by Render) |
| `DATABASE_PATH` | `database/placetrack.db` | Custom path to the SQLite database file |
| `PYTHONUNBUFFERED` | `1` (on Render) | Streams logs immediately in Render dashboard |

> **Resetting the database:** Delete `database/placetrack.db` and restart the server. It will be recreated from `database/schema.sql` with 3 starter applications.

## REST API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` / `HEAD` | `/api/health` | Check server & SQLite status |
| `GET` | `/api/stats` | Get totals, active count, highest LPA & breakdown by status/type |
| `GET` | `/api/applications` | Fetch all apps (`?search=`, `?status=`, `?type=`, `?sort=`) |
| `GET` | `/api/applications/<id>` | Fetch one application by ID |
| `POST` | `/api/applications` | Create a new application |
| `PUT` | `/api/applications/<id>` | Replace/edit a full application |
| `PATCH` | `/api/applications/<id>` | Partially update fields (e.g., `{"status": "Offer"}`) |
| `DELETE` | `/api/applications/<id>` | Delete a single application |
| `DELETE` | `/api/applications` | Clear all applications |
| `POST` | `/api/applications/replace` | Replace all data (used by JSON Restore & Load Samples) |
| `GET` | `/api/export/csv` | Download all applications as a CSV file |
