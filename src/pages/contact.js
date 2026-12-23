import { initChrome } from "/src/lib/chrome.js";
import { esc } from "/src/lib/sanitize.js";

if (typeof document !== "undefined") {
  initChrome({ mode: "auto", currentPage: "contact.html" });

  const form = document.getElementById("contactForm");
  const banner = document.getElementById("contactBanner");

  form?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    const topic = document.getElementById("contactTopic")?.value || "General question";
    const email = document.getElementById("contactEmail")?.value?.trim() || "";
    const message = document.getElementById("contactMessage")?.value?.trim() || "";

    const subject = encodeURIComponent(`[Corkfolk] ${topic}`);
    const body = encodeURIComponent(`From: ${email}\n\n${message}`);
    const mailto = `mailto:corkfolk@someshbhardwaj.dev?subject=${subject}&body=${body}`;

    if (banner) {
      banner.className = "alert-banner info";
      banner.innerHTML =
        `<div><strong>Opening your email app.</strong> A person reads every message. ` +
        `If nothing opened, email <a href="${esc(mailto)}">corkfolk@someshbhardwaj.dev</a> directly.</div>`;
      banner.hidden = false;
    }
    window.location.href = mailto;
  });
}
