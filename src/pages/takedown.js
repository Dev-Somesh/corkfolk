import { esc } from "/src/lib/sanitize.js";
import { initChrome } from "/src/lib/chrome.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function setBanner(el, type, html) {
  if (!el) return;
  el.className = `alert-banner ${type}`;
  el.innerHTML = html;
  el.hidden = false;
}

function initAccessibleValidation(root = document) {
  const linkError = (el, shown) => {
    const errorId = el.dataset?.error;
    if (!errorId) return;
    const ids = (el.getAttribute("aria-describedby") || "")
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute("aria-describedby", ids.join(" "));
    else el.removeAttribute("aria-describedby");
  };

  const sync = (el) => {
    if (!el?.matches?.("input, select, textarea")) return;
    if (el.checkValidity()) {
      el.classList.remove("user-invalid-fallback");
    }
    let userInvalid = false;
    try {
      userInvalid = el.matches(":user-invalid");
    } catch {
      userInvalid = false;
    }
    const invalid = userInvalid || el.classList.contains("user-invalid-fallback");
    el.setAttribute("aria-invalid", invalid ? "true" : "false");
    linkError(el, invalid);
  };

  root.querySelectorAll("input, select, textarea").forEach((el) => {
    el.setAttribute("aria-invalid", "false");
  });
  root.addEventListener("blur", (e) => sync(e.target), true);
  root.addEventListener("input", (e) => {
    if (e.target?.setCustomValidity) e.target.setCustomValidity("");
    if (e.target?.getAttribute?.("aria-invalid") === "true") sync(e.target);
  });
  root.addEventListener("change", (e) => sync(e.target), true);
  root.addEventListener(
    "invalid",
    (e) => {
      e.target?.classList?.add("user-invalid-fallback");
      sync(e.target);
    },
    true
  );
}

function markInvalidFields(form) {
  let firstInvalid = null;
  form.querySelectorAll("input, select, textarea").forEach((el) => {
    if (!el.checkValidity()) {
      el.classList.add("user-invalid-fallback");
      el.setAttribute("aria-invalid", "true");
      const errorId = el.dataset?.error;
      if (errorId) {
        const ids = (el.getAttribute("aria-describedby") || "")
          .split(/\s+/)
          .filter((id) => id && id !== errorId);
        ids.push(errorId);
        el.setAttribute("aria-describedby", ids.join(" "));
      }
      if (!firstInvalid) firstInvalid = el;
    }
  });
  return firstInvalid;
}

export function parseStoryLinkInput(rawInput, fallbackBoard = "", fallbackStory = "") {
  const raw = String(rawInput || "").trim();
  let boardSlug = String(fallbackBoard || "").trim();
  let storyId = UUID_RE.test(String(fallbackStory || "").trim())
    ? String(fallbackStory).trim()
    : "";

  if (!raw) {
    return { boardSlug, storyId, storyLink: "" };
  }

  try {
    const url = raw.startsWith("http://") || raw.startsWith("https://")
      ? new URL(raw)
      : new URL(raw, "https://corkfolk.local");
    const qBoard = (url.searchParams.get("b") || url.searchParams.get("board") || "").trim();
    const qStory = (url.searchParams.get("story") || "").trim();
    const pathMatch = url.pathname.match(/^\/b\/([^/]+)/);
    if (qBoard) boardSlug = qBoard;
    else if (pathMatch?.[1]) boardSlug = decodeURIComponent(pathMatch[1]).trim();
    if (UUID_RE.test(qStory)) storyId = qStory;
  } catch {
    if (/^[a-z0-9][a-z0-9-]{1,62}$/i.test(raw)) {
      boardSlug = raw.toLowerCase();
    }
  }

  if (!boardSlug && /^[a-z0-9][a-z0-9-]{1,62}$/i.test(raw)) {
    boardSlug = raw.toLowerCase();
  }

  return { boardSlug, storyId, storyLink: raw };
}

