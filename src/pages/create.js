import {
  isConfigured,
  getSession,
  getAccessToken,
  getFreshAccessToken,
  refreshSession,
} from "/src/lib/auth.js";
import { getTemplates } from "/src/lib/templates.js";
import { esc } from "/src/lib/sanitize.js";
import { initChrome } from "/src/lib/chrome.js";
import { authedFetch } from "/src/lib/api.js";
import { renderErrorScreen, sessionExpiredDialog, showToast } from "/src/lib/ui.js";

const BOARD_SLUG_RE = /^[a-z0-9][a-z0-9-]{2,48}[a-z0-9]$/;
const ROLE_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export function toAsciiBoardSlug(raw) {
  let s = String(raw || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  if (s.length > 0 && s.length < 4) {
    s = (s + "-board").slice(0, 50).replace(/-+$/g, "");
  }
  return s;
}

export function toAsciiRoleSlug(raw, fallback = "member") {
  let s = String(raw || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/-+$/g, "")
    .slice(0, 32);
  if (!s || s === "all") {
    s = s === "all" ? "all-role" : fallback;
  }
  return s;
}

function initAccessibleValidation(root = document) {
  const announcer = document.createElement("div");
  announcer.setAttribute("aria-live", "polite");
  announcer.className = "visually-hidden";
  document.body.append(announcer);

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

async function init() {
  initAccessibleValidation(document);

  let session = getSession();
  if (!session) {
    session = await refreshSession();
  }

  const authPrompt = document.getElementById("authPrompt");
  const form = document.getElementById("createBoardForm");
  const navAccountLink = document.getElementById("navAccountLink");
  const createBanner = document.getElementById("createBanner");
  const configured = isConfigured();

  if (navAccountLink) {
    navAccountLink.hidden = !configured;
  }

  if (!session) {
    if (!configured && authPrompt) {
      authPrompt.innerHTML =
        '<div><strong>Accounts open soon:</strong> Hosted board creation is not open yet. <a href="/index.html#early">Request early access</a> on the home page, or explore the <a href="/board.html">demo board</a> and <a href="/map.html">demo map</a>.<div class="cf-actions-row"><a class="btn-primary" href="/index.html#early">Get early access</a><a class="btn-ghost" href="/board.html">Explore demo board</a></div></div>';
    }
    authPrompt.hidden = false;
    form.hidden = true;
    return;
  }

  if (navAccountLink) {
    navAccountLink.hidden = false;
    navAccountLink.textContent = session.user?.email || "Account";
    navAccountLink.href = "/login.html?next=/create.html";
  }

  authPrompt.hidden = true;
  form.hidden = false;
  const onboardingBar = document.getElementById("onboardingBar");
  const workspaceSelect = document.getElementById("onboardingWorkspace");
  const newWorkspaceName = document.getElementById("newWorkspaceName");
  const createWorkspaceInlineBtn = document.getElementById("createWorkspaceInlineBtn");
  const boardLimitNotice = document.getElementById("boardLimitNotice");
  const boardLimitText = document.getElementById("boardLimitText");
  const submitBtn = document.getElementById("createSubmitBtn");
  const loadedWorkspaces = new Map();

  const syncBoardLimitState = () => {
    const selectedId = workspaceSelect?.value || "";
    const ws = loadedWorkspaces.get(selectedId);
    const used = Number(ws?.usage?.boards ?? 0);
    const max = Number(ws?.limits?.boards ?? 0);
    const atLimit = max > 0 && used >= max;
    if (boardLimitNotice) boardLimitNotice.hidden = !atLimit;
    if (atLimit && boardLimitText) {
      boardLimitText.textContent = `${ws.name} uses ${used} of ${max} boards on the current plan. Paid plans with more boards are coming after the beta.`;
    }
    if (submitBtn) submitBtn.disabled = atLimit;
  };

  workspaceSelect?.addEventListener("change", syncBoardLimitState);

  if (onboardingBar) {
    onboardingBar.hidden = false;
    const token = getAccessToken();
    if (token) {
      fetch("/api/workspaces", {
        headers: { Authorization: `Bearer ${token}` },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!data?.workspaces?.length || !workspaceSelect) return;
          data.workspaces.forEach((w) => loadedWorkspaces.set(w.id, w));
          workspaceSelect.innerHTML = data.workspaces
            .map((w) => `<option value="${esc(w.id)}">${esc(w.name)}${w.is_personal ? " (Personal)" : ""}</option>`)
            .join("");
          syncBoardLimitState();
        })
        .catch(() => {});
    }
    createWorkspaceInlineBtn?.addEventListener("click", async () => {
      const wsName = newWorkspaceName?.value.trim();
      const jwt = getAccessToken();
      if (!wsName || !jwt) return;
      createWorkspaceInlineBtn.disabled = true;
      try {
        const res = await fetch("/api/workspaces", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt}` },
          body: JSON.stringify({ name: wsName }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.workspace && workspaceSelect) {
          loadedWorkspaces.set(data.workspace.id, data.workspace);
          const opt = document.createElement("option");
          opt.value = data.workspace.id;
          opt.textContent = data.workspace.name;
          workspaceSelect.append(opt);
          workspaceSelect.value = data.workspace.id;
          if (newWorkspaceName) newWorkspaceName.value = "";
          syncBoardLimitState();
          setBanner(createBanner, "success", `<div>Workspace <strong>${esc(data.workspace.name)}</strong> created. Now customize your first board below.</div>`);
        }
      } finally {
        createWorkspaceInlineBtn.disabled = false;
      }
    });
  }

  const templates = getTemplates();
  const templateSelect = document.getElementById("templateKey");
  const titleInput = document.getElementById("boardTitle");
  const slugInput = document.getElementById("boardSlug");
  const slugPreview = document.getElementById("slugPreview");
  const taglineInput = document.getElementById("boardTagline");
  const storyNounInput = document.getElementById("storyNoun");
  const rolesContainer = document.getElementById("rolesContainer");
  const addRoleBtn = document.getElementById("addRoleBtn");
  const visibilitySelect = document.getElementById("visibility");
  const contactEmailInput = document.getElementById("contactEmail");
  const allowIndexingInput = document.getElementById("allowIndexing");

  let slugManuallyEdited = false;
  let roles = [];

  Object.entries(templates).forEach(([key, tpl]) => {
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = tpl.label || key;
    templateSelect.append(opt);
  });
  if (templates.community) templateSelect.value = "community";

  function updateSlugPreview() {
    const val = slugInput.value.trim();
    slugPreview.textContent = val ? `/b/${val}` : "/b/your-board";
  }

  function renderRoles() {
    rolesContainer.innerHTML = "";
    roles.forEach((role, idx) => {
      const row = document.createElement("div");
      row.className = "cf-role-row";
      row.innerHTML = `
        <input type="text" aria-label="Role icon" data-field="icon" data-idx="${idx}" maxlength="8" value="${esc(role.icon || "✦")}" placeholder="🙂" />
        <input type="text" aria-label="Role singular label" data-field="label" data-idx="${idx}" maxlength="32" required value="${esc(role.label || "")}" placeholder="Member" />
        <input type="text" aria-label="Role plural label" data-field="plural" data-idx="${idx}" maxlength="36" required value="${esc(role.plural || "")}" placeholder="Members" />
        <input type="text" aria-label="Role ASCII slug" data-field="slug" data-idx="${idx}" maxlength="32" required pattern="^[a-z0-9][a-z0-9_\\-]{0,31}$" value="${esc(role.slug || "")}" placeholder="member" />
        <select aria-label="Role badge tone" data-field="tone" data-idx="${idx}">
          <option value="0" ${Number(role.tone) === 0 ? "selected" : ""}>Sky</option>
          <option value="1" ${Number(role.tone) === 1 ? "selected" : ""}>Mint</option>
          <option value="2" ${Number(role.tone) === 2 ? "selected" : ""}>Warm</option>
          <option value="3" ${Number(role.tone) === 3 ? "selected" : ""}>Rose</option>
        </select>
        <button type="button" class="btn-ghost btn-sm" data-remove-role="${idx}" ${roles.length <= 1 ? "disabled" : ""} aria-label="Remove role ${esc(role.label || String(idx + 1))}">Remove</button>
      `;
      rolesContainer.append(row);
    });
  }

  function applyTemplate(key) {
    const tpl = templates[key];
    if (!tpl) return;
    taglineInput.value = tpl.tagline || "stories, pinned where they happened";
    storyNounInput.value = tpl.storyNoun || "story";
    roles = (tpl.roles || []).map((r, i) => ({
      slug: toAsciiRoleSlug(r.slug || r.id || r.label, `role-${i + 1}`),
      label: r.label || "Member",
      plural: r.plural || `${r.label || "Member"}s`,
      formLabel: r.formLabel || "",
      icon: r.icon || "✦",
      tone: Number.isFinite(Number(r.tone)) ? Number(r.tone) % 4 : i % 4,
      _slugEdited: true,
    }));
    if (roles.length === 0) {
      roles = [{ slug: "member", label: "Member", plural: "Members", icon: "🙂", tone: 0, _slugEdited: true }];
    }
    renderRoles();
  }

  applyTemplate(templateSelect.value);

  templateSelect.addEventListener("change", () => {
    applyTemplate(templateSelect.value);
  });

  titleInput.addEventListener("input", () => {
    if (!slugManuallyEdited) {
      slugInput.value = toAsciiBoardSlug(titleInput.value);
      updateSlugPreview();
    }
  });

  slugInput.addEventListener("input", () => {
    slugManuallyEdited = slugInput.value.trim().length > 0;
    const cleaned = slugInput.value
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .slice(0, 50);
    if (cleaned !== slugInput.value) {
      slugInput.value = cleaned;
    }
    updateSlugPreview();
  });

  rolesContainer.addEventListener("input", (e) => {
    const target = e.target;
    const idx = Number(target.dataset?.idx);
    const field = target.dataset?.field;
    if (!Number.isInteger(idx) || !field || !roles[idx]) return;

    if (field === "tone") {
      roles[idx].tone = Number(target.value) || 0;
      return;
    }

    roles[idx][field] = target.value;
    if (field === "label" && !roles[idx]._slugEdited) {
      const nextSlug = toAsciiRoleSlug(target.value, `role-${idx + 1}`);
      roles[idx].slug = nextSlug;
      const slugEl = rolesContainer.querySelector(`input[data-field="slug"][data-idx="${idx}"]`);
      if (slugEl) slugEl.value = nextSlug;
    }
    if (field === "slug") {
      roles[idx]._slugEdited = true;
      const sanitized = target.value
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "")
        .slice(0, 32);
      if (sanitized !== target.value) {
        target.value = sanitized;
      }
      roles[idx].slug = sanitized;
    }
  });

  rolesContainer.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-role]");
    if (!btn || roles.length <= 1) return;
    const idx = Number(btn.dataset.removeRole);
    roles.splice(idx, 1);
    renderRoles();
  });

  addRoleBtn.addEventListener("click", () => {
    const n = roles.length + 1;
    roles.push({
      slug: `role-${n}`,
      label: `Role ${n}`,
      plural: `Role ${n}s`,
      icon: "✦",
      tone: (n - 1) % 4,
      _slugEdited: false,
    });
    renderRoles();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    createBanner.hidden = true;

    const cleanSlug = toAsciiBoardSlug(slugInput.value);
    slugInput.value = cleanSlug;
    updateSlugPreview();

    if (!titleInput.checkValidity() || !BOARD_SLUG_RE.test(cleanSlug) || (contactEmailInput.value && !contactEmailInput.checkValidity())) {
      if (!BOARD_SLUG_RE.test(cleanSlug)) {
        slugInput.setCustomValidity("Use 4 to 50 lowercase ASCII letters, digits, or hyphens.");
      } else {
        slugInput.setCustomValidity("");
      }
      [titleInput, slugInput, contactEmailInput].forEach((el) => {
        if (!el.checkValidity()) {
          el.classList.add("user-invalid-fallback");
          el.setAttribute("aria-invalid", "true");
        }
      });
      const firstBad = form.querySelector(":invalid") || slugInput;
      firstBad.focus();
      return;
    }
    slugInput.setCustomValidity("");

    const seenSlugs = new Set();
    const normalizedRoles = [];
    for (let i = 0; i < roles.length; i++) {
      const r = roles[i];
      const rSlug = toAsciiRoleSlug(r.slug || r.label, `role-${i + 1}`);
      if (!ROLE_SLUG_RE.test(rSlug) || rSlug === "all") {
        setBanner(createBanner, "error", `<div>Role "${esc(r.label || rSlug)}" has an invalid slug. Use lowercase ASCII letters, numbers, hyphens, or underscores (not "all").</div>`);
        return;
      }
      if (seenSlugs.has(rSlug)) {
        setBanner(createBanner, "error", `<div>Duplicate role slug "${esc(rSlug)}". Each role slug must be unique.</div>`);
        return;
      }
      seenSlugs.add(rSlug);
      const label = String(r.label || "").trim();
      const plural = String(r.plural || `${label}s`).trim();
      if (!label || !plural) {
        setBanner(createBanner, "error", "<div>Every role needs both a singular label and a plural label.</div>");
        return;
      }
      normalizedRoles.push({
        id: rSlug,
        slug: rSlug,
        label: label.slice(0, 32),
        plural: plural.slice(0, 36),
        ...(r.formLabel ? { formLabel: String(r.formLabel).trim() } : {}),
        icon: String(r.icon || "✦").trim() || "✦",
        tone: Math.abs(Number(r.tone) || 0) % 4,
      });
    }

    const token = await getFreshAccessToken();
    if (!token) {
      sessionExpiredDialog();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Creating board...";
    try {
      const res = await authedFetch("/api/boards", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          slug: cleanSlug,
          title: titleInput.value.trim(),
          tagline: taglineInput.value.trim() || undefined,
          storyNoun: storyNounInput.value.trim() || undefined,
          templateKey: templateSelect.value || "community",
          visibility: visibilitySelect.value || "unlisted",
          allowIndexing: Boolean(allowIndexingInput.checked),
          contactEmail: contactEmailInput.value.trim() || undefined,
          workspaceId: workspaceSelect?.value || undefined,
          roles: normalizedRoles,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const requestId = String(data?.error?.requestId || res.headers.get("x-request-id") || "");
        if (res.status === 401) {
          sessionExpiredDialog();
        } else if (res.status === 403) {
          renderErrorScreen(403, { container: document.getElementById("main-content") });
        } else if (res.status >= 500) {
          showToast({
            type: "error",
            message: `Could not create the board. Try again in a moment.${requestId ? ` Error ID: ${requestId}` : ""}`,
          });
        } else {
          setBanner(createBanner, "error", `<div><strong>Could not create board:</strong> ${esc(data?.error?.message || `Error (${res.status})`)}</div>`);
        }
        return;
      }
      const createdSlug = data?.board?.slug || cleanSlug;
      window.goatcounter?.count({
        path: "board-create",
        title: "Board Created",
        event: true,
      });
      window.location.assign(`/b/${encodeURIComponent(createdSlug)}/admin?welcome=1`);
    } catch (err) {
      showToast({ type: "error", message: "Could not reach Corkfolk. Check your connection and try again." });
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Create board & open admin";
    }
  });
}

if (typeof document !== "undefined") {
  initChrome({ mode: "auto", currentPage: "create.html" });
  init();
}
