// content.js — runs on every page at document_idle
// Detects T&C pages, extracts clean text, responds to popup requests

const TC_KEYWORDS = [
    "terms of service", "terms and conditions", "terms of use",
    "privacy policy", "user agreement", "end user license",
    "terms & conditions", "legal agreement", "cookie policy",
    "acceptable use", "service agreement"
  ];
  
  const NOISE_SELECTORS = [
    "header", "footer", "nav", "aside", ".cookie-banner",
    ".navbar", ".sidebar", ".advertisement", "#cookie-notice",
    "script", "style", "noscript", "[aria-hidden='true']"
  ];
  
  const TC_SELECTORS = [
    // semantic containers most sites use
    "main", "article", "[role='main']",
    ".terms", ".privacy", ".legal", ".policy",
    "#terms", "#privacy", "#legal", "#policy",
    ".terms-content", ".privacy-content", ".legal-content",
    ".tos-content", ".terms-of-service", ".privacy-policy"
  ];
  
  // ── 1. Detection ─────────────────────────────────────────────────────────────
  
  function isTCPage() {
    const signals = [];
  
    // check page title
    const title = document.title.toLowerCase();
    if (TC_KEYWORDS.some(kw => title.includes(kw))) signals.push("title");
  
    // check URL
    const url = window.location.href.toLowerCase();
    const urlPatterns = ["terms", "privacy", "legal", "tos", "eula", "policy", "conditions"];
    if (urlPatterns.some(p => url.includes(p))) signals.push("url");
  
    // check h1/h2 headings
    const headings = Array.from(document.querySelectorAll("h1, h2"))
      .map(h => h.textContent.toLowerCase().trim());
    if (headings.some(h => TC_KEYWORDS.some(kw => h.includes(kw)))) signals.push("heading");
  
    // check meta description
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc && TC_KEYWORDS.some(kw => metaDesc.content.toLowerCase().includes(kw))) {
      signals.push("meta");
    }
  
    return {
      isTC: signals.length >= 1,
      confidence: signals.length,    // 1=possible, 2=likely, 3+=certain
      signals
    };
  }
  
  // ── 2. Extraction ─────────────────────────────────────────────────────────────
  
  function removeNoise(clone) {
    NOISE_SELECTORS.forEach(sel => {
      clone.querySelectorAll(sel).forEach(el => el.remove());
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
      .replace(/\t/g, " ")                    // tabs → spaces
      .replace(/ {3,}/g, "  ")               // collapse excess spaces
      .replace(/\n{4,}/g, "\n\n\n")          // collapse excess blank lines
      .replace(/[^\x20-\x7E\n]/g, "")        // strip non-ASCII junk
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
          detection
        });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
      return true;  // keep channel open for async
    }
  });
  
  // ── 4. Auto-detect and badge the extension icon ───────────────────────────────
  
  (function autoDetect() {
    const detection = isTCPage();
    if (detection.isTC) {
      chrome.runtime.sendMessage({
        type: "PAGE_IS_TC",
        confidence: detection.confidence,
        url: window.location.href
      });
    }
  })();