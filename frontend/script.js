/* ============================================================
   PlaceTracker — Frontend JavaScript (Connected to Python Backend)
   Talks to backend/server.py (/api/applications) when running via
   http://127.0.0.1:8000, and safely falls back to localStorage
   if you double-click frontend/index.html without starting the server.
   ============================================================ */

// 1. CONSTANTS & DEFAULT DATA
const DEFAULT_API_BASE = "/api/applications";
const LOCAL_BACKEND_API = "http://127.0.0.1:8000/api/applications";
const STORAGE_KEY = "placetrack_applications_v1";
const THEME_KEY = "placetrack_theme";
let apiBase = DEFAULT_API_BASE;

// The 5 columns in order with their matching CSS color variables
const COLUMNS = [
  { name: "Applied",     color: "var(--col-applied)" },
  { name: "Online Test", color: "var(--col-test)" },
  { name: "Interview",   color: "var(--col-interview)" },
  { name: "Offer",       color: "var(--col-offer)" },
  { name: "Rejected",    color: "var(--col-rejected)" }
];

// 3 sample applications (used on first visit or "Load 3 sample applications")
const SAMPLE_APPLICATIONS = [
  {
    id: "sample-1",
    company: "Razorpay",
    role: "SDE Intern",
    type: "Internship",
    packageLpa: "18",
    date: getOffsetISO(-7),
    deadline: getOffsetISO(2),
    status: "Online Test",
    notes: "HackerRank link expires soon. Revise arrays, strings & DP."
  },
  {
    id: "sample-2",
    company: "TCS Digital",
    role: "Software Engineer",
    type: "Full-Time",
    packageLpa: "7.5",
    date: getOffsetISO(-11),
    deadline: "",
    status: "Applied",
    notes: "Applied through campus placement portal."
  },
  {
    id: "sample-3",
    company: "Atlassian",
    role: "Frontend Engineer Intern",
    type: "Internship",
    packageLpa: "24",
    date: getOffsetISO(-16),
    deadline: getOffsetISO(0),
    status: "Interview",
    notes: "Technical round 1: JavaScript, DOM & React fundamentals."
  }
];

// 2. GRAB HTML ELEMENTS
const boardEl = document.getElementById("board");
const statTotalEl = document.getElementById("statTotal");
const statInterviewsEl = document.getElementById("statInterviews");
const statOffersEl = document.getElementById("statOffers");
const statHighestEl = document.getElementById("statHighest");

const progressBarEl = document.getElementById("progressBar");
const progressLegendEl = document.getElementById("progressLegend");
const progressSummaryEl = document.getElementById("progressSummary");

const backendStatusEl = document.getElementById("backendStatus");
const backendStatusTextEl = document.getElementById("backendStatusText");
const footerTextEl = document.getElementById("footerText");

const searchInputEl = document.getElementById("searchInput");
const clearSearchBtn = document.getElementById("clearSearchBtn");
const filterPills = document.querySelectorAll(".pill[data-type]");
const sortSelectEl = document.getElementById("sortSelect");

const exportCsvBtn = document.getElementById("exportCsvBtn");
const exportJsonBtn = document.getElementById("exportJsonBtn");
const importJsonBtn = document.getElementById("importJsonBtn");
const importFileInput = document.getElementById("importFileInput");
const clearAllBtn = document.getElementById("clearAllBtn");
const loadSamplesBtn = document.getElementById("loadSamplesBtn");
const themeToggleBtn = document.getElementById("themeToggleBtn");

const openAddModalBtn = document.getElementById("openAddModalBtn");
const modalBackdropEl = document.getElementById("modalBackdrop");
const modalTitleEl = document.getElementById("modalTitle");
const closeModalBtn = document.getElementById("closeModalBtn");
const cancelModalBtn = document.getElementById("cancelModalBtn");
const applicationFormEl = document.getElementById("applicationForm");
const saveBtn = document.getElementById("saveBtn");

const appIdEl = document.getElementById("appId");
const companyInputEl = document.getElementById("companyInput");
const roleInputEl = document.getElementById("roleInput");
const typeInputEl = document.getElementById("typeInput");
const packageInputEl = document.getElementById("packageInput");
const dateInputEl = document.getElementById("dateInput");
const deadlineInputEl = document.getElementById("deadlineInput");
const statusInputEl = document.getElementById("statusInput");
const notesInputEl = document.getElementById("notesInput");

