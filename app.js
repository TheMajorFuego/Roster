const STORAGE_KEY = "roster-workspace-v1";
const STATUSES = ["todo", "progress", "done"];
const STATUS_LABELS = { todo: "To Do", progress: "In Progress", done: "Done" };
const emptyState = () => ({ version: 1, members: [], events: [], tasks: [], expenses: [], deletedMemberIds: [] });
const WORKSPACE_KEY_MAP = { version: "v", members: "m", events: "e", tasks: "t", expenses: "x", deletedMemberIds: "z" };
const COLLECTION_SCHEMAS = {
  members: { short: "m", keys: { id: "i", name: "n", createdAt: "c", updatedAt: "u" } },
  events: { short: "e", keys: { id: "i", title: "t", date: "d", startTime: "s", endTime: "e", location: "l", createdAt: "c", updatedAt: "u" } },
  tasks: { short: "t", keys: { id: "i", title: "t", assigneeId: "a", assigneeName: "n", status: "s", createdAt: "c", updatedAt: "u" } },
  expenses: { short: "x", keys: { id: "i", description: "d", amountCents: "a", paidBy: "p", paidByName: "n", participantIds: "s", participantNames: "r", createdAt: "c", updatedAt: "u" } }
};
const REQUIRED_SYNC_FIELDS = new Set(["version", "id", "name", "title", "date", "startTime", "endTime", "location", "status", "description", "paidBy"]);

let state = loadState();
let toastTimer;

function makeId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function loadState() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return emptyState();
    const parsed = JSON.parse(stored);
    if (!isWorkspace(parsed)) throw new Error("Saved workspace has an invalid format.");
    return normalizeWorkspace(parsed);
  } catch (error) {
    console.error("Could not load the saved workspace.", error);
    window.addEventListener("DOMContentLoaded", () => showToast("Saved data could not be read. Start with a new workspace.", true), { once: true });
    return emptyState();
  }
}

function isWorkspace(value) {
  return value && value.version === 1 &&
    Array.isArray(value.members) && value.members.every((item) => item && typeof item.id === "string" && typeof item.name === "string") &&
    Array.isArray(value.events) && value.events.every((item) => item && typeof item.id === "string" && typeof item.title === "string" && typeof item.location === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.date) && !Number.isNaN(Date.parse(`${item.date}T00:00:00`)) && /^\d{2}:[0-5]\d$/.test(item.startTime) && /^\d{2}:[0-5]\d$/.test(item.endTime)) &&
    Array.isArray(value.tasks) && value.tasks.every((item) => item && typeof item.id === "string" && typeof item.title === "string" && STATUSES.includes(item.status)) &&
    Array.isArray(value.expenses) && value.expenses.every((item) => item && typeof item.id === "string" && typeof item.description === "string" && Number.isSafeInteger(item.amountCents) && item.amountCents > 0 && typeof item.paidBy === "string" && Array.isArray(item.participantIds) && item.participantIds.length > 0 && item.participantIds.every((id) => typeof id === "string") && new Set(item.participantIds).size === item.participantIds.length) &&
    (value.deletedMemberIds === undefined || (Array.isArray(value.deletedMemberIds) && value.deletedMemberIds.every((id) => typeof id === "string")));
}

function normalizeWorkspace(value) {
  return {
    ...emptyState(),
    ...value,
    deletedMemberIds: Array.isArray(value.deletedMemberIds) ? value.deletedMemberIds : []
  };
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    renderAll();
  } catch (error) {
    console.error("Could not save the workspace.", error);
    showToast("Could not save changes on this device.", true);
  }
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function showToast(message, isError = false) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 3200);
}

function money(cents) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(cents / 100);
}

function getSyncBaseUrl() {
  return window.location.href.split("#")[0];
}

function compactSyncValue(value, key) {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string" && value.trim() === "" && !REQUIRED_SYNC_FIELDS.has(key)) return undefined;
  if (Array.isArray(value)) {
    if (value.length === 0) return undefined;
    return value.map((item) => compactSyncValue(item)).filter((item) => item !== undefined);
  }
  if (typeof value === "object") {
    const compact = {};
    for (const [nestedKey, nestedValue] of Object.entries(value)) {
      const compacted = compactSyncValue(nestedValue, nestedKey);
      if (compacted !== undefined) compact[nestedKey] = compacted;
    }
    return Object.keys(compact).length ? compact : undefined;
  }
  return value;
}

