import { esc } from "/src/lib/sanitize.js";
import { initChrome } from "/src/lib/chrome.js";

function setBanner(el, type, html) {
  if (!el) return;
  el.className = `alert-banner ${type}`;
  el.innerHTML = html;
  el.hidden = false;
}

function init() {
  const params = new URLSearchParams(window.location.search || "");
  const boardSlug = (params.get("board") || "").trim();
  const storyId = (params.get("story") || "").trim();

  const boardInput = document.getElementById("tdBoardSlug");
  const storyInput = document.getElementById("tdStoryId");
  const form = document.getElementById("takedownForm");
  const banner = document.getElementById("takedownBanner");
  const submitBtn = document.getElementById("tdSubmitBtn");

  if (boardSlug && boardInput) boardInput.value = boardSlug;
  if (storyId && storyInput) storyInput.value = storyId;

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    banner.hidden = true;

    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Submitting...";

    const payload = {
      boardSlug: boardInput.value.trim(),
      ...(storyInput.value.trim() ? { storyId: storyInput.value.trim() } : {}),
      requestType: document.getElementById("tdRequestType").value,
      requesterEmail: document.getElementById("tdEmail").value.trim(),
      requesterName: document.getElementById("tdName").value.trim() || null,
      reason: document.getElementById("tdReason").value.trim(),
    };

    const tsInput = form.querySelector('[name="cf-turnstile-response"]');
    const tsToken =
      (tsInput && tsInput.value) ||
      (window.turnstile && window.turnstile.getResponse ? window.turnstile.getResponse() : "");
    if (tsToken) payload.turnstileToken = tsToken;

    try {
      const res = await fetch("/api/takedown-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error?.message || "Unable to submit request.");
      }
      form.hidden = true;
      setBanner(
        banner,
        "success",
        "<div><strong>Request received.</strong> The board owner has been notified and we sent a confirmation to your email.</div>"
      );
    } catch (err) {
      setBanner(
        banner,
        "error",
        `<div><strong>Could not submit request:</strong> ${esc(err?.message || "Please try again later.")}</div>`
      );
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit request";
    }
  });
}

if (typeof document !== "undefined") {
  initChrome({ mode: "public", currentPage: "takedown.html" });
  init();
}
