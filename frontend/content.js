// content.js — runs on every page at document_idle
// Detects T&C pages, extracts clean text, responds to popup requests

const TC_KEYWORDS = [
  "terms of service",
  "terms and conditions",
  "terms of use",
  "privacy policy",
  "user agreement",
  "end user license",
  "terms & conditions",
  "legal agreement",
  "cookie policy",
  "acceptable use",
  "service agreement",
];

const NOISE_SELECTORS = [
  "header",
  "footer",
  "nav",
  "aside",
  ".cookie-banner",
  ".navbar",
  ".sidebar",
  ".advertisement",
  "#cookie-notice",
  "script",
  "style",
  "noscript",
  "[aria-hidden='true']",
];

const TC_SELECTORS = [
  // semantic containers most sites use
  "main",
  "article",
  "[role='main']",
  ".terms",
  ".privacy",
  ".legal",
  ".policy",
  "#terms",
  "#privacy",
  "#legal",
  "#policy",
  ".terms-content",
  ".privacy-content",
  ".legal-content",
  ".tos-content",
  ".terms-of-service",
  ".privacy-policy",
];

// ── 1. Detection ─────────────────────────────────────────────────────────────

function isTCPage() {
  const signals = [];

  // check page title
  const title = document.title.toLowerCase();
  if (TC_KEYWORDS.some((kw) => title.includes(kw))) signals.push("title");

  // check URL
  const url = window.location.href.toLowerCase();
  const urlPatterns = [
    "terms",
    "privacy",
    "legal",
    "tos",
    "eula",
    "policy",
    "conditions",
  ];
  if (urlPatterns.some((p) => url.includes(p))) signals.push("url");

  // check h1/h2 headings
  const headings = Array.from(document.querySelectorAll("h1, h2")).map((h) =>
    h.textContent.toLowerCase().trim()
  );
  if (headings.some((h) => TC_KEYWORDS.some((kw) => h.includes(kw))))
    signals.push("heading");

  // check meta description
  const metaDesc = document.querySelector('meta[name="description"]');
  if (
    metaDesc &&
    TC_KEYWORDS.some((kw) => metaDesc.content.toLowerCase().includes(kw))
  ) {
    signals.push("meta");
  }

  return {
    isTC: signals.length >= 1,
    confidence: signals.length, // 1=possible, 2=likely, 3+=certain
    signals,
  };
}

// ── 2. Extraction ─────────────────────────────────────────────────────────────

function removeNoise(clone) {
  NOISE_SELECTORS.forEach((sel) => {
    clone.querySelectorAll(sel).forEach((el) => el.remove());
  });
  return clone;
}

function extractFromTCContainer() {
  for (const selector of TC_SELECTORS) {
    const el = document.querySelector(selector);
    if (el && el.innerText.trim().length > 500) {
      const clone = el.cloneNode(true);
      removeNoise(clone);
      return clone.innerText.trim();
    }
  }
  return null;
}

function extractFromFullPage() {
  const clone = document.body.cloneNode(true);
  removeNoise(clone);
  return clone.innerText.trim();
}

function cleanText(raw) {
  return raw
    .replace(/\t/g, " ") // tabs → spaces
    .replace(/ {3,}/g, "  ") // collapse excess spaces
    .replace(/\n{4,}/g, "\n\n\n") // collapse excess blank lines
    .replace(/[^\x20-\x7E\n]/g, "") // strip non-ASCII junk
    .trim();
}

function truncate(text, maxChars = 80000) {
  if (text.length <= maxChars) return text;
  // cut at a paragraph boundary near the limit
  const cutoff = text.lastIndexOf("\n\n", maxChars);
  return cutoff > maxChars * 0.7
    ? text.slice(0, cutoff) + "\n\n[Content truncated for analysis]"
    : text.slice(0, maxChars) + "\n\n[Content truncated for analysis]";
}

function extractText() {
  // try targeted extraction first
  let text = extractFromTCContainer();

  // fall back to full page minus noise
  if (!text || text.length < 500) {
    text = extractFromFullPage();
  }

  return truncate(cleanText(text));
}

// ── 3. Message listener (popup talks to this) ─────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "CHECK_PAGE") {
    const detection = isTCPage();
    sendResponse({ detection });
    return true;
  }

  if (message.type === "EXTRACT_TEXT") {
    try {
      const detection = isTCPage();
      const text = extractText();
      const wordCount = text.split(/\s+/).filter(Boolean).length;

      sendResponse({
        success: true,
        text,
        wordCount,
        url: window.location.href,
        title: document.title,
        detection,
      });
    } catch (err) {
      sendResponse({ success: false, error: err.message });
    }
    return true; // keep channel open for async
  }
});

// ── 4. Auto-detect and badge the extension icon ───────────────────────────────

(function autoDetect() {
  const detection = isTCPage();
  if (detection.isTC) {
    chrome.runtime.sendMessage({
      type: "PAGE_IS_TC",
      confidence: detection.confidence,
      url: window.location.href,
    });
  }
})();

