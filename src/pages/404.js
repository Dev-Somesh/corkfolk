import { initChrome } from "/src/lib/chrome.js";

if (typeof document !== "undefined") {
  document.getElementById("notFoundBackBtn")?.addEventListener("click", () => {
    if (window.history.length > 1) window.history.back();
    else window.location.assign("/index.html");
  });

  initChrome({ mode: "auto", currentPage: "404.html" }).then((me) => {
    const homeLink = document.getElementById("notFoundHomeLink");
    if (homeLink && me?.user) {
      homeLink.href = "/workspace.html";
      homeLink.textContent = "Go to my boards";
    }
  });
}
