// background.js — service worker with reliable auto-analyze

const API_BASE = "http://localhost:8000";
const API_KEY = "dev-key";

const TC_URL_PATTERNS = [
  "terms",
  "privacy",
  "legal",
  "tos",
  "eula",
  "policy",
  "conditions",
  "agreement",
  "license",
];

// ── Auto-detect on page load ──────────────────────────────────────
// This is the reliable trigger — fires when any tab finishes loading

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // only act when page is fully loaded
  if (changeInfo.status !== "complete") return;
  if (!tab.url || !tab.url.startsWith("http")) return;

  console.log("Tab updated:", tab.url); // ← add this

  const url = tab.url.toLowerCase();
  const isTC = TC_URL_PATTERNS.some((p) => url.includes(p));

  console.log("Is TC page:", isTC); // ← add this
  if (!isTC) return;

  // set TC badge
  chrome.action.setBadgeText({ text: "TC", tabId });
  chrome.action.setBadgeBackgroundColor({ color: "#1D9E75", tabId });

  // skip if already have result or pending
  const existing = await chrome.storage.local.get(`result_${tab.url}`);
  if (existing[`result_${tab.url}`]) {
    // already analyzed — just set badge color from stored result
    const result = existing[`result_${tab.url}`];
    const colors = { HIGH: "#E24B4A", MEDIUM: "#EF9F27", LOW: "#1D9E75" };
    const level = result.risk_level;
    if (level) {
      chrome.action.setBadgeText({ text: level[0], tabId });
      chrome.action.setBadgeBackgroundColor({ color: colors[level], tabId });
    }
    setTimeout(
      () =>
        chrome.tabs.sendMessage(tabId, { type: "SHOW_RESULT", data: result }),
      1000
    );
    return;
  }

  const pending = await chrome.storage.local.get(`pending_${tabId}`);
  if (pending[`pending_${tabId}`]) return;

  // small delay to let content script fully initialize
  setTimeout(() => autoAnalyze(tabId, tab.url), 1500);
});

// ── Auto analyze ──────────────────────────────────────────────────

async function autoAnalyze(tabId, url) {
  try {
    await chrome.storage.local.set({ [`pending_${tabId}`]: true });
    chrome.action.setBadgeText({ text: "...", tabId });
    chrome.action.setBadgeBackgroundColor({ color: "#BA7517", tabId });

    // ask content script to extract text
    const extracted = await chrome.tabs.sendMessage(tabId, {
      type: "EXTRACT_TEXT",
    });
    console.log("Extracted:", extracted?.wordCount, "words");
    if (!extracted?.success || !extracted.text || extracted.wordCount < 50) {
      await chrome.storage.local.remove(`pending_${tabId}`);
      chrome.action.setBadgeText({ text: "TC", tabId });
      chrome.action.setBadgeBackgroundColor({ color: "#1D9E75", tabId });
      return;
    }

    // call API
    const response = await fetch(`${API_BASE}/analyze`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": API_KEY,
      },
      body: JSON.stringify({ url: extracted.url, text: extracted.text }),
    });

    const data = await response.json();
    if (!data.success) throw new Error(data.error || "Analysis failed");
    console.log("✅ Analysis done, sending SHOW_RESULT");
    // save result
    await chrome.storage.local.set({
      [`result_${url}`]: {
        ...data.data,
        timestamp: Date.now(),
      },
    });
    chrome.tabs.sendMessage(tabId, {
      type: "SHOW_RESULT",
      data: data.data,
    });
    // update badge with risk level
    const colors = { HIGH: "#E24B4A", MEDIUM: "#EF9F27", LOW: "#1D9E75" };
    const level = data.data.risk_level;
    chrome.action.setBadgeText({ text: level[0], tabId });
    chrome.action.setBadgeBackgroundColor({ color: colors[level], tabId });
  } catch (err) {
    console.log("Auto-analyze error:", err.message);
    await chrome.storage.local.set({ [`error_${tabId}`]: err.message });
    chrome.action.setBadgeText({ text: "!", tabId });
    chrome.action.setBadgeBackgroundColor({ color: "#E24B4A", tabId });
  } finally {
    await chrome.storage.local.remove(`pending_${tabId}`);
  }
}

// ── Manual analyze (from popup) ───────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.type === "ANALYZE_REQUEST") {
    const tabId = message.tabId || sender?.tab?.id;
    handleManualAnalysis(message, tabId);
  }
});

async function handleManualAnalysis(message, tabId) {
  try {
    chrome.action.setBadgeText({ text: "...", tabId });
    chrome.action.setBadgeBackgroundColor({ color: "#BA7517", tabId });

    const response = await fetch(`${API_BASE}/analyze`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": API_KEY,
      },
      body: JSON.stringify({ url: message.url, text: message.text }),
    });

    const data = await response.json();
    if (!data.success) throw new Error(data.error || "Analysis failed");

    await chrome.storage.local.set({
      [`result_${message.url}`]: {
        ...data.data,
        timestamp: Date.now(),
      },
    });

    const colors = { HIGH: "#E24B4A", MEDIUM: "#EF9F27", LOW: "#1D9E75" };
    const level = data.data.risk_level;
    chrome.action.setBadgeText({ text: level[0], tabId });
    chrome.action.setBadgeBackgroundColor({ color: colors[level], tabId });
  } catch (err) {
    await chrome.storage.local.set({ [`error_${tabId}`]: err.message });
    chrome.action.setBadgeText({ text: "!", tabId });
    chrome.action.setBadgeBackgroundColor({ color: "#E24B4A", tabId });
  } finally {
    await chrome.storage.local.remove(`pending_${tabId}`);
  }
}