// ── Auto-show result banner injected into the page ────────────────

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "SHOW_RESULT") {
    showBanner(message.data);
  }
});

function showBanner(data) {
  // remove existing banner if any
  const existing = document.getElementById("tc-analyzer-banner");
  if (existing) existing.remove();

  const EMOJI = { HIGH: "🔴", MEDIUM: "🟡", LOW: "🟢" };
  const LABEL = { HIGH: "High Risk", MEDIUM: "Medium Risk", LOW: "Low Risk" };
  const COLOR = { HIGH: "#ef4444", MEDIUM: "#f59e0b", LOW: "#22c55e" };
  const BG = { HIGH: "#2d1515", MEDIUM: "#2d2010", LOW: "#0d2318" };
  const BORDER = { HIGH: "#7f1d1d", MEDIUM: "#78350f", LOW: "#14532d" };

  const level = data.risk_level;

  const banner = document.createElement("div");
  banner.id = "tc-analyzer-banner";
  banner.innerHTML = `
    <div id="tc-banner-inner">
      <div id="tc-banner-header">
        <span id="tc-banner-logo">TC Analyzer</span>
        <span id="tc-banner-badge">${EMOJI[level]} ${LABEL[level]}</span>
        <button id="tc-banner-close">✕</button>
      </div>
      <div id="tc-banner-trust">
        Trust Score: <strong>${data.trust_score ?? "--"}/100</strong>
        &nbsp;·&nbsp;
        <span id="tc-banner-agents">
          💰${data.agent_scores?.financial ?? "--"}
          🔒${data.agent_scores?.privacy ?? "--"}
          ⚖️${data.agent_scores?.legal ?? "--"}
          📋${data.agent_scores?.compliance ?? "--"}
        </span>
      </div>
      <ul id="tc-banner-summary">
        ${(data.summary || []).map((s) => `<li>${s}</li>`).join("")}
      </ul>
      <div id="tc-banner-rec">${data.recommendation || ""}</div>
    </div>
  `;

  // styles — injected inline so no CSS file needed
  const style = document.createElement("style");
  style.textContent = `
    #tc-analyzer-banner {
      position: fixed;
      bottom: 20px;
      right: 20px;
      width: 340px;
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      animation: tc-slide-in .35s cubic-bezier(.4,0,.2,1);
    }
    @keyframes tc-slide-in {
      from { opacity:0; transform: translateY(20px); }
      to   { opacity:1; transform: translateY(0); }
    }
    #tc-banner-inner {
      background: #0d1320;
      border: 1px solid ${BORDER[level]};
      border-radius: 12px;
      padding: 12px 14px;
      box-shadow: 0 8px 32px rgba(0,0,0,.5), 0 0 0 1px ${BORDER[level]};
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    #tc-banner-header {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    #tc-banner-logo {
      font-size: 10px;
      font-weight: 700;
      color: #3b82f6;
      font-family: monospace;
      letter-spacing: .05em;
      flex-shrink: 0;
    }
    #tc-banner-badge {
      font-size: 12px;
      font-weight: 700;
      color: ${COLOR[level]};
      background: ${BG[level]};
      border: 1px solid ${BORDER[level]};
      padding: 2px 8px;
      border-radius: 6px;
      flex: 1;
    }
    #tc-banner-close {
      background: none;
      border: none;
      color: #4a5c7a;
      cursor: pointer;
      font-size: 12px;
      padding: 2px 4px;
      border-radius: 4px;
      flex-shrink: 0;
    }
    #tc-banner-close:hover { color: #e2eaf6; background: #1c2840; }
    #tc-banner-trust {
      font-size: 11px;
      color: #8a9bbf;
      font-family: monospace;
    }
    #tc-banner-trust strong { color: ${COLOR[level]}; }
    #tc-banner-summary {
      list-style: none;
      padding: 0; margin: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    #tc-banner-summary li {
      font-size: 11px;
      color: #8a9bbf;
      padding-left: 12px;
      position: relative;
      line-height: 1.4;
    }
    #tc-banner-summary li::before {
      content: "→";
      position: absolute;
      left: 0;
      color: #3b82f6;
      font-size: 9px;
    }
    #tc-banner-rec {
      font-size: 11px;
      color: ${COLOR[level]};
      background: ${BG[level]};
      border-radius: 6px;
      padding: 6px 9px;
      line-height: 1.4;
    }
  `;

  document.head.appendChild(style);
  document.body.appendChild(banner);

  // close button
  document.getElementById("tc-banner-close").addEventListener("click", () => {
    banner.style.animation = "none";
    banner.style.opacity = "0";
    banner.style.transform = "translateY(20px)";
    banner.style.transition = "all .2s ease";
    setTimeout(() => banner.remove(), 200);
  });

  // auto-dismiss after 12 seconds
  setTimeout(() => {
    if (document.getElementById("tc-analyzer-banner")) {
      document.getElementById("tc-banner-close").click();
    }
  }, 12000);
}