const toastEl = document.getElementById("toast");

// 3. APP STATE
let applications = [];
let backendOnline = false; // Automatically detected when the app starts
let searchQuery = "";
let selectedType = "All";
let sortBy = "newest";
let draggedCardId = null;
let toastTimer = null;

// 4. BACKEND API + LOCAL STORAGE FALLBACK
function setBackendStatus(online) {
  backendOnline = online;
  backendStatusEl.classList.toggle("online", online);
  backendStatusEl.classList.toggle("offline", !online);

  if (online) {
    backendStatusTextEl.textContent = "SQLite Backend";
    footerTextEl.innerHTML =
      "Saved in <strong>database/placetrack.db</strong> via your Python backend (<code>backend/server.py</code>).";
  } else {
    backendStatusTextEl.textContent = "Local Mode";
    footerTextEl.innerHTML =
      "Running without backend — saved in browser <strong>localStorage</strong>. Start <code>python backend/server.py</code> to use SQLite.";
  }
}

function loadFromLocalStorage() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === null) {
    const initial = SAMPLE_APPLICATIONS.map((item) => ({ ...item }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
    return initial;
  }

  try {
    const parsed = JSON.parse(saved);
    return Array.isArray(parsed)
      ? parsed.map((item) => ({
          type: "Full-Time",
          deadline: "",
          ...item
        }))
      : [];
  } catch (error) {
    return [];
  }
}

function saveToLocalStorage() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(applications));
}

// Small wrapper around fetch() that checks for errors
async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const err = await response.json();
      if (err && err.error) message = err.error;
    } catch (e) {
      // Keep default error message
    }
    throw new Error(message);
  }
  return response.json();
}

// Try connecting to the Python backend first; fall back to localStorage if offline
async function loadInitialData() {
  // Opened directly as file:// -> skip API call and use localStorage immediately
  if (window.location.protocol === "file:") {
    setBackendStatus(false);
    applications = loadFromLocalStorage();
    renderBoard();
    return;
  }

  try {
    const data = await apiRequest(apiBase);
    setBackendStatus(true);
    applications = Array.isArray(data) ? data : [];
  } catch (error) {
    // Support VS Code Live Server (e.g., localhost:5500) connecting to backend on port 8000
    const isLocalHost =
      window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost";
    if (isLocalHost && window.location.port !== "8000") {
      try {
        const data = await apiRequest(LOCAL_BACKEND_API);
        apiBase = LOCAL_BACKEND_API;
        setBackendStatus(true);
        applications = Array.isArray(data) ? data : [];
        renderBoard();
        return;
      } catch (localErr) {
        // Fall through to localStorage mode
      }
    }
    setBackendStatus(false);
    applications = loadFromLocalStorage();
  }
  renderBoard();
}

function initTheme() {
  const savedTheme = localStorage.getItem(THEME_KEY);
  const isDark = savedTheme === "dark";
  document.body.classList.toggle("dark-mode", isDark);
  themeToggleBtn.textContent = isDark ? "☀️" : "🌙";
}

// 5. SMALL HELPER FUNCTIONS
function createId() {
  return "app-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
}

// Prevents special characters (<, >, &) from breaking the HTML layout
function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = String(text ?? "");
  return div.innerHTML;
}

// Returns today's date shifted by "days" in YYYY-MM-DD format
function getOffsetISO(days = 0) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().split("T")[0];
}

// Converts "2026-12-12" into "12 Dec 2026"
function formatDate(dateString) {
  if (!dateString) return "No date";
  const date = new Date(dateString + "T00:00:00");
  if (Number.isNaN(date.getTime())) return dateString;
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

// Builds a colored reminder badge for upcoming or overdue deadlines
function getDeadlineBadgeHtml(app) {
  if (!app.deadline || app.status === "Offer" || app.status === "Rejected") {
    return "";
  }

  const today = new Date(getOffsetISO(0) + "T00:00:00");
  const due = new Date(app.deadline + "T00:00:00");
  const diffDays = Math.round((due - today) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return `<span class="tag tag-deadline-overdue">⏰ Overdue</span>`;
  }
  if (diffDays === 0) {
    return `<span class="tag tag-deadline-soon">🔥 Due today</span>`;
  }
  if (diffDays <= 3) {
    return `<span class="tag tag-deadline-soon">⏳ Due in ${diffDays}d</span>`;
  }
  return `<span class="tag tag-deadline-ok">🗓 Due ${escapeHtml(formatDate(app.deadline))}</span>`;
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove("show");
  }, 2400);
}

