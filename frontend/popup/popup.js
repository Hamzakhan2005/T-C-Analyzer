// popup.js — T&C Risk Analyzer v2 — Multi-Agent Dashboard

const views = {
  idle: document.getElementById("view-idle"),
  loading: document.getElementById("view-loading"),
  result: document.getElementById("view-result"),
  error: document.getElementById("view-error"),
};

const statusPill = document.getElementById("status-pill");
const statusLabel = document.getElementById("status-label");
const idleMsg = document.getElementById("idle-msg");
const btnAnalyze = document.getElementById("btn-analyze");
const btnReanalyze = document.getElementById("btn-reanalyze");
const btnRetry = document.getElementById("btn-retry");

let pollInterval = null;

// ── Helpers ───────────────────────────────────────────────────────

function showView(name) {
  Object.values(views).forEach((v) => v.classList.add("hidden"));
  views[name].classList.remove("hidden");
}

function setStatus(state) {
  const states = {
    idle: { cls: "status-idle", label: "Idle" },
    tc: { cls: "status-tc", label: "TC Detected" },
    loading: { cls: "status-loading", label: "Analyzing" },
    error: { cls: "status-error", label: "Error" },
  };
  const s = states[state] || states.idle;
  statusPill.className = "status-pill " + s.cls;
  statusLabel.textContent = s.label;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function scoreColor(score) {
  if (score >= 70) return "var(--high)";
  if (score >= 40) return "var(--med)";
  return "var(--low)";
}

// ── Init ──────────────────────────────────────────────────────────

async function init() {
  const tab = await getActiveTab();

  // if result already exists — show it instantly
  const stored = await chrome.storage.local.get(`result_${tab.url}`);
  const existing = stored[`result_${tab.url}`];
  if (existing) {
    renderResult(existing, true);
    return;
  }

  // if auto-analysis is running in background — show loading and poll
  const pending = await chrome.storage.local.get(`pending_${tab.id}`);
  if (pending[`pending_${tab.id}`]) {
    showView("loading");
    setStatus("loading");
    animateAgentLoader();
    startPolling(tab);
    return;
  }

  // check if it's a TC page
  try {
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: "CHECK_PAGE",
    });
    if (response?.detection?.isTC) {
      setStatus("tc");
      idleMsg.textContent = "T&C page detected — analyzing automatically...";
      btnAnalyze.disabled = false;
    } else {
      setStatus("idle");
      idleMsg.textContent = "Navigate to a Terms & Conditions page to begin.";
      btnAnalyze.disabled = true;
    }
  } catch {
    setStatus("idle");
    idleMsg.textContent = "Cannot analyze this page.";
  }

  showView("idle");
}

// ── Analysis ──────────────────────────────────────────────────────

btnAnalyze.addEventListener("click", startAnalysis);
btnReanalyze.addEventListener("click", startAnalysis);
btnRetry.addEventListener("click", startAnalysis);

async function startAnalysis() {
  const tab = await getActiveTab();
  await chrome.storage.local.remove(`result_${tab.url}`);

  showView("loading");
  setStatus("loading");
  animateAgentLoader();

  try {
    const extracted = await chrome.tabs.sendMessage(tab.id, {
      type: "EXTRACT_TEXT",
    });
    if (!extracted?.success)
      throw new Error(extracted?.error || "Failed to extract text");
    if (extracted.wordCount < 50)
      throw new Error("Not enough text found on this page.");

    await chrome.storage.local.set({ [`pending_${tab.id}`]: true });

    chrome.runtime.sendMessage({
      type: "ANALYZE_REQUEST",
      url: extracted.url,
      text: extracted.text,
      tabId: tab.id,
    });

    startPolling(tab);
  } catch (err) {
    showError(err.message);
  }
}

// ── Agent loader animation ────────────────────────────────────────

function animateAgentLoader() {
  const agents = ["ag-financial", "ag-privacy", "ag-legal", "ag-compliance"];
  agents.forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.classList.remove("active", "done");
    }
  });

  let i = 0;
  const interval = setInterval(() => {
    if (i > 0) {
      const prev = document.getElementById(agents[i - 1]);
      if (prev) {
        prev.classList.remove("active");
        prev.classList.add("done");
      }
    }
    if (i < agents.length) {
      const curr = document.getElementById(agents[i]);
      if (curr) curr.classList.add("active");
      i++;
    } else {
      clearInterval(interval);
    }
  }, 1800);
}

// ── Poll storage ──────────────────────────────────────────────────

