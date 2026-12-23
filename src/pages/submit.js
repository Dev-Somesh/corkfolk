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
import { uploadStoryImage, validateImageFile } from "/src/lib/upload.js";
import { initChrome } from "/src/lib/chrome.js";
import { apiFetch, notifyFailed, notifySaved } from "/src/lib/api.js";
import { showToast } from "/src/lib/ui.js";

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

  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg || "";
  };

  setStatus("Checking that you are human...");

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
          setStatus("Verification expired. Please check the box again.");
        },
        "error-callback": () => {
          tokenInput.value = "";
          setStatus("Bot check failed. Please try again.");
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
      setStatus("Bot verification service is unavailable right now. Please try again shortly.");
    };
    document.head.append(script);
  }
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
      boardEyebrow.textContent = board.title ? `Pin to ${board.title}` : "Contributor story form";
      pageTitle.textContent = board.storyNoun
        ? `Share your ${board.storyNoun}`
        : "Share your story";
      if (board.tagline) {
        pageLede.textContent = `${board.tagline}. Submissions are held for editor review before appearing publicly.`;
      }
      renderRoles(roleSelect, board.roles);
    } catch (err) {
      renderRoles(roleSelect, getTemplates().community.roles);
      if (err && (err.status === 403 || err.status === 404)) {
        form.hidden = true;
        if (inviteDeadPanel) {
          inviteDeadPanel.hidden = false;
          const deadLink = document.getElementById("inviteDeadBoardLink");
          if (deadLink && slug) deadLink.href = `/b/${encodeURIComponent(slug)}`;
        }
      } else {
        setBanner(
          submitBanner,
          "error",
          `<div><strong>Could not load board settings:</strong> ${esc(err?.message || "Unknown error.")}</div>`
        );
      }
    }
  } else {
    renderRoles(roleSelect, getTemplates().community.roles);
    setBanner(
      submitBanner,
      "info",
      '<div><strong>Invite link needed:</strong> Open this page using a board invite link (for example <span class="cf-mono">/b/your-board/submit/token</span>) to submit a story.</div>'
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

  if (cancelUploadBtn) {
    cancelUploadBtn.addEventListener("click", () => {
      if (uploadAbortController) {
        uploadAbortController.abort();
        uploadAbortController = null;
      }
      if (photoProgressWrap) photoProgressWrap.hidden = true;
      photoUploadStatus.textContent = "Photo upload cancelled.";
      submitBtn.disabled = false;
    });
  }

  async function startPhotoUpload(file) {
    if (!file) return;
    lastSelectedFile = file;
    if (photoUploadErrorBox) photoUploadErrorBox.hidden = true;

    const check = validateImageFile(file);
    if (!check.ok) {
      photoFileInput.setCustomValidity(check.error);
      photoFileInput.classList.add("user-invalid-fallback");
      photoFileInput.setAttribute("aria-invalid", "true");
      photoUploadStatus.textContent = "";
      if (photoUploadErrorText) photoUploadErrorText.textContent = check.error;
      if (photoUploadErrorBox) photoUploadErrorBox.hidden = false;
      uploadedMedia = null;
      return;
    }

    photoFileInput.setCustomValidity("");
    if (localObjectUrl) URL.revokeObjectURL(localObjectUrl);
    localObjectUrl = URL.createObjectURL(file);
    photoPreviewImg.src = localObjectUrl;
    photoPreviewMeta.textContent = `${file.name} (${Math.round(file.size / 1024)} KB)`;
    photoPreviewWrap.hidden = false;

    if (!slug) {
      photoUploadStatus.textContent = "Preview ready locally. A board slug and invite link are required to upload.";
      return;
    }

    if (uploadAbortController) uploadAbortController.abort();
    uploadAbortController = new AbortController();

    if (photoProgressWrap) photoProgressWrap.hidden = false;
    if (photoProgressBar) photoProgressBar.value = 5;
    if (photoProgressPct) photoProgressPct.textContent = "5%";
    photoUploadStatus.textContent = "Uploading and stripping EXIF metadata...";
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
      photoPreviewMeta.textContent = `Uploaded (${dims}${kb}, EXIF stripped)`;
      photoUploadStatus.textContent = "Photo uploaded and ready.";
    } catch (err) {
      uploadedMedia = null;
      if (err && err.name === "AbortError") {
        photoUploadStatus.textContent = "Photo upload cancelled.";
      } else {
        photoUploadStatus.textContent = "";
        if (photoUploadErrorText) photoUploadErrorText.textContent = err?.message || "Photo upload failed. Please retry.";
        if (photoUploadErrorBox) photoUploadErrorBox.hidden = false;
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

  submitAnotherBtn.addEventListener("click", () => {
    clearStoryDraft(slug);
    form.reset();
    clearPhoto();
    quoteCount.textContent = "0";
    guardianRow.hidden = true;
    guardianCheck.required = false;
    successPanel.hidden = true;
    form.hidden = false;
    submitBanner.hidden = true;
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    submitBanner.hidden = true;

    if (!slug) {
      setBanner(submitBanner, "error", "<div>Board slug is missing. Please open this form from your board invite link.</div>");
      return;
    }

    const ytRaw = youtubeInput.value.trim();
    const yt = ytRaw ? youtubeId(ytRaw) : null;
    if (ytRaw && !yt) {
      youtubeInput.setCustomValidity("Please enter a valid YouTube link.");
    } else {
      youtubeInput.setCustomValidity("");
    }

    if (personConsentStatus && personConsentStatus.value !== "yes") {
      if (personConsentWarning) personConsentWarning.hidden = false;
      personConsentStatus.focus();
      setBanner(submitBanner, "error", "<div>Everyone named or pictured must agree before sending this story for review.</div>");
      return;
    }

    if (!form.checkValidity()) {
      form.querySelectorAll("input, select, textarea").forEach((el) => {
        if (!el.checkValidity()) {
          el.classList.add("user-invalid-fallback");
          el.setAttribute("aria-invalid", "true");
        }
      });
      const firstInvalid = form.querySelector(":invalid");
      firstInvalid?.focus();
      setBanner(submitBanner, "error", "<div>Please complete all required story fields and consent checkboxes.</div>");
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
        const res = await fetch(`/api/stories/${encodeURIComponent(editId)}`, {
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
    submitBtn.textContent = "Submitting...";
    try {
      await apiFetch(`/api/boards/${encodeURIComponent(slug)}/stories`, {
        method: "POST",
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
        body: payload,
        onBeforeSessionExpired: persistDraft,
      });

      clearStoryDraft(slug);
      notifySaved("Story submitted for review.");
      window.goatcounter?.count({
        path: "story-submit",
        title: "Story Submitted",
        event: true,
      });
      form.hidden = true;
      successPanel.hidden = false;
      successPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      if (err?.status === 401) {
        persistDraft();
        setBanner(
          submitBanner,
          "info",
          "<div><strong>Session expired.</strong> Your draft is saved on this device. Sign in again to submit.</div>"
        );
        return;
      }
      const errCode = err?.code || "";
      if (errCode === "INVITE_INVALID" || errCode === "INVITE_EXPIRED" || errCode === "INVITE_LIMIT_REACHED") {
        form.hidden = true;
        if (inviteDeadPanel) {
          inviteDeadPanel.hidden = false;
          document.getElementById("inviteDeadDetail").textContent = err?.message || "";
        }
        return;
      }
      if (errCode === "QUOTA_EXCEEDED" || errCode === "BOARD_FULL") {
        form.hidden = true;
        if (boardFullPanel) {
          boardFullPanel.hidden = false;
          document.getElementById("boardFullDetail").textContent = err?.message || "";
        }
        return;
      }
      const reqNote = err?.requestId ? ` (Error ID: ${esc(err.requestId)})` : "";
      setBanner(
        submitBanner,
        "error",
        `<div><strong>Could not submit story:</strong> ${esc(err?.message || "Unable to submit story.")}${reqNote}</div>`
      );
      notifyFailed(err?.message || "Could not submit story.", err?.requestId || "");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = isEditMode ? "Save changes" : "Submit story for review";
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
      const res = await fetch(`/api/stories/${encodeURIComponent(editId)}`, {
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
        setBanner(submitBanner, "error", `<div><strong>Could not load story:</strong> ${esc(data?.error?.message || `Error (${res.status})`)}</div>`);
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