// 6. SORT & FILTER LOGIC
function getVisibleApplications() {
  const query = searchQuery.trim().toLowerCase();

  const filtered = applications.filter((app) => {
    const matchesSearch =
      !query ||
      app.company.toLowerCase().includes(query) ||
      app.role.toLowerCase().includes(query);

    const matchesType = selectedType === "All" || (app.type || "Full-Time") === selectedType;
    return matchesSearch && matchesType;
  });

  return [...filtered].sort((a, b) => {
    if (sortBy === "oldest") {
      return (a.date || "").localeCompare(b.date || "");
    }
    if (sortBy === "package") {
      return (parseFloat(b.packageLpa) || 0) - (parseFloat(a.packageLpa) || 0);
    }
    if (sortBy === "deadline") {
      const aDate = a.deadline || "9999-12-31";
      const bDate = b.deadline || "9999-12-31";
      return aDate.localeCompare(bDate);
    }
    if (sortBy === "company") {
      return a.company.localeCompare(b.company);
    }
    return (b.date || "").localeCompare(a.date || "");
  });
}

// 7. UPDATE STATS & PROGRESS BAR
function updateStatsAndProgress() {
  const total = applications.length;
  const interviews = applications.filter((a) => a.status === "Interview").length;
  const offers = applications.filter((a) => a.status === "Offer").length;
  const highestPackage = applications.reduce((max, app) => {
    const val = parseFloat(app.packageLpa);
    return !Number.isNaN(val) && val > max ? val : max;
  }, 0);

  statTotalEl.textContent = total;
  statInterviewsEl.textContent = interviews;
  statOffersEl.textContent = offers;
  statHighestEl.textContent = highestPackage > 0 ? `${highestPackage} LPA` : "0 LPA";

  const activeCount = applications.filter(
    (a) => a.status !== "Offer" && a.status !== "Rejected"
  ).length;
  progressSummaryEl.textContent = `${activeCount} active · ${total} total`;

  progressBarEl.innerHTML = COLUMNS.map((col) => {
    const count = applications.filter((a) => a.status === col.name).length;
    const percent = total > 0 ? (count / total) * 100 : 0;
    return `<div class="progress-segment" style="width:${percent}%; background:${col.color};" title="${col.name}: ${count}"></div>`;
  }).join("");

  progressLegendEl.innerHTML = COLUMNS.map((col) => {
    const count = applications.filter((a) => a.status === col.name).length;
    return `
      <span class="legend-item">
        <span class="legend-dot" style="background:${col.color}"></span>
        ${col.name}: <strong>${count}</strong>
      </span>
    `;
  }).join("");
}

// 8. RENDER BOARD & CARDS
function createCardHtml(app) {
  const packageText =
    app.packageLpa !== "" && app.packageLpa !== null && app.packageLpa !== undefined
      ? `${escapeHtml(app.packageLpa)} LPA`
      : "TBD";

  const typeText = escapeHtml(app.type || "Full-Time");
  const deadlineBadge = getDeadlineBadgeHtml(app);
  const notesHtml = app.notes
    ? `<div class="card-notes">${escapeHtml(app.notes)}</div>`
    : "";

  const optionsHtml = COLUMNS.map((col) => {
    const selected = col.name === app.status ? "selected" : "";
    return `<option value="${col.name}" ${selected}>Move to: ${col.name}</option>`;
  }).join("");

  return `
    <article class="card" draggable="true" data-id="${escapeHtml(app.id)}">
      <div class="card-top">
        <div>
          <div class="company-name">${escapeHtml(app.company)}</div>
          <div class="role-title">${escapeHtml(app.role)}</div>
        </div>
        <span class="package-badge">${packageText}</span>
      </div>

      <div class="card-tags">
        <span class="tag tag-type">${typeText}</span>
        ${deadlineBadge}
      </div>

      <div class="card-meta">
        <span aria-hidden="true">📅</span>
        <span>Applied ${escapeHtml(formatDate(app.date))}</span>
      </div>

      ${notesHtml}

      <div class="card-actions">
        <select
          class="status-select"
          data-action="move"
          data-id="${escapeHtml(app.id)}"
          aria-label="Change stage for ${escapeHtml(app.company)}"
        >
          ${optionsHtml}
        </select>

        <div class="card-btn-row">
          <button type="button" class="card-btn card-btn-edit" data-action="edit" data-id="${escapeHtml(app.id)}">
            ✏️ Edit
          </button>
          <button type="button" class="card-btn card-btn-delete" data-action="delete" data-id="${escapeHtml(app.id)}">
            🗑️ Delete
          </button>
        </div>
      </div>
    </article>
  `;
}

