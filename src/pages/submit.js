import { loadBoardData } from "/src/lib/board-data.js";
import {
  getAccessToken,
  getSession,
  refreshSession,
} from "/src/lib/auth.js";
import {
  ALLOWED_SHAPES,
  esc,
  safeImgUrl,
  safeShape,
  youtubeId,
} from "/src/lib/sanitize.js";
import { getTemplates } from "/src/lib/templates.js";
import {
  ALLOWED_UPLOAD_TYPES,
  MAX_UPLOAD_BYTES,
  uploadStoryImage,
  validateImageFile,
} from "/src/lib/upload.js";
import { initChrome } from "/src/lib/chrome.js";
import { apiFetch, authedFetch, notifyFailed, notifySaved } from "/src/lib/api.js";
import { renderLoadError, showToast } from "/src/lib/ui.js";

const DRAFT_PREFIX = "corkfolk.submit.draft.";

export function getDraftKey(slug) {
  return `${DRAFT_PREFIX}${String(slug || "default").trim() || "default"}`;
}

const DRAFT_TEXT_IDS = [
  "roleSlug",
  "quote",
  "fullStory",
  "byline",
  "placeName",
  "countryName",
  "countryIso",
  "region",
  "lat",
  "lng",
  "photoCaption",
  "youtubeUrl",
  "subjectName",
];

export function collectDraftFromForm(form) {
  if (!form) return null;
  const fields = {};
  for (const id of DRAFT_TEXT_IDS) {
    const el = form.querySelector(`#${id}`);
    if (el) fields[id] = el.value;
  }
  const shape = form.querySelector('input[name="cardShape"]:checked')?.value || "";
  return { fields, cardShape: shape, savedAt: Date.now() };
}

