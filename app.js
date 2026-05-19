const state = {
  files: [],
  results: [],
  running: false
};

const pdfInput = document.querySelector("#pdfInput");
const dropZone = document.querySelector("#dropZone");
const fileList = document.querySelector("#fileList");
const fileCount = document.querySelector("#fileCount");
const resultCount = document.querySelector("#resultCount");
const resultsBody = document.querySelector("#resultsBody");
const apiKeyInput = document.querySelector("#apiKeyInput");
const modelInput = document.querySelector("#modelInput");
const activeColorFallback = document.querySelector("#activeColorFallback");
const orientationFallback = document.querySelector("#orientationFallback");
const analyzeButton = document.querySelector("#analyzeButton");
const statusBox = document.querySelector("#status");
const copyFenButton = document.querySelector("#copyFenButton");
const downloadCsvButton = document.querySelector("#downloadCsvButton");
const downloadJsonButton = document.querySelector("#downloadJsonButton");

const keyStorageName = "pdf-chess-fen-api-key";
const storedKey = sessionStorage.getItem(keyStorageName);
if (storedKey) {
  apiKeyInput.value = storedKey;
}

function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB"];
  let size = bytes;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function setStatus(message, kind = "") {
  statusBox.textContent = message;
  statusBox.className = `status ${kind}`.trim();
}

function updateButtons() {
  const hasFiles = state.files.length > 0;
  const hasResults = state.results.length > 0;
  analyzeButton.disabled = state.running || !hasFiles;
  copyFenButton.disabled = !hasResults;
  downloadCsvButton.disabled = !hasResults;
  downloadJsonButton.disabled = !hasResults;
}

function renderFiles() {
  fileCount.textContent = `${state.files.length} ${state.files.length === 1 ? "file" : "files"}`;
  fileList.className = state.files.length ? "file-list" : "file-list empty";

  if (!state.files.length) {
    fileList.textContent = "No PDFs selected.";
    return;
  }

  fileList.innerHTML = "";
  for (const item of state.files) {
    const row = document.createElement("div");
    row.className = "file-item";

    const details = document.createElement("div");
    const name = document.createElement("div");
    name.className = "file-name";
    name.textContent = item.file.name;
    const meta = document.createElement("div");
    meta.className = "file-meta";
    meta.textContent = `${formatBytes(item.file.size)} · ${item.status}`;
    details.append(name, meta);

    const pill = document.createElement("span");
    pill.className = `pill ${item.status === "error" ? "error" : ""}`.trim();
    pill.textContent = item.status;

    row.append(details, pill);
    fileList.append(row);
  }
}

function renderResults() {
  resultCount.textContent = `${state.results.length} ${state.results.length === 1 ? "board" : "boards"}`;
  resultsBody.innerHTML = "";

  if (!state.results.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="6" class="muted-cell">Results will appear here.</td>';
    resultsBody.append(row);
    updateButtons();
    return;
  }

  for (const result of state.results) {
    const row = document.createElement("tr");
    const warnings = result.warnings?.length ? ` ${result.warnings.join("; ")}` : "";
    row.innerHTML = `
      <td>${escapeHtml(result.fileName)}</td>
      <td>${result.page ?? ""}</td>
      <td>${result.boardNumber ?? ""}</td>
      <td class="fen-cell">${escapeHtml(result.fen || "")}</td>
      <td>${escapeHtml(result.confidence || "")}</td>
      <td>${escapeHtml(`${result.orientation || ""}. ${result.evidence || ""}${warnings}`.trim())}</td>
    `;
    resultsBody.append(row);
  }
  updateButtons();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function addFiles(fileListValue) {
  const incoming = Array.from(fileListValue).filter((file) => {
    return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  });

  const existingKeys = new Set(state.files.map((item) => `${item.file.name}-${item.file.size}-${item.file.lastModified}`));
  for (const file of incoming) {
    const key = `${file.name}-${file.size}-${file.lastModified}`;
    if (!existingKeys.has(key)) {
      state.files.push({ file, status: "ready" });
      existingKeys.add(key);
    }
  }

  setStatus(state.files.length ? "Ready to analyze." : "Choose at least one PDF.", state.files.length ? "" : "error");
  renderFiles();
  updateButtons();
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

async function analyzeFile(item, index, total) {
  item.status = "reading";
  renderFiles();
  const fileData = await readAsDataUrl(item.file);

  item.status = "analyzing";
  renderFiles();
  setStatus(`Analyzing ${item.file.name} (${index + 1} of ${total})...`);

  const response = await fetch("/api/analyze", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      apiKey: apiKeyInput.value.trim(),
      model: modelInput.value.trim(),
      fileName: item.file.name,
      fileData,
      options: {
        activeColorFallback: activeColorFallback.value,
        orientationFallback: orientationFallback.value
      }
    })
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || `Analysis failed for ${item.file.name}.`);
  }

  const boards = Array.isArray(body.boards) ? body.boards : [];
  for (const board of boards) {
    state.results.push({
      fileName: item.file.name,
      ...board
    });
  }

  item.status = boards.length ? `${boards.length} found` : "none found";
  renderFiles();
  renderResults();
}