function renderBoard() {
  updateStatsAndProgress();

  const visibleApps = getVisibleApplications();
  const isFiltering = searchQuery.trim().length > 0 || selectedType !== "All";

  boardEl.innerHTML = COLUMNS.map((col) => {
    const columnApps = visibleApps.filter((app) => app.status === col.name);
    const cardsHtml =
      columnApps.length > 0
        ? columnApps.map(createCardHtml).join("")
        : `<div class="empty-column">${
            isFiltering ? "No matching applications" : "Drop a card here"
          }</div>`;

    return `
      <section class="column" data-status="${col.name}">
        <div class="column-header">
          <div class="column-title">
            <span class="column-dot" aria-hidden="true"></span>
            <span>${col.name}</span>
          </div>
          <span class="column-count">${columnApps.length}</span>
        </div>
        <div class="cards-list">
          ${cardsHtml}
        </div>
      </section>
    `;
  }).join("");

  loadSamplesBtn.hidden = applications.length > 0;
  clearAllBtn.disabled = applications.length === 0;
  clearAllBtn.style.opacity = applications.length === 0 ? "0.5" : "1";
}

// 9. CRUD OPERATIONS (Sync with SQLite backend or localStorage)
async function saveApplication(appData, isEdit) {
  if (backendOnline) {
    if (isEdit) {
      const updated = await apiRequest(`${apiBase}/${encodeURIComponent(appData.id)}`, {
        method: "PUT",
        body: JSON.stringify(appData)
      });
      applications = applications.map((item) => (item.id === updated.id ? updated : item));
    } else {
      const created = await apiRequest(apiBase, {
        method: "POST",
        body: JSON.stringify(appData)
      });
      applications.unshift(created);
    }
  } else {
    if (isEdit) {
      applications = applications.map((item) => (item.id === appData.id ? appData : item));
    } else {
      applications.unshift(appData);
    }
    saveToLocalStorage();
  }
}

async function moveApplication(id, newStatus) {
  const existing = applications.find((item) => item.id === id);
  if (!existing || existing.status === newStatus) return;

  const updatedData = { ...existing, status: newStatus };
  try {
    await saveApplication(updatedData, true);
    renderBoard();
    showToast(`Moved ${existing.company} to ${newStatus}`);
  } catch (error) {
    showToast(`Error: ${error.message}`);
    renderBoard();
  }
}

async function deleteApplication(id) {
  const target = applications.find((item) => item.id === id);
  if (!target) return;
  if (!confirm(`Delete your application to ${target.company}?`)) return;

  try {
    if (backendOnline) {
      await apiRequest(`${apiBase}/${encodeURIComponent(id)}`, { method: "DELETE" });
    }
    applications = applications.filter((item) => item.id !== id);
    if (!backendOnline) saveToLocalStorage();
    renderBoard();
    showToast("Application deleted");
  } catch (error) {
    showToast(`Error: ${error.message}`);
  }
}

async function replaceAllApplications(newList, message) {
  if (backendOnline) {
    const savedList = await apiRequest(`${apiBase}/replace`, {
      method: "POST",
      body: JSON.stringify(newList)
    });
    applications = savedList;
  } else {
    applications = newList;
    saveToLocalStorage();
  }
  renderBoard();
  showToast(message);
}