export function saveStoryDraft(slug, form, storage = typeof localStorage !== "undefined" ? localStorage : null) {
  if (!storage || !form) return false;
  try {
    const draft = collectDraftFromForm(form);
    const hasContent = Object.entries(draft.fields).some(
      ([k, v]) => k !== "roleSlug" && k !== "region" && String(v || "").trim() !== ""
    );
    if (!hasContent) return false;
    storage.setItem(getDraftKey(slug), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function restoreStoryDraft(slug, form, storage = typeof localStorage !== "undefined" ? localStorage : null) {
  if (!storage || !form) return false;
  try {
    const raw = storage.getItem(getDraftKey(slug));
    if (!raw) return false;
    const draft = JSON.parse(raw);
    if (!draft || typeof draft !== "object") return false;
    // Never restore contactEmail or any consent/guardian checkboxes from drafts.
    const allowed = new Set(DRAFT_TEXT_IDS);
    for (const [id, val] of Object.entries(draft.fields || {})) {
      if (!allowed.has(id)) continue;
      const el = form.querySelector(`#${id}`);
      if (el && typeof val === "string" && val !== "") el.value = val;
    }
    if (draft.cardShape) {
      const escapedShape =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(draft.cardShape)
          : String(draft.cardShape).replace(/"/g, '\\"');
      const radio = form.querySelector(`input[name="cardShape"][value="${escapedShape}"]`);
      if (radio) radio.checked = true;
    }
    return true;
  } catch {
    return false;
  }
}

export function clearStoryDraft(slug, storage = typeof localStorage !== "undefined" ? localStorage : null) {
  if (!storage) return;
  try {
    storage.removeItem(getDraftKey(slug));
  } catch {
    /* ignore */
  }
}

const SHAPE_LABELS = {
  "shape-notebook": "Notebook",
  "shape-polaroid": "Polaroid",
  "shape-sticky": "Sticky note",
  "shape-torn": "Torn paper",
  "shape-ticket": "Ticket stub",
  "shape-postcard": "Postcard",
  "shape-tag": "Luggage tag",
  "shape-rounded": "Rounded card",
  "shape-circle": "Circle photo",
  "shape-arch": "Arch frame",
};

export function parseSubmitRoute(loc = window.location) {
  const params = new URLSearchParams(loc.search || "");
  let slug = (params.get("b") || "").trim();
  let token = (params.get("t") || params.get("token") || "").trim();
  const editId = (params.get("edit") || "").trim();

  const path = loc.pathname || "";
  const withToken = path.match(/^\/b\/([^/]+)\/submit\/([^/]+)/);
  if (withToken) {
    if (!slug) slug = decodeURIComponent(withToken[1]).trim();
    if (!token) token = decodeURIComponent(withToken[2]).trim();
  } else {
    const withoutToken = path.match(/^\/b\/([^/]+)\/submit\/?$/);
    if (withoutToken && !slug) {
      slug = decodeURIComponent(withoutToken[1]).trim();
    }
  }
  return { slug, token, editId };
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
    const invalid = el.matches(":user-invalid") || el.classList.contains("user-invalid-fallback");
    el.setAttribute("aria-invalid", invalid ? "true" : "false");
    linkError(el, invalid);
  };

  root.querySelectorAll("input, select, textarea").forEach((el) => {
    el.setAttribute("aria-invalid", "false");
  });
  root.addEventListener("blur", (e) => sync(e.target), true);
  root.addEventListener("input", (e) => {
    if (e.target?.getAttribute?.("aria-invalid") === "true") sync(e.target);
  });
  root.addEventListener("change", (e) => sync(e.target), true);
  root.addEventListener("invalid", (e) => {
    e.target?.classList?.add("user-invalid-fallback");
    sync(e.target);
  }, true);
}

function setBanner(el, type, html) {
  if (!el) return;
  el.className = `alert-banner ${type}`;
  el.innerHTML = html;
  el.hidden = false;
}

function renderRoles(selectEl, roles) {
  selectEl.innerHTML = "";
  const list = Array.isArray(roles) && roles.length > 0
    ? roles
    : getTemplates().community.roles;
  list.forEach((role) => {
    const opt = document.createElement("option");
    opt.value = role.slug || role.id;
    opt.textContent = `${role.icon ? role.icon + " " : ""}${role.formLabel || role.label}`;
    selectEl.append(opt);
  });
}

function renderShapes(gridEl) {
  gridEl.innerHTML = "";
  Array.from(ALLOWED_SHAPES).forEach((shape, idx) => {
    const id = `shapeOpt_${idx}`;
    const label = document.createElement("label");
    label.className = "cf-shape-option";
    label.setAttribute("for", id);
    label.innerHTML = `
      <input type="radio" id="${id}" name="cardShape" value="${esc(shape)}" ${shape === "shape-notebook" ? "checked" : ""} />
      <span>${esc(SHAPE_LABELS[shape] || shape)}</span>
    `;
    gridEl.append(label);
  });
}

function mountTurnstile(tokenInput) {
  const siteKey =
    window.CORKFOLK_CONFIG?.turnstileSiteKey ||
    window.__CORKFOLK_ENV__?.VITE_TURNSTILE_SITE_KEY ||
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_TURNSTILE_SITE_KEY) ||
    "";
  const widgetEl = document.getElementById("turnstileWidget");
  const statusEl = document.getElementById("turnstileStatus");
  if (!siteKey || !widgetEl) return;

  const setStatus = (msg, kind = "") => {
    if (!statusEl) return;
    if (!msg) {
      statusEl.innerHTML = "";
      return;
    }
    const [title, body] = Array.isArray(msg) ? msg : [msg, ""];
    statusEl.innerHTML = `<div class="cf-turnstile-state${kind ? " is-" + kind : ""}"><strong>${esc(title)}</strong>${body ? esc(body) : ""}</div>`;
  };

  setStatus(["Checking you're a person...", "This stops spam reaching the board. It usually takes a second."]);

  const render = () => {
    if (window.turnstile && typeof window.turnstile.render === "function") {
      setStatus("");
      window.turnstile.render(widgetEl, {
        sitekey: siteKey,
        callback: (t) => {
          tokenInput.value = t || "";
          setStatus("");
        },
        "expired-callback": () => {
          tokenInput.value = "";
          setStatus(["The check timed out", "Tick the box again to carry on. Your story is still here."], "error");
        },
        "error-callback": () => {
          tokenInput.value = "";
          setStatus(["The check didn't pass", "This can happen on a slow connection or with some privacy tools. Your story is still here, so try again."], "error");
        },
      });
    }
  };

  if (window.turnstile) {
    render();
  } else {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = render;
    script.onerror = () => {
      setStatus(["The check can't load right now", "Our checking service isn't responding. Your story is kept on this page. Try again in a minute."], "error");
    };
    document.head.append(script);
  }
}

function reduceMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

async function init() {
  initAccessibleValidation(document);
  if (!getSession()) {
    await refreshSession();
  }

  const { slug, token: inviteToken, editId } = parseSubmitRoute();
  const accessToken = getAccessToken();
  let isEditMode = false;

  const submitBanner = document.getElementById("submitBanner");
  const pageTitle = document.getElementById("pageTitle");
  const pageLede = document.getElementById("pageLede");
  const boardEyebrow = document.getElementById("boardEyebrow");
  const backToBoardLink = document.getElementById("backToBoardLink");
  const backToMapLink = document.getElementById("backToMapLink");
  const successBoardLink = document.getElementById("successBoardLink");
  const roleSelect = document.getElementById("roleSlug");
  const shapeGrid = document.getElementById("shapeGrid");
  const form = document.getElementById("submitStoryForm");
  const successPanel = document.getElementById("successPanel");
  const submitAnotherBtn = document.getElementById("submitAnotherBtn");
  const quoteInput = document.getElementById("quote");
  const quoteCount = document.getElementById("quoteCount");
  const photoFileInput = document.getElementById("photoFile");
  const photoUploadStatus = document.getElementById("photoUploadStatus");
  const photoPreviewWrap = document.getElementById("photoPreviewWrap");
  const photoPreviewImg = document.getElementById("photoPreviewImg");
  const photoPreviewMeta = document.getElementById("photoPreviewMeta");
  const removePhotoBtn = document.getElementById("removePhotoBtn");
  const youtubeInput = document.getElementById("youtubeUrl");
  const isMinorCheck = document.getElementById("isMinor");
  const guardianRow = document.getElementById("guardianRow");
  const guardianCheck = document.getElementById("guardianConfirmed");
  const guardianName = document.getElementById("guardianName");
  const guardianRelationship = document.getElementById("guardianRelationship");
  const personConsentStatus = document.getElementById("personConsentStatus");
  const personConsentWarning = document.getElementById("personConsentWarning");
  const photoProgressWrap = document.getElementById("photoProgressWrap");
  const photoProgressBar = document.getElementById("photoProgressBar");
  const photoProgressPct = document.getElementById("photoProgressPct");
  const cancelUploadBtn = document.getElementById("cancelUploadBtn");
  const photoUploadErrorBox = document.getElementById("photoUploadErrorBox");
  const photoUploadErrorText = document.getElementById("photoUploadErrorText");
  const retryUploadBtn = document.getElementById("retryUploadBtn");
  const chooseAnotherBtn = document.getElementById("chooseAnotherBtn");
  const photoErrorName = document.getElementById("photoErrorName");
  const photoProgressName = document.getElementById("photoProgressName");
  const inviteDeadPanel = document.getElementById("inviteDeadPanel");
  const boardFullPanel = document.getElementById("boardFullPanel");
  const saveDraftBtn = document.getElementById("saveDraftBtn");
  const editDeniedPanel = document.getElementById("editDeniedPanel");
  const turnstileTokenInput = document.getElementById("turnstileToken");
  const submitBtn = document.getElementById("submitStoryBtn");

  renderShapes(shapeGrid);
  mountTurnstile(turnstileTokenInput);

  let uploadedMedia = null;
  let localObjectUrl = null;
  let uploadAbortController = null;
  let lastSelectedFile = null;

  if (slug) {
    const boardHref = `/b/${encodeURIComponent(slug)}`;
    const mapHref = `/b/${encodeURIComponent(slug)}/map`;
    if (backToBoardLink) backToBoardLink.href = boardHref;
    if (backToMapLink) backToMapLink.href = mapHref;
    if (successBoardLink) successBoardLink.href = boardHref;

    try {
      const data = await loadBoardData({ slug, accessToken });
      const board = data.board || {};
      boardEyebrow.textContent = board.title || "Corkfolk";
      pageTitle.textContent = board.storyNoun ? `Share a ${board.storyNoun}` : "Share a story";
      renderRoles(roleSelect, board.roles);
    } catch (err) {
      renderRoles(roleSelect, getTemplates().community.roles);
      if (err && (err.status === 403 || err.status === 404)) {
        form.hidden = true;
        document.getElementById("submitHead").hidden = true;
        if (inviteDeadPanel) {
          inviteDeadPanel.hidden = false;
          const deadLink = document.getElementById("inviteDeadBoardLink");
          if (deadLink && slug) deadLink.href = `/b/${encodeURIComponent(slug)}`;
        }
      } else {
        renderLoadError(err, {
          container: document.getElementById("main-content"),
          homeHref: slug ? `/b/${encodeURIComponent(slug)}` : "/board.html",
          homeLabel: "Back to the board",
        });
        return;
      }
    }
  } else {
    renderRoles(roleSelect, getTemplates().community.roles);
    setBanner(
      submitBanner,
      "info",
      '<div><strong>You need an invite link to share a story.</strong> Ask the person who looks after the board to send you one.</div>'
    );
  }

  if (slug && !inviteToken && !accessToken) {
    setBanner(
      submitBanner,
      "info",
      `<div>You are viewing without an invite token. Ask a board host for a contributor invite link, or <a href="/login.html?next=${encodeURIComponent(window.location.pathname + window.location.search)}">sign in as a board editor</a>.</div>`
    );
  }

  // Drafts (agent4 helpers) never store consent ticks, guardian fields or contact email.
  // Edit mode works on a saved story, so it neither restores nor writes a new-story draft.
  if (!editId && restoreStoryDraft(slug, form)) {
    quoteCount.textContent = String(quoteInput.value.length);
    showToast({ type: "info", message: "Draft restored. Please complete the consent section again before submitting." });
  }

  const persistDraft = () => (editId ? false : saveStoryDraft(slug, form));
  form.addEventListener("input", persistDraft);
  form.addEventListener("change", persistDraft);
  window.addEventListener("corkfolk:session-expired", persistDraft);

  quoteInput.addEventListener("input", () => {
    quoteCount.textContent = String(quoteInput.value.length);
  });

  isMinorCheck.addEventListener("change", () => {
    const checked = isMinorCheck.checked;
    guardianRow.hidden = !checked;
    guardianCheck.required = checked;
    if (guardianName) guardianName.required = checked;
    if (guardianRelationship) guardianRelationship.required = checked;
    const guardianMethodSel = document.getElementById("guardianMethod");
    if (guardianMethodSel) guardianMethodSel.required = checked;
    if (!checked) {
      guardianCheck.checked = false;
      if (guardianName) guardianName.value = "";
      if (guardianRelationship) guardianRelationship.value = "";
    }
  });

  if (personConsentStatus) {
    personConsentStatus.addEventListener("change", () => {
      const ok = personConsentStatus.value === "yes";
      if (personConsentWarning) personConsentWarning.hidden = ok;
    });
  }

  youtubeInput.addEventListener("input", () => {
    const raw = youtubeInput.value.trim();
    if (!raw) {
      youtubeInput.setCustomValidity("");
      return;
    }
    if (!youtubeId(raw)) {
      youtubeInput.setCustomValidity("Please enter a valid YouTube link.");
    } else {
      youtubeInput.setCustomValidity("");
    }
  });

  function clearPhoto() {
    if (uploadAbortController) {
      uploadAbortController.abort();
      uploadAbortController = null;
    }
    lastSelectedFile = null;
    uploadedMedia = null;
    if (localObjectUrl) {
      URL.revokeObjectURL(localObjectUrl);
      localObjectUrl = null;
    }
    photoFileInput.value = "";
    photoPreviewWrap.hidden = true;
    photoPreviewImg.removeAttribute("src");
    photoUploadStatus.textContent = "";
    if (photoProgressWrap) photoProgressWrap.hidden = true;
    if (photoUploadErrorBox) photoUploadErrorBox.hidden = true;
  }

  removePhotoBtn.addEventListener("click", clearPhoto);

  function describeBadFile(file) {
    if (!ALLOWED_UPLOAD_TYPES.has(file.type)) return "Wrong file type. Use JPG, PNG, WebP or GIF.";
    if (file.size > MAX_UPLOAD_BYTES) {
      const mb = Math.max(1, Math.round(file.size / (1024 * 1024)));
      return `Too large (${mb} MB). The limit is 5 MB.`;
    }
    return "This file looks empty. Try another photo.";
  }

  function showPhotoError(file, message, canRetry) {
    if (photoErrorName) photoErrorName.textContent = file?.name || "Photo";
    if (photoUploadErrorText) photoUploadErrorText.textContent = message;
    if (retryUploadBtn) retryUploadBtn.hidden = !canRetry;
    if (chooseAnotherBtn) chooseAnotherBtn.hidden = canRetry;
    photoPreviewWrap.hidden = true;
    if (photoUploadErrorBox) photoUploadErrorBox.hidden = false;
  }

  chooseAnotherBtn?.addEventListener("click", () => photoFileInput.click());
  document.getElementById("dismissPhotoErrorBtn")?.addEventListener("click", clearPhoto);

  const dropzone = document.getElementById("photoDropzone");
  if (dropzone) {
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("is-drag");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-drag"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("is-drag");
      const file = e.dataTransfer?.files?.[0];
      if (file) startPhotoUpload(file);
    });
  }

  if (cancelUploadBtn) {
    cancelUploadBtn.addEventListener("click", () => {
      if (uploadAbortController) {
        uploadAbortController.abort();
        uploadAbortController = null;
      }
      if (photoProgressWrap) photoProgressWrap.hidden = true;
      photoUploadStatus.textContent = "Upload cancelled.";
      submitBtn.disabled = false;
    });
  }

  async function startPhotoUpload(file) {
    if (!file) return;
    lastSelectedFile = file;
    if (photoUploadErrorBox) photoUploadErrorBox.hidden = true;

    const check = validateImageFile(file);
    if (!check.ok) {
      photoUploadStatus.textContent = "";
      showPhotoError(file, describeBadFile(file), false);
      photoFileInput.value = "";
      uploadedMedia = null;
      return;
    }

    photoFileInput.setCustomValidity("");
    if (photoProgressName) photoProgressName.textContent = file.name;
    if (localObjectUrl) URL.revokeObjectURL(localObjectUrl);
    localObjectUrl = URL.createObjectURL(file);
    photoPreviewImg.src = localObjectUrl;
    photoPreviewMeta.textContent = `${file.name} (${Math.round(file.size / 1024)} KB)`;

    if (!slug) {
      photoPreviewWrap.hidden = false;
      photoUploadStatus.textContent = "Preview ready locally. A board slug and invite link are required to upload.";
      return;
    }

    if (uploadAbortController) uploadAbortController.abort();
    uploadAbortController = new AbortController();

    if (photoProgressWrap) photoProgressWrap.hidden = false;
    if (photoProgressBar) photoProgressBar.value = 5;
    if (photoProgressPct) photoProgressPct.textContent = "5%";
    photoUploadStatus.textContent = "Uploading. Keep writing while it finishes.";
    submitBtn.disabled = true;

    try {
      const result = await uploadStoryImage(file, {
        boardSlug: slug,
        inviteToken: inviteToken || undefined,
        turnstileToken: turnstileTokenInput.value || undefined,
        accessToken: accessToken || undefined,
        signal: uploadAbortController.signal,
        onProgress: (pct) => {
          if (photoProgressBar) photoProgressBar.value = pct;
          if (photoProgressPct) photoProgressPct.textContent = `${pct}%`;
        },
      });
      uploadedMedia = result;
      const safeThumb = safeImgUrl(result.thumbUrl || result.displayUrl);
      if (safeThumb) {
        photoPreviewImg.src = safeThumb;
      }
      const dims = result.width && result.height ? `${result.width}x${result.height} WebP` : "WebP ready";
      const kb = result.processedBytes ? `, ${Math.round(result.processedBytes / 1024)} KB` : "";
      photoPreviewMeta.textContent = `${file.name} · ${dims}${kb} · location data removed`;
      photoPreviewWrap.hidden = false;
      photoUploadStatus.textContent = "";
    } catch (err) {
      uploadedMedia = null;
      if (err && err.name === "AbortError") {
        photoUploadStatus.textContent = "Photo upload cancelled.";
      } else {
        photoUploadStatus.textContent = "";
        showPhotoError(file, "Upload stopped. Check your connection and try again. The rest of your story is safe.", true);
      }
    } finally {
      uploadAbortController = null;
      if (photoProgressWrap) photoProgressWrap.hidden = true;
      submitBtn.disabled = false;
    }
  }

  photoFileInput.addEventListener("change", () => {
    const file = photoFileInput.files?.[0];
    if (!file) {
      clearPhoto();
      return;
    }
    startPhotoUpload(file);
  });

  if (retryUploadBtn) {
    retryUploadBtn.addEventListener("click", () => {
      if (lastSelectedFile) startPhotoUpload(lastSelectedFile);
    });
  }

  const errorSummary = document.getElementById("formErrorSummary");
  const errorSummaryList = document.getElementById("formErrorSummaryList");
  const draftStatus = document.getElementById("draftStatus");
  const saveDraftFormBtn = document.getElementById("saveDraftFormBtn");

  function errorTextFor(el) {
    const errId = el.dataset?.error;
    const errEl = errId ? document.getElementById(errId) : null;
    if (errEl?.textContent) return errEl.textContent.trim();
    if (el.type === "checkbox") {
      const lbl = form.querySelector(`label[for="${el.id}"]`)?.textContent?.trim() || "";
      return `Tick: ${lbl}`;
    }
    const lbl = form.querySelector(`label[for="${el.id}"]`)?.childNodes?.[0]?.textContent?.trim() || "This field";
    return `${lbl} needs an answer.`;
  }

  function hideErrorSummary() {
    if (errorSummary) errorSummary.hidden = true;
    if (errorSummaryList) errorSummaryList.innerHTML = "";
  }

  function showErrorSummary(problems) {
    if (!errorSummary || !errorSummaryList || problems.length === 0) return;
    errorSummaryList.innerHTML = "";
    for (const { el, text } of problems) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = `#${el.id}`;
      a.textContent = text;
      a.addEventListener("click", (ev) => {
        ev.preventDefault();
        el.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "center" });
        el.focus({ preventScroll: true });
      });
      li.append(a);
      errorSummaryList.append(li);
    }
    document.getElementById("formErrorSummaryTitle").textContent =
      problems.length === 1 ? "One thing needs a look before you send." : `${problems.length} things need a look before you send.`;
    errorSummary.hidden = false;
    errorSummary.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });
    errorSummary.focus({ preventScroll: true });
  }

  function markDraftSaved() {
    if (!draftStatus) return;
    const t = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    draftStatus.textContent = `Saved as a draft on this device at ${t}.`;
    draftStatus.classList.add("is-saved");
  }

  saveDraftFormBtn?.addEventListener("click", () => {
    if (saveStoryDraft(slug, form)) {
      markDraftSaved();
      showToast({ type: "success", message: "Saved as a draft on this device. Consent answers aren't saved, so you'll answer them again." });
    } else {
      showToast({ type: "info", message: "Write something first, then save it as a draft." });
    }
  });

  function markInviteReason(code) {
    const items = document.querySelectorAll("#inviteDeadPanel .cf-reason-list li");
    const idx = { INVITE_EXPIRED: 0, INVITE_INVALID: 1, INVITE_LIMIT_REACHED: 2 }[code];
    items.forEach((li, i) => li.classList.toggle("is-reason", i === idx));
  }

  function showBoardFullMeter(details) {
    const used = Number(details?.used);
    const limit = Number(details?.limit);
    const meter = document.getElementById("boardFullMeter");
    if (!meter || !Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return;
    document.getElementById("boardFullCount").textContent = `${used} of ${limit}`;
    meter.hidden = false;
  }

  function showSuccess({ published, email }) {
    const heading = document.getElementById("successHeading");
    const detail = document.getElementById("successDetail");
    const steps = document.getElementById("successSteps");
    const emailNote = document.getElementById("successEmailNote");
    if (published) {
      heading.textContent = "Your story is on the board.";
      detail.textContent = "It's published now, with its pin on the map. You can edit it from the board at any time.";
      if (steps) steps.hidden = true;
    } else {
      heading.textContent = "Thank you. Your story is in.";
      detail.textContent = "An editor will read it before it goes on the board.";
      if (steps) steps.hidden = false;
      if (emailNote) {
        emailNote.textContent = email
          ? `If they do, we'll email you at ${email}.`
          : "Add your email next time if you'd like to hear back.";
      }
    }
    form.hidden = true;
    document.getElementById("submitHead").hidden = true;
    successPanel.hidden = false;
    successPanel.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });
  }

  submitAnotherBtn.addEventListener("click", () => {
    clearStoryDraft(slug);
    form.reset();
    clearPhoto();
    quoteCount.textContent = "0";
    guardianRow.hidden = true;
    guardianCheck.required = false;
    successPanel.hidden = true;
    document.getElementById("submitHead").hidden = false;
    hideErrorSummary();
    form.hidden = false;
    submitBanner.hidden = true;
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    submitBanner.hidden = true;

    if (!slug) {
      setBanner(submitBanner, "error", "<div>This page needs a board link. Open it from the invite link you were sent.</div>");
      return;
    }

    const ytRaw = youtubeInput.value.trim();
    const yt = ytRaw ? youtubeId(ytRaw) : null;
    if (ytRaw && !yt) {
      youtubeInput.setCustomValidity("Please enter a valid YouTube link.");
    } else {
      youtubeInput.setCustomValidity("");
    }

    hideErrorSummary();
    if (personConsentStatus && personConsentStatus.value && personConsentStatus.value !== "yes") {
      if (personConsentWarning) personConsentWarning.hidden = false;
      showErrorSummary([{ el: personConsentStatus, text: "Everyone named or pictured needs to agree before you send. You can save a draft for now." }]);
      return;
    }

    if (!form.checkValidity()) {
      const problems = [];
      form.querySelectorAll("input, select, textarea").forEach((el) => {
        if (!el.checkValidity()) {
          el.classList.add("user-invalid-fallback");
          el.setAttribute("aria-invalid", "true");
          problems.push({ el, text: errorTextFor(el) });
        }
      });
      showErrorSummary(problems);
      return;
    }

    const shapeSelected = form.querySelector('input[name="cardShape"]:checked')?.value || "shape-notebook";
    const latVal = document.getElementById("lat").value.trim();
    const lngVal = document.getElementById("lng").value.trim();

    const headers = { "Content-Type": "application/json" };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }

    if (isEditMode && editId) {
      const patchPayload = {
        quote: quoteInput.value.trim(),
        fullStory: document.getElementById("fullStory").value.trim() || null,
        byline: document.getElementById("byline").value.trim(),
        placeName: document.getElementById("placeName").value.trim(),
        countryName: document.getElementById("countryName").value.trim() || null,
        countryIso: document.getElementById("countryIso").value.trim().toUpperCase() || null,
        region: document.getElementById("region").value,
        photoCaption: document.getElementById("photoCaption").value.trim() || null,
        cardShape: safeShape(shapeSelected),
      };

      submitBtn.disabled = true;
      submitBtn.textContent = "Saving changes...";
      try {
        const res = await authedFetch(`/api/stories/${encodeURIComponent(editId)}`, {
          method: "PATCH",
          headers,
          body: JSON.stringify(patchPayload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const errCode = data?.error?.code || "";
          const errMsg = data?.error?.message || `Error (${res.status})`;
          if (errCode === "NOT_STORY_OWNER") {
            form.hidden = true;
            if (editDeniedPanel) editDeniedPanel.hidden = false;
            return;
          }
          setBanner(submitBanner, "error", `<div><strong>Could not save changes:</strong> ${esc(errMsg)}</div>`);
          return;
        }
        form.hidden = true;
        document.getElementById("successHeading").textContent = "Changes saved";
        document.getElementById("successDetail").textContent = "Your updated story has been saved.";
        successPanel.hidden = false;
        successPanel.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (err) {
        setBanner(submitBanner, "error", `<div><strong>Network error:</strong> ${esc(err?.message || "Unable to save changes.")}</div>`);
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "Save changes";
      }
      return;
    }

    const payload = {
      roleSlug: roleSelect.value,
      quote: quoteInput.value.trim(),
      fullStory: document.getElementById("fullStory").value.trim() || undefined,
      byline: document.getElementById("byline").value.trim(),
      placeName: document.getElementById("placeName").value.trim(),
      countryName: document.getElementById("countryName").value.trim() || undefined,
      countryIso: document.getElementById("countryIso").value.trim().toUpperCase() || undefined,
      region: document.getElementById("region").value,
      ...(latVal !== "" ? { lat: Number(latVal) } : {}),
      ...(lngVal !== "" ? { lng: Number(lngVal) } : {}),
      cardShape: safeShape(shapeSelected),
      ...(uploadedMedia?.mediaId ? { mediaId: uploadedMedia.mediaId } : {}),
      photoCaption: document.getElementById("photoCaption").value.trim() || undefined,
      ...(yt ? { youtubeId: yt } : {}),
      ...(inviteToken ? { inviteToken } : {}),
      ...(turnstileTokenInput.value ? { turnstileToken: turnstileTokenInput.value } : {}),
      consent: {
        shareStory: document.getElementById("shareStory").checked,
        shareName: document.getElementById("shareName").checked,
        shareMedia: document.getElementById("shareMedia").checked,
        reviewedWording: document.getElementById("reviewedWording").checked,
        noPrivateDetails: document.getElementById("noPrivateDetails").checked,
        isMinor: isMinorCheck.checked,
        guardianConfirmed: isMinorCheck.checked ? guardianCheck.checked : false,
        ...(isMinorCheck.checked
          ? {
              guardianName: guardianName?.value.trim() || undefined,
              guardianRelationship: guardianRelationship?.value.trim() || undefined,
              guardianMethod: document.getElementById("guardianMethod")?.value || undefined,
            }
          : {}),
        peopleNamed: document.getElementById("peopleNamed")?.value.trim() || undefined,
        personConsentStatus: personConsentStatus ? personConsentStatus.value : "",
        consentMethod: document.getElementById("consentMethod")?.value || undefined,
        subjectName: document.getElementById("subjectName").value.trim() || undefined,
        contactEmail: document.getElementById("contactEmail").value.trim() || undefined,
      },
    };

    submitBtn.disabled = true;
    submitBtn.textContent = "Sending...";
    try {
      const created = await apiFetch(`/api/boards/${encodeURIComponent(slug)}/stories`, {
        method: "POST",
        body: payload,
        onBeforeSessionExpired: persistDraft,
      });

      clearStoryDraft(slug);
      const published = created?.story?.status === "published";
      showSuccess({ published, email: payload.consent.contactEmail || getSession()?.user?.email || "" });
      notifySaved(published ? "Your story is on the board." : "Story sent for review.");
      window.goatcounter?.count({
        path: "story-submit",
        title: "Story Submitted",
        event: true,
      });
    } catch (err) {
      if (err?.status === 401 || err?.code === "TERMS_REQUIRED") {
        // apiFetch already saved the draft and opened the "signed out" sheet.
        return;
      }
      const errCode = err?.code || "";
      if (errCode === "INVITE_INVALID" || errCode === "INVITE_EXPIRED" || errCode === "INVITE_LIMIT_REACHED") {
        form.hidden = true;
        document.getElementById("submitHead").hidden = true;
        if (inviteDeadPanel) {
          inviteDeadPanel.hidden = false;
          markInviteReason(errCode);
        }
        return;
      }
      if (errCode === "QUOTA_EXCEEDED" || errCode === "BOARD_FULL") {
        form.hidden = true;
        document.getElementById("submitHead").hidden = true;
        if (boardFullPanel) {
          boardFullPanel.hidden = false;
          showBoardFullMeter(err?.details);
        }
        return;
      }
      notifyFailed(err?.message || "Could not submit story.", err?.requestId || "");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = isEditMode ? "Save changes" : "Send for review";
    }
  });

  if (saveDraftBtn) {
    saveDraftBtn.addEventListener("click", () => {
      try {
        // Shared helper: never stores consent ticks, guardian fields or contact email.
        saveStoryDraft(slug, form);
        saveDraftBtn.textContent = "Draft saved on this device";
        saveDraftBtn.disabled = true;
      } catch {
        /* ignore storage errors */
      }
    });
  }

  // Load existing story in edit mode, or restore saved draft
  if (editId) {
    if (!accessToken) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.replace(`/login.html?next=${next}`);
      return;
    }
    try {
      const res = await authedFetch(`/api/stories/${encodeURIComponent(editId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errCode = data?.error?.code || "";
        if (errCode === "NOT_STORY_OWNER") {
          form.hidden = true;
          if (editDeniedPanel) {
            const preview = data?.error?.details?.story;
            const previewEl = document.getElementById("editDeniedPreview");
            if (preview && previewEl) {
              previewEl.innerHTML = `<p style="margin:0 0 6px;"><strong>${esc(preview.byline || "")}</strong> · ${esc(preview.placeName || "")}</p><blockquote style="margin:0;font-style:italic;">“${esc(preview.quote || "")}”</blockquote>`;
            }
            const backLink = document.getElementById("editDeniedBoardLink");
            if (backLink && slug) backLink.href = `/b/${encodeURIComponent(slug)}`;
            editDeniedPanel.hidden = false;
          }
          return;
        }
        renderLoadError(
          { status: res.status, requestId: data?.error?.requestId || res.headers.get("x-request-id") || "" },
          {
            container: document.getElementById("main-content"),
            homeHref: slug ? `/b/${encodeURIComponent(slug)}` : "/workspace.html",
            homeLabel: "Back to the board",
          }
        );
        return;
      }
      const st = data.story;
      if (st) {
        isEditMode = true;
        pageTitle.textContent = "Edit your story";
        submitBtn.textContent = "Save changes";
        if (st.roleSlug) roleSelect.value = st.roleSlug;
        quoteInput.value = st.quote || "";
        quoteCount.textContent = String(quoteInput.value.length);
        document.getElementById("fullStory").value = st.fullStory || "";
        document.getElementById("byline").value = st.byline || "";
        document.getElementById("placeName").value = st.placeName || "";
        document.getElementById("countryName").value = st.countryName || "";
        document.getElementById("countryIso").value = st.countryIso || "";
        if (st.region) document.getElementById("region").value = st.region;
        document.getElementById("photoCaption").value = st.photoCaption || "";
        if (st.cardShape) {
          const radio = form.querySelector(`input[name="cardShape"][value="${CSS.escape(st.cardShape)}"]`);
          if (radio) radio.checked = true;
        }
      }
    } catch (err) {
      setBanner(submitBanner, "error", `<div><strong>Network error:</strong> ${esc(err?.message || "Unable to load story.")}</div>`);
    }
  }
}

if (typeof document !== "undefined") {
  initChrome({ mode: "auto", currentPage: "submit.html" });
  init();
}