function init() {
  const params = new URLSearchParams(window.location.search || "");
  const boardSlug = (params.get("board") || params.get("b") || "").trim();
  const storyId = (params.get("story") || "").trim();
  const linkParam = (params.get("link") || "").trim();

  const storyLinkInput = document.getElementById("tdStoryLink");
  const boardInput = document.getElementById("tdBoardSlug");
  const storyInput = document.getElementById("tdStoryId");
  const form = document.getElementById("takedownForm");
  const banner = document.getElementById("takedownBanner");
  const submitBtn = document.getElementById("tdSubmitBtn");
  const sentPanel = document.getElementById("takedownSentPanel");
  const sentEmailEl = document.getElementById("tdSentEmail");
  const ratePanel = document.getElementById("takedownRateLimitPanel");

  if (boardSlug && boardInput) boardInput.value = boardSlug;
  if (storyId && storyInput) storyInput.value = storyId;

  if (storyLinkInput) {
    if (linkParam) {
      storyLinkInput.value = linkParam;
    } else if (boardSlug) {
      const origin = window.location.origin || "https://corkfolk.com";
      const qs = new URLSearchParams({ b: boardSlug });
      if (storyId) qs.set("story", storyId);
      storyLinkInput.value = `${origin}/board.html?${qs.toString()}`;
    }
  }

  if (boardSlug) {
    const backHref = `/board.html?b=${encodeURIComponent(boardSlug)}`;
    ["tdSentBackLink", "tdRateBackLink", "tdCancelLink"].forEach((id) => {
      const a = document.getElementById(id);
      if (a) a.href = backHref;
    });
  }

  initAccessibleValidation(form || document);

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    banner.hidden = true;

    const parsed = parseStoryLinkInput(
      storyLinkInput?.value,
      boardInput?.value,
      storyInput?.value
    );
    if (!parsed.boardSlug) {
      storyLinkInput?.setCustomValidity(
        "Enter a story link from a Corkfolk board or the board short name."
      );
    } else {
      storyLinkInput?.setCustomValidity("");
    }

    if (!form.checkValidity()) {
      const firstBad = markInvalidFields(form);
      firstBad?.focus();
      setBanner(
        banner,
        "error",
        "<div>Please check the highlighted fields before sending your request.</div>"
      );
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Sending...";

    const email = document.getElementById("tdEmail").value.trim();
    const aboutPerson = document.getElementById("tdAbout").value.trim();
    const payload = {
      boardSlug: parsed.boardSlug,
      storyLink: parsed.storyLink,
      ...(parsed.storyId ? { storyId: parsed.storyId } : {}),
      requestType: document.getElementById("tdRequestType").value,
      requesterEmail: email,
      requesterName: aboutPerson || null,
      aboutPerson: aboutPerson || null,
      reason: document.getElementById("tdReason").value.trim(),
      confirmed: Boolean(document.getElementById("tdConfirm")?.checked),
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
      if (res.status === 429 || data?.error?.code === "RATE_LIMITED") {
        form.hidden = true;
        banner.hidden = true;
        if (ratePanel) {
          ratePanel.hidden = false;
          ratePanel.querySelector("h2")?.focus?.();
        }
        return;
      }
      if (!res.ok) {
        throw new Error(data?.error?.message || "Unable to submit request.");
      }

      form.hidden = true;
      banner.hidden = true;
      if (sentEmailEl) sentEmailEl.textContent = email;
      if (sentPanel) {
        sentPanel.hidden = false;
      } else {
        setBanner(
          banner,
          "success",
          "<div><strong>Request received.</strong> The board owner has been notified and we sent a confirmation to your email.</div>"
        );
      }
    } catch (err) {
      setBanner(
        banner,
        "error",
        `<div><strong>Could not send request:</strong> ${esc(err?.message || "Please try again later.")}</div>`
      );
      submitBtn.disabled = false;
      submitBtn.textContent = "Send request";
    }
  });
}

if (typeof document !== "undefined") {
  initChrome({ mode: "public", currentPage: "takedown.html" });
  init();
}
