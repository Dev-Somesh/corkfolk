import { initChrome } from "/src/lib/chrome.js";

if (typeof document !== "undefined") {
  initChrome({ mode: "auto", currentPage: "404.html" }).then((me) => {
    const homeLink = document.getElementById("notFoundHomeLink");
    if (homeLink && me?.user) {
      homeLink.href = "/workspace.html";
      homeLink.textContent = "Go to workspace";
    }
  });
}
