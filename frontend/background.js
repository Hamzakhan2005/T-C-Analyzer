// background.js — service worker

const API_BASE = "http://localhost:8000";
const API_KEY = "dev-key";

// ── Badge management ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.type === "PAGE_IS_TC") {
    chrome.action.setBadgeText({ text: "TC", tabId: sender.tab.id });
    chrome.action.setBadgeBackgroundColor({
      color: "#1D9E75",
      tabId: sender.tab.id,
    });
  }

  if (message.type === "ANALYZE_REQUEST") {
    handleAnalysis(message, sender);
  }
});

// ── API call ──────────────────────────────────────────────────────────────────

async function handleAnalysis(message, sender) {
  const tabId = message.tabId || sender?.tab?.id;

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
  }
}