function compactSyncRecord(record, schema) {
  const compact = {};
  for (const [key, value] of Object.entries(record)) {
    const compacted = compactSyncValue(value, key);
    if (compacted !== undefined) compact[schema[key] || key] = compacted;
  }
  return compact;
}

function compactSyncWorkspace(workspace) {
  const compact = {};
  for (const [key, value] of Object.entries(workspace)) {
    const collection = COLLECTION_SCHEMAS[key];
    if (collection) {
      if (Array.isArray(value) && value.length) {
        compact[collection.short] = value.map((record) => compactSyncRecord(record, collection.keys));
      }
      continue;
    }
    const compacted = compactSyncValue(value, key);
    if (compacted !== undefined) compact[WORKSPACE_KEY_MAP[key] || key] = compacted;
  }
  return compact;
}

function expandSyncRecord(record, schema) {
  const expandedKeys = Object.fromEntries(Object.entries(schema).map(([key, short]) => [short, key]));
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [expandedKeys[key] || key, value]));
}

function expandSyncWorkspace(value, errorMessage) {
  if (isWorkspace(value)) return normalizeWorkspace(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(errorMessage);

  const expandedKeys = Object.fromEntries(Object.entries(WORKSPACE_KEY_MAP).map(([key, short]) => [short, key]));
  const expanded = {};
  for (const [key, item] of Object.entries(value)) {
    const fullKey = expandedKeys[key] || key;
    const collection = COLLECTION_SCHEMAS[fullKey];
    if (collection && Array.isArray(item)) {
      expanded[fullKey] = item.map((record) => expandSyncRecord(record, collection.keys));
    } else {
      expanded[fullKey] = item;
    }
  }
  const workspace = normalizeWorkspace(expanded);
  if (!isWorkspace(workspace)) throw new Error(errorMessage);
  return workspace;
}

function createSyncUrl() {
  const compressed = LZString.compressToEncodedURIComponent(JSON.stringify(compactSyncWorkspace(state)));
  const url = `${getSyncBaseUrl()}#data=${compressed}`;
  document.querySelector("#sync-link").value = url;
  document.querySelector("#copy-sync").disabled = false;
  document.querySelector("#write-nfc").disabled = false;
  updateSyncSizeStatus(url);
  return url;
}

function updateSyncSizeStatus(url) {
  const byteLength = new TextEncoder().encode(url).length;
  const status = document.querySelector("#sync-size-status");
  status.classList.toggle("warning", byteLength > 430 && byteLength <= 490);
  status.classList.toggle("too-large", byteLength > 490);
  status.textContent = `${url.length.toLocaleString()} characters · ${byteLength.toLocaleString()} bytes${byteLength > 490 ? " · Too large for NTAG215 — max ~490 chars" : ""}`;
}

function refreshSyncShare() {
  let url;
  try {
    url = createSyncUrl();
    const qr = qrcode(0, "L");
    qr.addData(url);
    qr.make();
    document.querySelector("#qr-frame").innerHTML = qr.createSvgTag(5, 2);
    document.querySelector("#sync-status").textContent = `Ready to share · ${url.length.toLocaleString()} characters`;
  } catch (error) {
    console.error("Could not create the QR code.", error);
    if (url) {
      document.querySelector("#qr-frame").textContent = "This workspace is too large for a QR code. Copy the link instead.";
      document.querySelector("#sync-status").textContent = "The link was created, but the QR code could not fit this workspace.";
      showToast("QR code is too large. You can still copy the link.", true);
    } else {
      document.querySelector("#qr-frame").textContent = "Could not create a sync link.";
      document.querySelector("#sync-status").textContent = "The sync link could not be created.";
      document.querySelector("#copy-sync").disabled = true;
      document.querySelector("#write-nfc").disabled = true;
      showToast("Could not create the sync link.", true);
    }
  }
}

function personName(id, fallback = "Removed member") {
  return state.members.find((member) => member.id === id)?.name || fallback;
}

function toLocalDate(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatDate(dateString, options = { month: "short", day: "numeric", year: "numeric" }) {
  if (!dateString) return "";
  return toLocalDate(dateString).toLocaleDateString(undefined, options);
}

function parseAmount(value) {
  const match = String(value).trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

function getBalances() {
  const balances = new Map();
  const names = new Map();
  for (const expense of state.expenses) {
    if (!Array.isArray(expense.participantIds) || expense.participantIds.length === 0) continue;
    const paid = Number(expense.amountCents);
    if (!Number.isSafeInteger(paid) || paid <= 0) continue;
    const participants = [...new Set(expense.participantIds)];
    const share = Math.floor(paid / participants.length);
    const remainder = paid % participants.length;
    balances.set(expense.paidBy, (balances.get(expense.paidBy) || 0) + paid);
    names.set(expense.paidBy, expense.paidByName || personName(expense.paidBy));
    participants.forEach((id, index) => {
      const owed = share + (index < remainder ? 1 : 0);
      balances.set(id, (balances.get(id) || 0) - owed);
      const savedName = expense.participantNames?.[id];
      names.set(id, savedName || personName(id));
    });
  }
  return { balances, names };
}

function simplifyDebts() {
  const { balances, names } = getBalances();
  const debtors = [];
  const creditors = [];
  for (const [id, balance] of balances) {
    if (balance < 0) debtors.push({ id, amount: -balance });
    if (balance > 0) creditors.push({ id, amount: balance });
  }
  debtors.sort((a, b) => b.amount - a.amount);
  creditors.sort((a, b) => b.amount - a.amount);

  const transfers = [];
  let debtorIndex = 0;
  let creditorIndex = 0;
  while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
    const debtor = debtors[debtorIndex];
    const creditor = creditors[creditorIndex];
    const amount = Math.min(debtor.amount, creditor.amount);
    if (amount > 0 && debtor.id !== creditor.id) {
      transfers.push({
        from: names.get(debtor.id) || personName(debtor.id),
        to: names.get(creditor.id) || personName(creditor.id),
        cents: amount
      });
    }
    debtor.amount -= amount;
    creditor.amount -= amount;
    if (debtor.amount === 0) debtorIndex += 1;
    if (creditor.amount === 0) creditorIndex += 1;
  }
  return transfers;
}

function renderMembers() {
  const options = state.members.map((member) => `<option value="${escapeHTML(member.id)}">${escapeHTML(member.name)}</option>`).join("");
  document.querySelector("#task-assignee").innerHTML = `<option value="">No owner</option>${options}`;
  document.querySelector('[name="paidBy"]').innerHTML = state.members.length
    ? `<option value="">Select a member</option>${options}`
    : `<option value="">Add a member first</option>`;
  document.querySelector("#participant-list").innerHTML = state.members.length
    ? state.members.map((member) => `<label class="check-item"><input type="checkbox" name="participantIds" value="${escapeHTML(member.id)}"> ${escapeHTML(member.name)}</label>`).join("")
    : '<span class="small-note">Add members to split an expense.</span>';
  document.querySelector("#member-list").innerHTML = state.members.length
    ? state.members.map((member) => `<div class="record-row"><div class="row-main"><span class="row-title">${escapeHTML(member.name)}</span><span class="row-subtitle">Roster member</span></div><button class="icon-button" type="button" data-remove-member="${escapeHTML(member.id)}" aria-label="Remove ${escapeHTML(member.name)}">×</button></div>`).join("")
    : '<p class="empty-state">Your roster is empty. Add the people in your group.</p>';
  document.querySelector("#overview-members").innerHTML = state.members.length
    ? state.members.slice(0, 12).map((member) => `<span class="member-chip">${escapeHTML(member.name)}</span>`).join("")
    : '<p class="empty-state">Add people to your roster to assign tasks and split costs.</p>';
  document.querySelector("#stat-members").textContent = state.members.length;
}

function renderEvents() {
  const events = [...state.events].sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const upcoming = events.filter((event) => toLocalDate(event.date) >= today);
  document.querySelector("#event-list").innerHTML = events.length
    ? events.map((event) => `<div class="record-row"><div class="row-main"><span class="row-title">${escapeHTML(event.title)}</span><span class="row-subtitle">${escapeHTML(formatDate(event.date))}${event.location ? ` · ${escapeHTML(event.location)}` : ""}</span></div><div class="row-end"><span class="event-time">${escapeHTML(event.startTime)}–${escapeHTML(event.endTime)}</span><br><button class="text-button" type="button" data-export-event="${escapeHTML(event.id)}">Export .ics</button></div></div>`).join("")
    : '<p class="empty-state">No events yet. Add the next meeting.</p>';
  document.querySelector("#overview-events").innerHTML = upcoming.length
    ? upcoming.slice(0, 4).map((event) => `<div class="compact-row"><div class="row-main"><span class="row-title">${escapeHTML(event.title)}</span><span class="row-subtitle">${escapeHTML(event.location || "Location not set")}</span></div><span class="row-end">${escapeHTML(formatDate(event.date, { month: "short", day: "numeric" }))}</span></div>`).join("")
    : '<p class="empty-state">No upcoming events on the calendar.</p>';
  document.querySelector("#stat-next-event").textContent = upcoming[0]?.title || "Nothing planned";
  document.querySelector("#stat-next-date").textContent = upcoming[0] ? formatDate(upcoming[0].date) : "Add a date to get started";
}

function renderTasks() {
  document.querySelector("#task-board").innerHTML = STATUSES.map((status) => {
    const tasks = state.tasks.filter((task) => task.status === status);
    const cards = tasks.length ? tasks.map((task) => `<article class="task-card"><div class="task-card-title">${escapeHTML(task.title)}</div><div class="task-card-footer"><span class="row-subtitle">${escapeHTML(task.assigneeName || (task.assigneeId ? personName(task.assigneeId) : "No owner"))}</span><select data-task-status="${escapeHTML(task.id)}" aria-label="Status for ${escapeHTML(task.title)}">${STATUSES.map((option) => `<option value="${option}" ${option === status ? "selected" : ""}>${STATUS_LABELS[option]}</option>`).join("")}</select></div></article>`).join("") : '<p class="empty-state">Nothing here yet.</p>';
    return `<section class="task-column"><div class="column-heading"><h3>${STATUS_LABELS[status]}</h3><span class="count-pill">${tasks.length}</span></div>${cards}</section>`;
  }).join("");
  document.querySelector("#stat-tasks").textContent = state.tasks.filter((task) => task.status !== "done").length;
}

function renderExpenses() {
  const expenses = [...state.expenses].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  document.querySelector("#expense-list").innerHTML = expenses.length
    ? expenses.map((expense) => `<div class="record-row"><div class="row-main"><span class="row-title">${escapeHTML(expense.description)}</span><span class="row-subtitle">Paid by ${escapeHTML(expense.paidByName || personName(expense.paidBy))} · ${expense.participantIds.length} ${expense.participantIds.length === 1 ? "person" : "people"}</span></div><span class="row-end expense-amount">${money(expense.amountCents)}</span></div>`).join("")
    : '<p class="empty-state">No expenses recorded.</p>';
  const settlements = simplifyDebts();
  document.querySelector("#settlements").innerHTML = settlements.length
    ? settlements.map((transfer) => `<div class="settlement-row"><span>${escapeHTML(transfer.from)} pays <strong>${escapeHTML(transfer.to)}</strong></span><span class="settlement-amount">${money(transfer.cents)}</span></div>`).join("")
    : '<p class="empty-state">All settled. Add an expense to calculate payments.</p>';
  const net = [...getBalances().balances.values()].reduce((sum, amount) => sum + Math.abs(amount), 0) / 2;
  document.querySelector("#stat-balance").textContent = money(Math.round(net));
}

function renderAll() {
  renderMembers();
  renderEvents();
  renderTasks();
  renderExpenses();
}

function showView(name) {
  if (name !== "sync") stopQrScanner();
  document.querySelectorAll(".view").forEach((view) => {
    view.hidden = view.id !== `view-${name}`;
    view.classList.toggle("active", !view.hidden);
  });
  document.querySelectorAll(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.view === name));
  const titles = { overview: "Overview", schedule: "Schedule", tasks: "Tasks", expenses: "Expenses", sync: "Sync", members: "Roster" };
  document.querySelector("#page-title").textContent = titles[name] || "Overview";
  if (name === "sync") refreshSyncShare();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function icsEscape(value) {
  return String(value || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function exportEvent(event) {
  const start = `${event.date.replaceAll("-", "")}T${event.startTime.replace(":", "")}00`;
  const end = `${event.date.replaceAll("-", "")}T${event.endTime.replace(":", "")}00`;
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Roster//Offline Schedule//EN", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
    `UID:${event.id}@roster.local`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")}`,
    `DTSTART:${start}`, `DTEND:${end}`, `SUMMARY:${icsEscape(event.title)}`,
    ...(event.location ? [`LOCATION:${icsEscape(event.location)}`] : []),
    "END:VEVENT", "END:VCALENDAR", ""
  ];
  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${event.title.trim().replace(/[^\w-]+/g, "-") || "event"}.ics`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function extractPayload(input) {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("Paste a sync link or compressed data first.");
  let encoded = trimmed;
  if (trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed);
    return expandSyncWorkspace(parsed, "That JSON is not a Roster workspace.");
  }
  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed);
    encoded = new URLSearchParams(url.hash.slice(1)).get("data") || "";
  } else if (trimmed.startsWith("#")) {
    encoded = new URLSearchParams(trimmed.slice(1)).get("data") || "";
  } else if (trimmed.startsWith("data=")) {
    encoded = new URLSearchParams(trimmed).get("data") || "";
  }
  const decoded = LZString.decompressFromEncodedURIComponent(encoded);
  if (!decoded) throw new Error("Could not decode this sync link.");
  const parsed = JSON.parse(decoded);
  return expandSyncWorkspace(parsed, "The link does not contain a valid Roster workspace.");
}

function mergeRecords(current, incoming) {
  const records = new Map(current.map((record) => [record.id, record]));
  for (const record of incoming) {
    if (!record || typeof record.id !== "string") continue;
    const previous = records.get(record.id);
    if (!previous || String(record.updatedAt || record.createdAt || "") >= String(previous.updatedAt || previous.createdAt || "")) {
      records.set(record.id, record);
    }
  }
  return [...records.values()];
}

function mergeWorkspace(incoming) {
  const previous = state;
  state = {
    ...state,
    members: mergeRecords(state.members, incoming.members),
    events: mergeRecords(state.events, incoming.events),
    tasks: mergeRecords(state.tasks, incoming.tasks),
    expenses: mergeRecords(state.expenses, incoming.expenses),
    deletedMemberIds: [...new Set([...state.deletedMemberIds, ...incoming.deletedMemberIds])]
  };
  const removed = new Set(state.deletedMemberIds);
  state.members = state.members.filter((member) => !removed.has(member.id));
  const summary = { added: 0, updated: 0, removed: 0, deletionsAdded: 0 };
  for (const collection of ["members", "events", "tasks", "expenses"]) {
    const previousRecords = new Map(previous[collection].map((record) => [record.id, record]));
    const currentRecords = new Map(state[collection].map((record) => [record.id, record]));
    for (const [id, record] of currentRecords) {
      const previousRecord = previousRecords.get(id);
      if (!previousRecord) {
        summary.added += 1;
      } else if (JSON.stringify(previousRecord) !== JSON.stringify(record)) {
        summary.updated += 1;
      }
    }
    for (const id of previousRecords.keys()) {
      if (!currentRecords.has(id)) summary.removed += 1;
    }
  }
  const previousDeletions = new Set(previous.deletedMemberIds);
  summary.deletionsAdded = state.deletedMemberIds.filter((id) => !previousDeletions.has(id)).length;
  return summary;
}

function mergeSyncPayload(incoming) {
  const summary = mergeWorkspace(incoming);
  saveState();
  return summary;
}

function showSyncResult(summary) {
  if (summary.added === 0 && summary.updated === 0 && summary.removed === 0) {
    showToast(summary.deletionsAdded > 0 ? "Sync processed. No visible items changed." : "Workspace already up to date");
    return;
  }
  const changes = [];
  if (summary.added > 0) changes.push(`${summary.added} item${summary.added === 1 ? "" : "s"} added`);
  if (summary.updated > 0) changes.push(`${summary.updated} item${summary.updated === 1 ? "" : "s"} updated`);
  if (summary.removed > 0) changes.push(`${summary.removed} item${summary.removed === 1 ? "" : "s"} removed`);
  showToast(`Synced: ${changes.join(", ")}`);
}

document.querySelectorAll(".nav-item").forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));
document.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => showView(button.dataset.go)));

document.querySelector("#member-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const name = new FormData(form).get("name").trim();
  if (!name) return;
  if (state.members.some((member) => member.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    showToast("That name is already in the roster.", true);
    return;
  }
  const timestamp = new Date().toISOString();
  state.members.push({ id: makeId(), name, createdAt: timestamp, updatedAt: timestamp });
  form.reset();
  saveState();
});

document.querySelector("#member-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-member]");
  if (!button) return;
  const id = button.dataset.removeMember;
  const member = state.members.find((item) => item.id === id);
  if (!member || !window.confirm(`Remove ${member.name} from the roster? Their past expenses and tasks will remain.`)) return;
  state.members = state.members.filter((item) => item.id !== id);
  state.deletedMemberIds = [...new Set([...state.deletedMemberIds, id])];
  saveState();
});

document.querySelector("#event-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  if (data.endTime <= data.startTime) {
    showToast("End time must be after start time.", true);
    return;
  }
  const timestamp = new Date().toISOString();
  state.events.push({ ...data, id: makeId(), createdAt: timestamp, updatedAt: timestamp });
  event.currentTarget.reset();
  saveState();
});

document.querySelector("#event-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-export-event]");
  if (button) {
    const item = state.events.find((record) => record.id === button.dataset.exportEvent);
    if (item) exportEvent(item);
  }
});

document.querySelector("#task-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const title = data.get("title").trim();
  if (!title) return;
  const assigneeId = data.get("assignee") || "";
  const timestamp = new Date().toISOString();
  state.tasks.push({
    id: makeId(), title, assigneeId,
    assigneeName: state.members.find((member) => member.id === assigneeId)?.name || "",
    status: "todo", createdAt: timestamp, updatedAt: timestamp
  });
  form.reset();
  saveState();
});

document.querySelector("#task-board").addEventListener("change", (event) => {
  const select = event.target.closest("[data-task-status]");
  if (!select) return;
  const task = state.tasks.find((item) => item.id === select.dataset.taskStatus);
  if (!task || !STATUSES.includes(select.value)) return;
  task.status = select.value;
  task.updatedAt = new Date().toISOString();
  saveState();
});

document.querySelector("#expense-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const participantIds = [...new Set(data.getAll("participantIds"))];
  const amountCents = parseAmount(data.get("amount"));
  const paidBy = data.get("paidBy");
  if (!state.members.some((member) => member.id === paidBy)) {
    showToast("Choose who paid for this expense.", true);
    return;
  }
  if (!amountCents || participantIds.length === 0) {
    showToast("Enter an amount and select at least one person to split it.", true);
    return;
  }
  const payer = state.members.find((member) => member.id === paidBy);
  const timestamp = new Date().toISOString();
  state.expenses.push({
    id: makeId(), description: data.get("description").trim(), amountCents, paidBy,
    paidByName: payer.name, participantIds,
    participantNames: Object.fromEntries(participantIds.map((id) => [id, personName(id)])),
    createdAt: timestamp, updatedAt: timestamp
  });
  form.reset();
  saveState();
});

document.querySelector("#create-sync").addEventListener("click", () => {
  refreshSyncShare();
});

const nfcWriteButton = document.querySelector("#write-nfc");
const nfcStatus = document.querySelector("#nfc-status");

if ("NDEFReader" in window) {
  nfcWriteButton.hidden = false;
  nfcWriteButton.addEventListener("click", async () => {
    nfcStatus.hidden = false;
    nfcWriteButton.disabled = true;
    nfcStatus.textContent = "Hold an NFC tag near the back of your device...";
    try {
      const syncUrl = createSyncUrl();
      const ndef = new window.NDEFReader();
      await ndef.write({ records: [{ recordType: "url", data: syncUrl }] });
      nfcStatus.textContent = "Tag written successfully";
    } catch (error) {
      console.error("Could not write the sync URL to an NFC tag.", error);
      nfcStatus.textContent = error.name + ": " + error.message;
    } finally {
      nfcWriteButton.disabled = false;
    }
  });
}

document.querySelector("#copy-sync").addEventListener("click", async () => {
  let syncUrl;
  try {
    syncUrl = createSyncUrl();
  } catch (error) {
    console.error("Could not create the sync link.", error);
    showToast("Could not create the sync link.", true);
    return;
  }
  try {
    await navigator.clipboard.writeText(syncUrl);
    showToast("Sync link copied.");
  } catch (error) {
    console.error("Clipboard access failed.", error);
    document.querySelector("#sync-link").select();
    showToast("Select and copy the link from the field.", true);
  }
});

document.querySelector("#merge-sync").addEventListener("click", () => {
  try {
    const summary = mergeSyncPayload(extractPayload(document.querySelector("#import-link").value));
    refreshSyncShare();
    showSyncResult(summary);
  } catch (error) {
    console.error("Could not merge sync data.", error);
    showToast(error.message || "Could not read the sync data.", true);
  }
});

const scanQrButton = document.querySelector("#scan-qr");
const uploadQrImageButton = document.querySelector("#upload-qr-image");
const qrImageInput = document.querySelector("#qr-image-input");
const captureFrameButton = document.querySelector("#capture-frame");
const stopCameraButton = document.querySelector("#stop-camera");
const qrScanner = document.querySelector("#qr-scanner");
const qrViewfinder = document.querySelector("#qr-viewfinder");
const qrVideo = document.querySelector("#qr-video");
const qrScanStatus = document.querySelector("#qr-scan-status");
const qrCanvas = document.createElement("canvas");
let qrContext = null;
let qrCameraStream = null;
let qrAnimationFrame = null;
let qrScanSession = 0;
let qrLastScanAt = 0;

function stopQrScanner() {
  qrScanSession += 1;
  if (qrAnimationFrame !== null) {
    cancelAnimationFrame(qrAnimationFrame);
    qrAnimationFrame = null;
  }
  if (qrCameraStream) {
    qrCameraStream.getTracks().forEach((track) => track.stop());
    qrCameraStream = null;
  }
  qrVideo.srcObject = null;
  qrScanner.hidden = true;
  qrViewfinder.hidden = false;
  scanQrButton.disabled = false;
  captureFrameButton.hidden = true;
  stopCameraButton.hidden = true;
  qrScanStatus.hidden = true;
  qrScanStatus.classList.remove("error");
  qrScanStatus.textContent = "";
}

function showQrScanMessage(message, isError) {
  qrScanner.hidden = false;
  const cameraActive = qrCameraStream !== null;
  qrViewfinder.hidden = !cameraActive;
  captureFrameButton.hidden = !cameraActive;
  stopCameraButton.hidden = !cameraActive;
  scanQrButton.disabled = cameraActive;
  qrScanStatus.textContent = message;
  qrScanStatus.classList.toggle("error", isError);
  qrScanStatus.hidden = false;
}

function isSyncUrl(value) {
  try {
    const url = new URL(value);
    return new URLSearchParams(url.hash.slice(1)).has("data");
  } catch {
    return false;
  }
}

function loadQrImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const imageUrl = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(imageUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(imageUrl);
      reject(new Error("Could not read the selected image."));
    };
    image.src = imageUrl;
  });
}

function scanQrFrame(timestamp, session) {
  if (session !== qrScanSession || !qrCameraStream) return;

  try {
    if (timestamp - qrLastScanAt >= 150 && qrVideo.readyState >= 2 && qrVideo.videoWidth > 0 && qrVideo.videoHeight > 0) {
      qrLastScanAt = timestamp;
      qrCanvas.width = qrVideo.videoWidth;
      qrCanvas.height = qrVideo.videoHeight;
      qrContext.drawImage(qrVideo, 0, 0, qrCanvas.width, qrCanvas.height);
      const image = qrContext.getImageData(0, 0, qrCanvas.width, qrCanvas.height);
      const result = window.jsQR(image.data, qrCanvas.width, qrCanvas.height, { inversionAttempts: "dontInvert" });

      if (result) {
        if (!isSyncUrl(result.data)) {
          showQrScanMessage("This QR code is not a Roster sync link. Keep scanning or paste the sync link instead.", true);
        } else {
          let incoming;
          try {
            incoming = extractPayload(result.data);
          } catch {
            showQrScanMessage("This QR code does not contain valid sync data. Keep scanning or paste the sync link instead.", true);
          }
          if (incoming) {
            stopQrScanner();
            try {
              const summary = mergeSyncPayload(incoming);
              refreshSyncShare();
              showSyncResult(summary);
              showQrScanMessage("Sync link scanned and merged.", false);
              return;
            } catch (error) {
              console.error("Could not merge the scanned sync link.", error);
              showToast(error.message || "Could not merge the scanned sync link.", true);
              showQrScanMessage("Could not merge the scanned QR code. Paste the sync link instead.", true);
              return;
            }
          }
        }
      }
    }
  } catch (error) {
    console.error("Could not scan a QR code.", error);
    stopQrScanner();
    showQrScanMessage("Unable to scan with this camera. Paste the sync link instead.", true);
    return;
  }

  if (session === qrScanSession && qrCameraStream) {
    qrAnimationFrame = requestAnimationFrame((nextTimestamp) => scanQrFrame(nextTimestamp, session));
  }
}

scanQrButton.addEventListener("click", async () => {
  const session = ++qrScanSession;
  qrLastScanAt = 0;
  qrContext = qrCanvas.getContext("2d", { willReadFrequently: true });
  qrScanner.hidden = false;
  qrViewfinder.hidden = false;
  qrScanStatus.hidden = true;
  qrScanStatus.classList.remove("error");
  scanQrButton.disabled = true;
  captureFrameButton.hidden = true;
  stopCameraButton.hidden = false;

  if (!qrContext || typeof window.jsQR !== "function") {
    showQrScanMessage("QR scanning is unavailable. Paste the sync link instead.", true);
    return;
  }

  try {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      throw new Error("Camera access is unavailable in this browser.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    if (session !== qrScanSession) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    qrCameraStream = stream;
    qrVideo.srcObject = stream;
    await qrVideo.play();
    showQrScanMessage("Scanning... hold QR steady", false);
    qrAnimationFrame = requestAnimationFrame((timestamp) => scanQrFrame(timestamp, session));
  } catch (error) {
    if (session !== qrScanSession) return;
    console.error("Could not start the QR scanner camera.", error);
    stopQrScanner();
    showQrScanMessage("Camera unavailable or permission denied. Paste the sync link instead.", true);
  }
});

captureFrameButton.addEventListener("click", () => {
  if (!qrCameraStream || qrVideo.videoWidth === 0 || qrVideo.videoHeight === 0) {
    showQrScanMessage("Camera is not ready yet. Wait for the viewfinder, then try again.", true);
    return;
  }
  try {
    qrCanvas.width = qrVideo.videoWidth;
    qrCanvas.height = qrVideo.videoHeight;
    qrContext.drawImage(qrVideo, 0, 0, qrCanvas.width, qrCanvas.height);
    const image = qrContext.getImageData(0, 0, qrCanvas.width, qrCanvas.height);
    const result = window.jsQR(image.data, qrCanvas.width, qrCanvas.height, { inversionAttempts: "attemptBoth" });
    if (!result) {
      showQrScanMessage("No QR code found in frame — move closer or adjust lighting and try again", true);
      return;
    }

    document.querySelector("#import-link").value = result.data;
    stopQrScanner();
    showQrScanMessage("QR captured into link box — tap Merge to import", false);
  } catch (error) {
    console.error("Could not capture and decode a QR frame.", error);
    showQrScanMessage("Could not capture this frame. Keep the camera open and try again.", true);
  }
});

stopCameraButton.addEventListener("click", stopQrScanner);

uploadQrImageButton.addEventListener("click", () => {
  if (!qrScanner.hidden) stopQrScanner();
  qrImageInput.click();
});

qrImageInput.addEventListener("change", async () => {
  const file = qrImageInput.files[0];
  if (!file) return;

  qrScanner.hidden = false;
  qrScanStatus.hidden = true;
  try {
    const image = await loadQrImage(file);
    qrContext = qrCanvas.getContext("2d", { willReadFrequently: true });
    if (!qrContext || typeof window.jsQR !== "function") {
      throw new Error("QR image decoding is unavailable.");
    }
    qrCanvas.width = image.naturalWidth;
    qrCanvas.height = image.naturalHeight;
    qrContext.drawImage(image, 0, 0, qrCanvas.width, qrCanvas.height);
    const imageData = qrContext.getImageData(0, 0, qrCanvas.width, qrCanvas.height);
    const result = window.jsQR(imageData.data, qrCanvas.width, qrCanvas.height, { inversionAttempts: "attemptBoth" });
    if (!result) {
      showQrScanMessage("No QR code found in uploaded image. Try another image or paste the sync link instead.", true);
      return;
    }

    document.querySelector("#import-link").value = result.data;
    showQrScanMessage("QR captured into link box — tap Merge to import", false);
  } catch (error) {
    console.error("Could not decode the uploaded QR image.", error);
    showQrScanMessage("Could not read that image. Choose another image or paste the sync link instead.", true);
  } finally {
    qrImageInput.value = "";
  }
});

function checkIncomingHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has("data")) return;

  try {
    const summary = mergeSyncPayload(extractPayload(location.href));
    showView("sync");
    showSyncResult(summary);
  } catch (error) {
    console.error("Could not process the incoming sync link.", error);
    showView("sync");
    showToast(error.message || "Could not read the sync data.", true);
  }
}

const today = new Date();
const todayISO = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
document.querySelector('[name="date"]').value = todayISO;
renderAll();
window.addEventListener("DOMContentLoaded", checkIncomingHash, { once: true });
window.addEventListener("hashchange", checkIncomingHash);

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  navigator.serviceWorker.register("./service-worker.js").catch((error) => {
    console.error("Service worker registration failed.", error);
    showToast("Offline caching could not be enabled.", true);
  });
}