// 10. MODAL OPEN / CLOSE
function openAddModal() {
  applicationFormEl.reset();
  appIdEl.value = "";
  typeInputEl.value = "Full-Time";
  dateInputEl.value = getOffsetISO(0);
  deadlineInputEl.value = "";
  statusInputEl.value = "Applied";
  modalTitleEl.textContent = "Add Application";
  saveBtn.textContent = "Save Application";
  modalBackdropEl.classList.add("open");
  companyInputEl.focus();
}

function openEditModal(id) {
  const app = applications.find((item) => item.id === id);
  if (!app) return;

  appIdEl.value = app.id;
  companyInputEl.value = app.company;
  roleInputEl.value = app.role;
  typeInputEl.value = app.type || "Full-Time";
  packageInputEl.value = app.packageLpa ?? "";
  dateInputEl.value = app.date || getOffsetISO(0);
  deadlineInputEl.value = app.deadline || "";
  statusInputEl.value = app.status;
  notesInputEl.value = app.notes || "";

  modalTitleEl.textContent = "Edit Application";
  saveBtn.textContent = "Update Application";
  modalBackdropEl.classList.add("open");
  companyInputEl.focus();
}

function closeModal() {
  modalBackdropEl.classList.remove("open");
}

// 11. EXPORT & IMPORT BACKUP (CSV & JSON)
function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function exportToCsv() {
  if (applications.length === 0) {
    showToast("Nothing to export yet!");
    return;
  }

  const headers = ["Company", "Role", "Type", "Package (LPA)", "Stage", "Applied Date", "Deadline", "Notes"];
  const escapeCsv = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;

  const rows = applications.map((a) =>
    [a.company, a.role, a.type || "Full-Time", a.packageLpa, a.status, a.date, a.deadline, a.notes]
      .map(escapeCsv)
      .join(",")
  );

  const csvContent = [headers.join(","), ...rows].join("\n");
  downloadFile("placetracker-applications.csv", csvContent, "text/csv;charset=utf-8;");
  showToast("CSV exported!");
}

function exportToJson() {
  if (applications.length === 0) {
    showToast("Nothing to back up yet!");
    return;
  }
  const jsonContent = JSON.stringify(applications, null, 2);
  downloadFile("placetracker-backup.json", jsonContent, "application/json");
  showToast("Backup downloaded!");
}

// 12. EVENT LISTENERS
applicationFormEl.addEventListener("submit", async (event) => {
  event.preventDefault();

  const id = appIdEl.value;
  const appData = {
    id: id || createId(),
    company: companyInputEl.value.trim(),
    role: roleInputEl.value.trim(),
    type: typeInputEl.value,
    packageLpa: packageInputEl.value.trim(),
    date: dateInputEl.value,
    deadline: deadlineInputEl.value,
    status: statusInputEl.value,
    notes: notesInputEl.value.trim()
  };

  if (!appData.company || !appData.role) return;

  try {
    await saveApplication(appData, Boolean(id));
    renderBoard();
    closeModal();
    showToast(id ? "Application updated!" : "Application added!");
  } catch (error) {
    showToast(`Error: ${error.message}`);
  }
});

boardEl.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-action]");
  if (!btn) return;

  const { action, id } = btn.dataset;
  if (action === "edit") {
    openEditModal(id);
  } else if (action === "delete") {
    deleteApplication(id);
  }
});

boardEl.addEventListener("change", (event) => {
  const select = event.target.closest("[data-action='move']");
  if (!select) return;
  moveApplication(select.dataset.id, select.value);
});

// Drag & Drop
boardEl.addEventListener("dragstart", (event) => {
  const card = event.target.closest(".card");
  if (!card) return;
  draggedCardId = card.dataset.id;
  card.classList.add("dragging");
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", draggedCardId);
});

boardEl.addEventListener("dragend", (event) => {
  const card = event.target.closest(".card");
  if (card) card.classList.remove("dragging");
  document.querySelectorAll(".column.drag-over").forEach((col) => col.classList.remove("drag-over"));
  draggedCardId = null;
});

boardEl.addEventListener("dragover", (event) => {
  const column = event.target.closest(".column");
  if (!column) return;
  event.preventDefault();
  document.querySelectorAll(".column.drag-over").forEach((col) => {
    if (col !== column) col.classList.remove("drag-over");
  });
  column.classList.add("drag-over");
});

