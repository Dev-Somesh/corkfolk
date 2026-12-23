/**
 * Shared UI components for Corkfolk:
 * toasts, modal dialogs / bottom sheets, empty states, status/plan/role tags, and loading skeletons.
 * Zero em dashes.
 */

import { esc } from "./sanitize.js";

const STATUS_LABELS = {
  draft: "Draft",
  waiting_consent: "Waiting for consent",
  pending_review: "In review",
  published: "Published",
  archived: "Archived",
  taken_down: "Taken down",
};

const PLAN_LABELS = {
  free: "Free",
  pro: "Pro",
  team: "Team",
  trial: "Trial",
};

const SYSTEM_ROLE_LABELS = {
  super_admin: "Super Admin",
  owner: "Owner",
  admin: "Admin",
  contributor: "Contributor",
  viewer: "Viewer",
};

function getToastRegion() {
  let region = document.querySelector(".cf-toast-region");
  if (!region) {
    region = document.createElement("div");
    region.className = "cf-toast-region";
    region.setAttribute("role", "region");
    region.setAttribute("aria-label", "Notifications");
    region.setAttribute("aria-live", "polite");
    document.body.appendChild(region);
  }
  return region;
}

/**
 * Show a non-intrusive toast notification.
 * @param {{ type?: 'success'|'error'|'info'|'undo', message: string, actionLabel?: string, onAction?: () => void, duration?: number }} opts
 */
export function showToast(opts) {
  const {
    type = "info",
    message = "",
    actionLabel = "",
    onAction,
    duration = type === "undo" ? 6000 : 4500,
  } = opts || {};

  const region = getToastRegion();
  const toast = document.createElement("div");
  toast.className = "cf-toast";
  toast.dataset.type = type;

  const accent = document.createElement("span");
  accent.className = "cf-toast-accent";
  accent.setAttribute("aria-hidden", "true");
  toast.appendChild(accent);

  const msgEl = document.createElement("span");
  msgEl.className = "cf-toast-msg";
  msgEl.textContent = String(message);
  toast.appendChild(msgEl);

  let timer = null;
  const close = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    toast.remove();
  };

  if (actionLabel && typeof onAction === "function") {
    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = "cf-toast-action";
    actionBtn.textContent = actionLabel;
    actionBtn.addEventListener("click", () => {
      close();
      onAction();
    });
    toast.appendChild(actionBtn);
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "cf-toast-close";
  closeBtn.setAttribute("aria-label", "Dismiss notification");
  closeBtn.innerHTML = "&times;";
  closeBtn.addEventListener("click", close);
  toast.appendChild(closeBtn);

  const startTimer = () => {
    if (duration > 0 && !timer) {
      timer = setTimeout(close, duration);
    }
  };
  const pauseTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  toast.addEventListener("mouseenter", pauseTimer);
  toast.addEventListener("mouseleave", startTimer);
  toast.addEventListener("focusin", pauseTimer);
  toast.addEventListener("focusout", startTimer);

  region.appendChild(toast);
  startTimer();
  return { element: toast, close };
}

/**
 * Open a native modal <dialog> (styled as a bottom sheet on mobile when sheetOnMobile is true).
 */
