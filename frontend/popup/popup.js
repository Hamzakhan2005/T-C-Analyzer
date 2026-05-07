// popup.js — fixed version using storage polling instead of runtime messages

const views = {
  idle: document.getElementById("view-idle"),
  loading: document.getElementById("view-loading"),
  result: document.getElementById("view-result"),
  error: document.getElementById("view-error"),
};
const statusDot = document.getElementById("status-dot");
const idleMsg = document.getElementById("idle-msg");
const btnAnalyze = document.getElementById("btn-analyze");
const btnReanalyze = document.getElementById("btn-reanalyze");
const btnRetry = document.getElementById("btn-retry");
const riskBadge = document.getElementById("risk-badge");
const summaryList = document.getElementById("summary-list");
const flagsSection = document.getElementById("flags-section");
const flagsList = document.getElementById("flags-list");
const errorText = document.getElementById("error-text");

let pollInterval = null;

function showView(name) {
  Object.values(views).forEach((v) => v.classList.add("hidden"));
  views[name].classList.remove("hidden");
}

function setDot(state) {
  statusDot.className =
    "dot " +
    ({
      idle: "dot-gray",
      tc: "dot-green",
      loading: "dot-yellow",
      error: "dot-red",
    }[state] || "dot-gray");
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// ── Init ──────────────────────────────────────────────────────────────────────
async function init() {
  const tab = await getActiveTab();

  // clear any stale pending flags from previous sessions
  await chrome.storage.local.remove(`pending_${tab.id}`);
  await chrome.storage.local.remove(`error_${tab.id}`);

  // check chrome.storage for an existing result for this tab's URL
  const stored = await chrome.storage.local.get(`result_${tab.url}`);
  const existing = stored[`result_${tab.url}`];
  if (existing) {
    renderResult(existing, true);
    return;
  }

  // ask content script to detect the page
  try {
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: "CHECK_PAGE",
    });
    if (response?.detection?.isTC) {
      setDot("tc");
      idleMsg.textContent = "T&C page detected — ready to analyze.";
      btnAnalyze.disabled = false;
    } else {
      setDot("idle");
      idleMsg.textContent = "No Terms & Conditions detected on this page.";
      btnAnalyze.disabled = true;
    }
  } catch {
    setDot("idle");
    idleMsg.textContent = "Cannot analyze this page.";
  }

  showView("idle");
}
// ── Start analysis ────────────────────────────────────────────────────────────
btnAnalyze.addEventListener("click", startAnalysis);
btnReanalyze.addEventListener("click", startAnalysis);
btnRetry.addEventListener("click", startAnalysis);

async function startAnalysis() {
  const tab = await getActiveTab();

  // clear old result for this URL
  await chrome.storage.local.remove(`result_${tab.url}`);

  showView("loading");
  setDot("loading");

  try {
    const extracted = await chrome.tabs.sendMessage(tab.id, {
      type: "EXTRACT_TEXT",
    });
    if (!extracted?.success)
      throw new Error(extracted?.error || "Failed to extract text");
    if (extracted.wordCount < 50)
      throw new Error("Not enough text found on this page.");

    // mark as pending so reopening popup shows loading
    await chrome.storage.local.set({ [`pending_${tab.id}`]: true });

    // send to background
    chrome.runtime.sendMessage({
      type: "ANALYZE_REQUEST",
      url: extracted.url,
      text: extracted.text,
      tabId: tab.id, // pass tabId so background can clear pending
    });

    // start polling storage for result
    startPolling(tab);
  } catch (err) {
    showError(err.message);
  }
}

// ── Poll chrome.storage for result ───────────────────────────────────────────
function startPolling(tab) {
  if (pollInterval) clearInterval(pollInterval);

  let attempts = 0;
  const MAX_ATTEMPTS = 60; // 60 x 1s = 60 second timeout

  pollInterval = setInterval(async () => {
    attempts++;

    // check for result
    const stored = await chrome.storage.local.get(`result_${tab.url}`);
    const result = stored[`result_${tab.url}`];

    if (result) {
      clearInterval(pollInterval);
      await chrome.storage.local.remove(`pending_${tab.id}`);
      renderResult(result, false);
      return;
    }

    // check for error
    const errStored = await chrome.storage.local.get(`error_${tab.id}`);
    const err = errStored[`error_${tab.id}`];
    if (err) {
      clearInterval(pollInterval);
      await chrome.storage.local.remove(`pending_${tab.id}`);
      await chrome.storage.local.remove(`error_${tab.id}`);
      showError(err);
      return;
    }

    // timeout
    if (attempts >= MAX_ATTEMPTS) {
      clearInterval(pollInterval);
      await chrome.storage.local.remove(`pending_${tab.id}`);
      showError("Analysis timed out. Please try again.");
    }
  }, 1000);
}

// ── Render result ─────────────────────────────────────────────────────────────
function renderResult(data, fromCache) {
  const EMOJI = { HIGH: "🔴", MEDIUM: "🟡", LOW: "🟢" };
  const LABEL = { HIGH: "High Risk", MEDIUM: "Medium Risk", LOW: "Low Risk" };

  riskBadge.textContent = `${EMOJI[data.risk_level]}  ${
    LABEL[data.risk_level]
  }`;
  riskBadge.className = `risk-badge risk-${data.risk_level}`;

  summaryList.innerHTML = "";
  (data.summary || []).forEach((point) => {
    const li = document.createElement("li");
    li.textContent = point;
    summaryList.appendChild(li);
  });

  const existingPill = document.querySelector(".cached-pill");
  if (existingPill) existingPill.remove();
  if (fromCache) {
    const pill = document.createElement("p");
    pill.className = "cached-pill";
    pill.textContent = "⚡ Cached result";
    summaryList.after(pill);
  }

  flagsList.innerHTML = "";
  const flags = data.flags || [];
  if (flags.length > 0) {
    flagsSection.classList.remove("hidden");
    flags.forEach((flag) => {
      const card = document.createElement("div");
      card.className = "flag-card";
      card.innerHTML = `
        <div class="flag-header">
          <span class="flag-type flag-${
            flag.severity
          }">${flag.risk_type.replace(/_/g, " ")}</span>
        </div>
        <div class="flag-clause">"${flag.clause}"</div>
        <div class="flag-explanation">${flag.explanation}</div>
      `;
      flagsList.appendChild(card);
    });
  } else {
    flagsSection.classList.add("hidden");
  }

  setDot("tc");
  showView("result");
}

function showError(msg) {
  errorText.textContent = msg || "Something went wrong. Please try again.";
  setDot("error");
  showView("error");
}

init();