boardEl.addEventListener("dragleave", (event) => {
  const column = event.target.closest(".column");
  if (column && !column.contains(event.relatedTarget)) {
    column.classList.remove("drag-over");
  }
});

boardEl.addEventListener("drop", (event) => {
  const column = event.target.closest(".column");
  if (!column) return;
  event.preventDefault();
  column.classList.remove("drag-over");

  const cardId = draggedCardId || event.dataTransfer.getData("text/plain");
  if (cardId) moveApplication(cardId, column.dataset.status);
});

// Search, filter pills, and sorting
searchInputEl.addEventListener("input", () => {
  searchQuery = searchInputEl.value;
  clearSearchBtn.classList.toggle("visible", searchQuery.length > 0);
  renderBoard();
});

clearSearchBtn.addEventListener("click", () => {
  searchInputEl.value = "";
  searchQuery = "";
  clearSearchBtn.classList.remove("visible");
  searchInputEl.focus();
  renderBoard();
});

filterPills.forEach((pill) => {
  pill.addEventListener("click", () => {
    filterPills.forEach((p) => p.classList.remove("active"));
    pill.classList.add("active");
    selectedType = pill.dataset.type;
    renderBoard();
  });
});

sortSelectEl.addEventListener("change", () => {
  sortBy = sortSelectEl.value;
  renderBoard();
});

// Export / Restore / Clear / Load Samples
exportCsvBtn.addEventListener("click", exportToCsv);
exportJsonBtn.addEventListener("click", exportToJson);

importJsonBtn.addEventListener("click", () => {
  importFileInput.value = "";
  importFileInput.click();
});

importFileInput.addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const imported = JSON.parse(reader.result);
      if (!Array.isArray(imported)) throw new Error("Invalid format");

      const valid = imported.filter((item) => item && item.company && item.role);
      if (!confirm(`Replace current data with ${valid.length} applications from backup?`)) return;

      const cleaned = valid.map((item) => ({
        id: item.id || createId(),
        company: String(item.company),
        role: String(item.role),
        type: item.type === "Internship" ? "Internship" : "Full-Time",
        packageLpa: item.packageLpa ?? "",
        date: item.date || getOffsetISO(0),
        deadline: item.deadline || "",
        status: COLUMNS.some((c) => c.name === item.status) ? item.status : "Applied",
        notes: item.notes ? String(item.notes) : ""
      }));

      await replaceAllApplications(cleaned, `Restored ${cleaned.length} applications!`);
    } catch (error) {
      alert("Sorry, that file is not a valid PlaceTracker JSON backup.");
    }
  };
  reader.readAsText(file);
});

clearAllBtn.addEventListener("click", async () => {
  if (applications.length === 0) return;
  if (!confirm("Are you sure you want to clear all applications?")) return;

  try {
    if (backendOnline) {
      await apiRequest(apiBase, { method: "DELETE" });
    }
    applications = [];
    if (!backendOnline) saveToLocalStorage();
    renderBoard();
    showToast("All applications cleared");
  } catch (error) {
    showToast(`Error: ${error.message}`);
  }
});

loadSamplesBtn.addEventListener("click", async () => {
  try {
    const samples = SAMPLE_APPLICATIONS.map((item) => ({ ...item }));
    await replaceAllApplications(samples, "Loaded 3 sample applications!");
  } catch (error) {
    showToast(`Error: ${error.message}`);
  }
});

themeToggleBtn.addEventListener("click", () => {
  const isDark = document.body.classList.toggle("dark-mode");
  themeToggleBtn.textContent = isDark ? "☀️" : "🌙";
  localStorage.setItem(THEME_KEY, isDark ? "dark" : "light");
});

// Modal & Keyboard shortcuts
openAddModalBtn.addEventListener("click", openAddModal);
closeModalBtn.addEventListener("click", closeModal);
cancelModalBtn.addEventListener("click", closeModal);

modalBackdropEl.addEventListener("click", (event) => {
  if (event.target === modalBackdropEl) closeModal();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && modalBackdropEl.classList.contains("open")) {
    closeModal();
    return;
  }

  const tag = event.target.tagName;
  const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  if (!isTyping && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "n") {
    event.preventDefault();
    openAddModal();
  }
});

// 13. START THE APP!
initTheme();
loadInitialData();
