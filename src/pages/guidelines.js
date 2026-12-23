import { initChrome } from "/src/lib/chrome.js";

if (typeof document !== "undefined") {
  initChrome({ mode: "auto", currentPage: "guidelines.html" });
}