async function analyzeAll() {
  const apiKey = apiKeyInput.value.trim();
  const model = modelInput.value.trim();
  if (!apiKey) {
    setStatus("Enter an OpenAI API key first.", "error");
    return;
  }
  if (!model) {
    setStatus("Choose a model first.", "error");
    return;
  }

  sessionStorage.setItem(keyStorageName, apiKey);
  state.running = true;
  state.results = [];
  state.files = state.files.map((item) => ({ ...item, status: "ready" }));
  renderResults();
  renderFiles();
  updateButtons();

  try {
    for (let index = 0; index < state.files.length; index += 1) {
      const item = state.files[index];
      try {
        await analyzeFile(item, index, state.files.length);
      } catch (error) {
        item.status = "error";
        item.error = error.message;
        renderFiles();
        setStatus(error.message, "error");
      }
    }

    const failures = state.files.filter((item) => item.status === "error").length;
    if (failures) {
      setStatus(`Done with ${failures} failed ${failures === 1 ? "file" : "files"}.`, "error");
    } else {
      setStatus(`Done. Extracted ${state.results.length} ${state.results.length === 1 ? "FEN" : "FENs"}.`, "success");
    }
  } finally {
    state.running = false;
    updateButtons();
  }
}

function rowsForExport() {
  return state.results.map((item) => ({
    fileName: item.fileName,
    page: item.page ?? "",
    boardNumber: item.boardNumber ?? "",
    fen: item.fen || "",
    confidence: item.confidence || "",
    orientation: item.orientation || "",
    evidence: item.evidence || "",
    warnings: (item.warnings || []).join("; ")
  }));
}

function download(name, type, text) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function csvEscape(value) {
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

pdfInput.addEventListener("change", (event) => {
  addFiles(event.target.files);
  pdfInput.value = "";
});

for (const eventName of ["dragenter", "dragover"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add("dragging");
  });
}

for (const eventName of ["dragleave", "drop"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove("dragging");
  });
}

dropZone.addEventListener("drop", (event) => {
  addFiles(event.dataTransfer.files);
});

analyzeButton.addEventListener("click", analyzeAll);

copyFenButton.addEventListener("click", async () => {
  const text = state.results.map((item) => item.fen).filter(Boolean).join("\n");
  await navigator.clipboard.writeText(text);
  setStatus("Copied FEN list.", "success");
});

downloadCsvButton.addEventListener("click", () => {
  const rows = rowsForExport();
  const headers = Object.keys(rows[0] || {});
  const csv = [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => csvEscape(row[header])).join(","))
  ].join("\n");
  download("chess-fens.csv", "text/csv;charset=utf-8", csv);
});

downloadJsonButton.addEventListener("click", () => {
  download("chess-fens.json", "application/json;charset=utf-8", JSON.stringify(rowsForExport(), null, 2));
});

renderFiles();
renderResults();
updateButtons();