function startPolling(tab) {
  if (pollInterval) clearInterval(pollInterval);
  let attempts = 0;

  pollInterval = setInterval(async () => {
    attempts++;

    const stored = await chrome.storage.local.get(`result_${tab.url}`);
    const result = stored[`result_${tab.url}`];
    if (result) {
      clearInterval(pollInterval);
      await chrome.storage.local.remove(`pending_${tab.id}`);
      renderResult(result, false);
      return;
    }

    const errStored = await chrome.storage.local.get(`error_${tab.id}`);
    const err = errStored[`error_${tab.id}`];
    if (err) {
      clearInterval(pollInterval);
      await chrome.storage.local.remove(`pending_${tab.id}`);
      await chrome.storage.local.remove(`error_${tab.id}`);
      showError(err);
      return;
    }

    if (attempts >= 90) {
      clearInterval(pollInterval);
      await chrome.storage.local.remove(`pending_${tab.id}`);
      showError("Analysis timed out. Please try again.");
    }
  }, 1000);
}

// ── Render result ─────────────────────────────────────────────────

function renderResult(data, fromCache) {
  // ── Trust ring ──
  const trustScore = data.trust_score ?? 50;
  const trustEl = document.getElementById("trust-number");
  const arc = document.getElementById("trust-arc");
  const circumference = 213.6;

  trustEl.textContent = trustScore;
  trustEl.style.color = scoreColor(100 - trustScore);

  setTimeout(() => {
    const offset = circumference - (trustScore / 100) * circumference;
    arc.style.strokeDashoffset = offset;
    arc.style.stroke = scoreColor(100 - trustScore);
  }, 100);

  // ── Risk badge ──
  const badge = document.getElementById("risk-badge");
  const EMOJI = { HIGH: "🔴", MEDIUM: "🟡", LOW: "🟢" };
  const LABEL = { HIGH: "High Risk", MEDIUM: "Medium Risk", LOW: "Low Risk" };
  badge.textContent = `${EMOJI[data.risk_level]} ${LABEL[data.risk_level]}`;
  badge.className = `risk-badge risk-${data.risk_level}`;

  // ── Recommendation ──
  const rec = document.getElementById("recommendation-text");
  rec.textContent = data.recommendation || "";

  // ── Agent score bars ──
  const agents = ["financial", "privacy", "legal", "compliance"];
  agents.forEach((agent) => {
    const score = data.agent_scores?.[agent] ?? 0;
    const bar = document.getElementById(`bar-${agent}`);
    const val = document.getElementById(`val-${agent}`);
    if (bar) {
      bar.style.background = scoreColor(score);
      setTimeout(() => {
        bar.style.width = score + "%";
      }, 150);
    }
    if (val) {
      val.textContent = score;
      val.style.color = scoreColor(score);
    }
  });

  // ── Summary ──
  const summaryList = document.getElementById("summary-list");
  summaryList.innerHTML = "";
  (data.summary || []).forEach((point) => {
    const li = document.createElement("li");
    li.textContent = point;
    summaryList.appendChild(li);
  });

  // ── Major concerns ──
  const concernsSection = document.getElementById("concerns-section");
  const concernsList = document.getElementById("concerns-list");
  const concerns = data.major_concerns || [];
  if (concerns.length > 0) {
    concernsSection.classList.remove("hidden");
    concernsList.innerHTML = "";
    concerns.forEach((c) => {
      const div = document.createElement("div");
      div.className = "concern-item";
      div.textContent = c;
      concernsList.appendChild(div);
    });
  }

  // ── Flags ──
  const flagsSection = document.getElementById("flags-section");
  const flagsList = document.getElementById("flags-list");
  const flags = data.flags || [];
  if (flags.length > 0) {
    flagsSection.classList.remove("hidden");
    flagsList.innerHTML = "";
    flags.forEach((flag) => {
      const card = document.createElement("div");
      card.className = "flag-card";
      card.innerHTML = `
        <div class="flag-header">
          <span class="flag-type flag-${
            flag.severity
          }">${flag.risk_type.replace(/_/g, " ")}</span>
          <span class="flag-sev">${flag.severity}</span>
        </div>
        <div class="flag-clause">${flag.clause}</div>
        <div class="flag-explanation">${flag.explanation}</div>
      `;
      flagsList.appendChild(card);
    });
  }

  // ── Cached pill ──
  const cachedPill = document.getElementById("cached-pill");
  if (fromCache) cachedPill.classList.remove("hidden");
  else cachedPill.classList.add("hidden");

  setStatus("tc");
  showView("result");
}

// ── Error ─────────────────────────────────────────────────────────

function showError(msg) {
  document.getElementById("error-text").textContent =
    msg || "Something went wrong.";
  setStatus("error");
  showView("error");
}

// ── Boot ──────────────────────────────────────────────────────────
init();