export function openDialog({
  title,
  body,
  actions = [],
  dismissible = true,
  sheetOnMobile = true,
  contentNode = null,
}) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = sheetOnMobile ? "cf-dialog cf-sheet" : "cf-dialog";
    const titleId = `cf-dlg-${Math.random().toString(36).slice(2, 9)}`;
    dialog.setAttribute("aria-labelledby", titleId);
    if (dismissible) {
      dialog.setAttribute("closedby", "any");
    } else {
      dialog.setAttribute("closedby", "none");
    }

    const head = document.createElement("div");
    head.className = "cf-dialog-head";
    const h2 = document.createElement("h2");
    h2.id = titleId;
    h2.textContent = String(title || "");
    head.appendChild(h2);

    if (dismissible) {
      const xBtn = document.createElement("button");
      xBtn.type = "button";
      xBtn.className = "cf-close-btn";
      xBtn.setAttribute("aria-label", "Close dialog");
      xBtn.innerHTML = "&times;";
      xBtn.addEventListener("click", () => dialog.close(""));
      head.appendChild(xBtn);
    }

    const bodyEl = document.createElement("div");
    bodyEl.className = "cf-dialog-body";
    if (body) {
      const p = document.createElement("p");
      p.style.margin = "0";
      p.style.color = "var(--muted)";
      p.textContent = String(body);
      bodyEl.appendChild(p);
    }
    if (contentNode) {
      bodyEl.appendChild(contentNode);
    }

    const foot = document.createElement("div");
    foot.className = "cf-dialog-foot";
    const buttons = [];
    for (const act of actions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = act.variant === "danger"
        ? "btn-primary btn-danger"
        : act.variant === "primary"
          ? "btn-primary"
          : "btn-ghost";
      btn.textContent = act.label;
      if (act.autofocus) btn.autofocus = true;
      if (act.disabled) btn.disabled = true;
      btn.addEventListener("click", () => {
        if (typeof act.onClick === "function") {
          act.onClick(dialog);
        } else {
          dialog.close(act.value ?? "");
        }
      });
      foot.appendChild(btn);
      buttons.push({ act, btn });
    }

    dialog.appendChild(head);
    dialog.appendChild(bodyEl);
    if (actions.length > 0) dialog.appendChild(foot);

    if (!dismissible) {
      dialog.addEventListener("cancel", (e) => {
        e.preventDefault();
      });
    }

    dialog.addEventListener("close", () => {
      const val = dialog.returnValue || "";
      dialog.returnValue = "";
      dialog.remove();
      resolve(val);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

/** Confirmation dialog. Puts autofocus on the safe Cancel button when danger is true. */
export async function confirmDialog({
  title,
  body,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
}) {
  const result = await openDialog({
    title,
    body,
    actions: [
      { label: cancelLabel, value: "cancel", variant: "ghost", autofocus: danger },
      { label: confirmLabel, value: "confirm", variant: danger ? "danger" : "primary", autofocus: !danger },
    ],
  });
  return result === "confirm";
}

/** Typed confirmation dialog (e.g. type board name to delete). */
export async function typedConfirmDialog({
  title,
  body,
  expectedText,
  inputLabel,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
}) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  wrap.style.marginTop = "14px";
  wrap.style.marginBottom = "0";

  const inputId = `cf-typed-${Math.random().toString(36).slice(2, 9)}`;
  const label = document.createElement("label");
  label.setAttribute("for", inputId);
  label.textContent = inputLabel || `Type ${expectedText}`;

  const input = document.createElement("input");
  input.type = "text";
  input.id = inputId;
  input.autocomplete = "off";
  input.placeholder = expectedText;

  wrap.appendChild(label);
  wrap.appendChild(input);

  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "cf-dialog cf-sheet";
    const titleId = `cf-tdlg-${Math.random().toString(36).slice(2, 9)}`;
    dialog.setAttribute("aria-labelledby", titleId);
    dialog.setAttribute("closedby", "any");

    const head = document.createElement("div");
    head.className = "cf-dialog-head";
    const h2 = document.createElement("h2");
    h2.id = titleId;
    h2.textContent = title;
    const xBtn = document.createElement("button");
    xBtn.type = "button";
    xBtn.className = "cf-close-btn";
    xBtn.setAttribute("aria-label", "Close dialog");
    xBtn.innerHTML = "&times;";
    xBtn.addEventListener("click", () => dialog.close("cancel"));
    head.append(h2, xBtn);

    const bodyEl = document.createElement("div");
    bodyEl.className = "cf-dialog-body";
    const p = document.createElement("p");
    p.style.margin = "0";
    p.style.color = "var(--muted)";
    p.textContent = body;
    bodyEl.append(p, wrap);

    const foot = document.createElement("div");
    foot.className = "cf-dialog-foot";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn-ghost";
    cancelBtn.textContent = cancelLabel;
    cancelBtn.autofocus = true;
    cancelBtn.addEventListener("click", () => dialog.close("cancel"));

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "btn-primary btn-danger";
    confirmBtn.textContent = confirmLabel;
    confirmBtn.disabled = true;
    confirmBtn.addEventListener("click", () => dialog.close("confirm"));

    input.addEventListener("input", () => {
      confirmBtn.disabled = input.value.trim() !== String(expectedText).trim();
    });

    foot.append(cancelBtn, confirmBtn);
    dialog.append(head, bodyEl, foot);
    dialog.addEventListener("close", () => {
      const ok = dialog.returnValue === "confirm";
      dialog.returnValue = "";
      dialog.remove();
      resolve(ok);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

/** Unsaved changes dialog returning 'keep' | 'discard' | 'save'. */
export async function unsavedChangesDialog({
  title = "Leave without saving?",
  body = "You have changes that are not saved yet.",
  keepLabel = "Keep editing",
  discardLabel = "Discard",
  saveLabel = "Save and leave",
} = {}) {
  const result = await openDialog({
    title,
    body,
    actions: [
      { label: keepLabel, value: "keep", variant: "ghost", autofocus: true },
      { label: discardLabel, value: "discard", variant: "danger" },
      { label: saveLabel, value: "save", variant: "primary" },
    ],
  });
  return result || "keep";
}

/** Session expired dialog. */
export async function sessionExpiredDialog({
  title = "Your session ended",
  body = "For your safety we signed you out after a while away. Sign in again and we will bring you back here.",
  actionLabel = "Sign in again",
  loginUrl = "/login.html",
} = {}) {
  const result = await openDialog({
    title,
    body,
    dismissible: false,
    actions: [
      {
        label: actionLabel,
        value: "signin",
        variant: "primary",
        autofocus: true,
        onClick: (dlg) => {
          dlg.close("signin");
          if (typeof window !== "undefined" && loginUrl) {
            const next = encodeURIComponent(window.location.pathname + window.location.search);
            window.location.href = `${loginUrl}?next=${next}`;
          }
        },
      },
    ],
  });
  return result === "signin";
}

/** Render an empty state block. */
export function renderEmptyState({ icon = "📌", title, body, actionLabel, actionHref, onAction }) {
  const el = document.createElement("div");
  el.className = "cf-empty";

  const iconEl = document.createElement("div");
  iconEl.className = "cf-empty-icon";
  iconEl.setAttribute("aria-hidden", "true");
  iconEl.textContent = icon;

  const h = document.createElement("h2");
  h.className = "cf-empty-title";
  h.textContent = String(title || "");

  const p = document.createElement("p");
  p.className = "cf-empty-body";
  p.textContent = String(body || "");

  el.append(iconEl, h, p);

  if (actionLabel) {
    if (actionHref) {
      const a = document.createElement("a");
      a.className = "btn-primary";
      a.href = actionHref;
      a.textContent = actionLabel;
      el.appendChild(a);
    } else if (typeof onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-primary";
      btn.textContent = actionLabel;
      btn.addEventListener("click", onAction);
      el.appendChild(btn);
    }
  }
  return el;
}

/** Render a story status tag HTML string. */
export function statusTagHtml(status) {
  const key = String(status || "draft").toLowerCase();
  const label = STATUS_LABELS[key] || key;
  return `<span class="cf-tag" data-status="${esc(key)}"><span class="cf-tag-dot" aria-hidden="true"></span>${esc(label)}</span>`;
}

export function renderStatusTag(status) {
  const tpl = document.createElement("template");
  tpl.innerHTML = statusTagHtml(status);
  return tpl.content.firstElementChild;
}

/** Render a plan tag HTML string. */
export function planTagHtml(plan, customLabel = "") {
  const key = String(plan || "free").toLowerCase();
  const label = customLabel || PLAN_LABELS[key] || key;
  return `<span class="cf-tag" data-plan="${esc(key)}">${esc(label)}</span>`;
}

export function renderPlanTag(plan, customLabel = "") {
  const tpl = document.createElement("template");
  tpl.innerHTML = planTagHtml(plan, customLabel);
  return tpl.content.firstElementChild;
}

/**
 * Render a role tag using system role styling or configurable roleTone().
 */
export function roleTagHtml(roleOrId, roles = null) {
  const raw = String(roleOrId || "viewer").trim();
  const key = raw.toLowerCase();

  if (key === "super_admin" || key === "owner" || key === "admin") {
    return `<span class="cf-tag" data-role="${esc(key)}">${esc(SYSTEM_ROLE_LABELS[key])}</span>`;
  }

  let label = SYSTEM_ROLE_LABELS[key] || raw;
  let tone = 0;

  if (typeof window !== "undefined" && typeof window.roleOf === "function") {
    const found = window.roleOf(raw, roles);
    if (found?.label) label = found.label;
  } else if (Array.isArray(roles)) {
    const found = roles.find((r) => r && (r.id === raw || r.slug === raw));
    if (found?.label) label = found.label;
  }

  if (typeof window !== "undefined" && typeof window.roleTone === "function") {
    tone = Number(window.roleTone(raw, roles)) || 0;
  } else if (key === "contributor") {
    tone = 1;
  }

  return `<span class="cf-tag" data-tone="${esc(String(tone % 4))}">${esc(label)}</span>`;
}

export function renderRoleTag(roleOrId, roles = null) {
  const tpl = document.createElement("template");
  tpl.innerHTML = roleTagHtml(roleOrId, roles);
  return tpl.content.firstElementChild;
}

/** Render a loading skeleton ('board' or 'table'). */
export function renderSkeleton({ kind = "board", count = 3 } = {}) {
  const wrap = document.createElement("div");
  wrap.setAttribute("aria-busy", "true");
  wrap.setAttribute("aria-label", "Loading");

  if (kind === "table") {
    wrap.className = "cf-skeleton-table";
    for (let i = 0; i < count; i++) {
      const row = document.createElement("div");
      row.className = "cf-skeleton-row";
      row.innerHTML =
        '<span class="cf-skeleton-block cf-skeleton-avatar"></span>' +
        '<span class="cf-skeleton-block" style="width:28%"></span>' +
        '<span class="cf-skeleton-block" style="width:22%"></span>' +
        '<span class="cf-skeleton-block" style="width:18%;margin-left:auto"></span>';
      wrap.appendChild(row);
    }
    return wrap;
  }

  wrap.className = "cf-skeleton-grid";
  for (let i = 0; i < count; i++) {
    const card = document.createElement("div");
    card.className = "cf-skeleton-card";
    card.innerHTML =
      '<span class="cf-skeleton-block cf-skeleton-img"></span>' +
      '<span class="cf-skeleton-block" style="width:76%"></span>' +
      '<span class="cf-skeleton-block" style="width:48%"></span>';
    wrap.appendChild(card);
  }
  return wrap;
}
