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

const SVG_OPEN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false">';
const TOAST_ICONS = {
  success: `${SVG_OPEN}<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.6 2.5L16 9.5"/></svg>`,
  error: `${SVG_OPEN}<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><path d="M12 16.5h.01"/></svg>`,
  info: `${SVG_OPEN}<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><path d="M12 7.5h.01"/></svg>`,
  undo: `${SVG_OPEN}<rect x="3.5" y="4.5" width="17" height="4" rx="1"/><path d="M5 8.5v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-10"/><path d="M10 12.5h4"/></svg>`,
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

  const iconEl = document.createElement("span");
  iconEl.className = "cf-toast-icon";
  iconEl.setAttribute("aria-hidden", "true");
  iconEl.innerHTML = TOAST_ICONS[type] || TOAST_ICONS.info;
  toast.appendChild(iconEl);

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
  variant = "",
}) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = [
      "cf-dialog",
      sheetOnMobile ? "cf-sheet" : "",
      variant === "confirm" ? "cf-dialog--confirm" : "",
    ].filter(Boolean).join(" ");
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

    const restoreFocus = manageDialogFocus(dialog);
    dialog.addEventListener("close", () => {
      const val = dialog.returnValue || "";
      dialog.returnValue = "";
      dialog.remove();
      restoreFocus();
      resolve(val);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keep Tab inside an open dialog and hand focus back to whatever opened it.
 * Escape closing comes from the native <dialog> (blocked for non-dismissible ones).
 * Returns a function to call after the dialog closes.
 */
export function manageDialogFocus(dialog) {
  const opener = typeof document !== "undefined" ? document.activeElement : null;
  dialog.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const items = Array.from(dialog.querySelectorAll(FOCUSABLE)).filter((el) => !el.hidden);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
  return () => {
    if (opener && typeof opener.focus === "function" && opener.isConnected) {
      opener.focus();
    }
  };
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
    variant: "confirm",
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
    dialog.className = "cf-dialog cf-sheet cf-dialog--confirm";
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
    const restoreFocus = manageDialogFocus(dialog);
    dialog.addEventListener("close", () => {
      const ok = dialog.returnValue === "confirm";
      dialog.returnValue = "";
      dialog.remove();
      restoreFocus();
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
    variant: "confirm",
    actions: [
      { label: keepLabel, value: "keep", variant: "ghost", autofocus: true },
      { label: discardLabel, value: "discard", variant: "danger" },
      { label: saveLabel, value: "save", variant: "primary" },
    ],
  });
  return result || "keep";
}

/** Session expired dialog. Mention the kept draft only when the page really kept one. */
export async function sessionExpiredDialog({
  title = "You've been signed out",
  body = "",
  draftSaved = false,
  actionLabel = "Sign in again",
  loginUrl = "/login.html",
} = {}) {
  const text =
    body ||
    `For your safety we signed you out. Sign in again and we'll bring you back here.${
      draftSaved ? " Your draft is saved on this device." : ""
    }`;
  const result = await openDialog({
    title,
    body: text,
    dismissible: false,
    variant: "confirm",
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

/** Delete board confirmation: type the board name to unlock the button. */
export function deleteBoardDialog({ boardName, confirmText = "", storyCount = null } = {}) {
  const name = String(boardName || "this board");
  const typed = String(confirmText || name);
  const stories =
    typeof storyCount === "number"
      ? `${storyCount} ${storyCount === 1 ? "story" : "stories"}`
      : "every story";
  return typedConfirmDialog({
    title: `Delete ${name}?`,
    body: `This deletes ${stories}, their photos and consent records. Members lose access straight away.`,
    expectedText: typed,
    inputLabel: `Type ${typed} to confirm`,
    confirmLabel: "Delete board",
  });
}

const STATE_ICONS = {
  pin: `${SVG_OPEN}<path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11Z"/><circle cx="12" cy="10" r="2.2"/></svg>`,
  lock: `${SVG_OPEN}<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>`,
  unplugged: `${SVG_OPEN}<path d="m4 20 3.5-3.5"/><path d="M14.5 6.5 18 3"/><path d="m9 11 4 4-2 2a2.8 2.8 0 0 1-4-4Z"/><path d="m11 9 4 4 2-2a2.8 2.8 0 0 0-4-4Z"/></svg>`,
  unpinned: `${SVG_OPEN}<path d="M9.3 4.7A6 6 0 0 1 18 10c0 1.6-.5 3.2-1.2 4.6"/><path d="M14.8 18.2C13.4 19.9 12 21 12 21s-6-5.6-6-11c0-1 .2-1.9.6-2.7"/><path d="m3 3 18 18"/></svg>`,
  search: `${SVG_OPEN}<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>`,
  people: `${SVG_OPEN}<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="9.5" r="2.5"/><path d="M15.5 14.2A4.5 4.5 0 0 1 21 18.5"/></svg>`,
  inbox: `${SVG_OPEN}<path d="M3.5 13.5 6 5.5h12l2.5 8"/><path d="M3.5 13.5v5h17v-5h-5a3.5 3.5 0 0 1-7 0Z"/></svg>`,
};

function stateIconHtml(icon) {
  if (STATE_ICONS[icon]) return STATE_ICONS[icon];
  return esc(String(icon || ""));
}

/**
 * Empty state markup (pure string, safe to unit test).
 * icon: one of pin, lock, search, people, inbox, or a short text glyph.
 */
export function emptyStateHtml({ icon = "pin", title = "", body = "", actionLabel = "", actionHref = "" } = {}) {
  const action =
    actionLabel && actionHref
      ? `<a class="btn-primary" href="${esc(actionHref)}">${esc(actionLabel)}</a>`
      : actionLabel
        ? `<button type="button" class="btn-primary" data-empty-action>${esc(actionLabel)}</button>`
        : "";
  return (
    `<div class="cf-empty">` +
    `<div class="cf-empty-icon" aria-hidden="true">${stateIconHtml(icon)}</div>` +
    `<h2 class="cf-empty-title">${esc(title)}</h2>` +
    (body ? `<p class="cf-empty-body">${esc(body)}</p>` : "") +
    action +
    `</div>`
  );
}

/** Render an empty state element. Pass `container` to replace its contents. */
export function renderEmpty(opts = {}) {
  const tpl = document.createElement("template");
  tpl.innerHTML = emptyStateHtml(opts);
  const el = tpl.content.firstElementChild;
  const btn = el.querySelector("[data-empty-action]");
  if (btn && typeof opts.onAction === "function") btn.addEventListener("click", opts.onAction);
  if (opts.container) {
    opts.container.replaceChildren(el);
    opts.container.hidden = false;
  }
  return el;
}

/** Older name kept so existing callers keep working. */
export const renderEmptyState = renderEmpty;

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

const SKELETON_ROW = {
  table:
    '<div class="cf-skeleton-row"><span class="cf-skeleton-block cf-skeleton-avatar"></span>' +
    '<span class="cf-skeleton-block" style="width:28%"></span><span class="cf-skeleton-block" style="width:22%"></span>' +
    '<span class="cf-skeleton-block" style="width:14%;margin-left:auto"></span></div>',
  list:
    '<div class="cf-skeleton-item"><span class="cf-skeleton-block cf-skeleton-thumb"></span>' +
    '<span class="cf-skeleton-lines"><span class="cf-skeleton-block" style="width:62%"></span>' +
    '<span class="cf-skeleton-block" style="width:38%"></span></span>' +
    '<span class="cf-skeleton-block cf-skeleton-pill"></span></div>',
  cards:
    '<div class="cf-skeleton-card"><span class="cf-skeleton-block cf-skeleton-img"></span>' +
    '<span class="cf-skeleton-block" style="width:76%"></span><span class="cf-skeleton-block" style="width:48%"></span></div>',
};
const SKELETON_WRAP = { table: "cf-skeleton-table", list: "cf-skeleton-list", cards: "cf-skeleton-grid" };

/** Loading skeleton markup. kind: 'list' | 'cards' | 'table' ('board' means cards). */
export function skeletonHtml({ kind = "cards", count = 3, label = "Loading" } = {}) {
  const k = kind === "board" ? "cards" : SKELETON_ROW[kind] ? kind : "cards";
  const n = Math.max(1, Math.min(24, Number(count) || 3));
  return (
    `<div class="${SKELETON_WRAP[k]}" role="status" aria-busy="true" aria-label="${esc(label)}">` +
    SKELETON_ROW[k].repeat(n) +
    `<span class="visually-hidden">${esc(label)}</span></div>`
  );
}

/** Render a loading skeleton element. Pass `container` to replace its contents. */
export function renderSkeleton(opts = {}) {
  const tpl = document.createElement("template");
  tpl.innerHTML = skeletonHtml(opts);
  const el = tpl.content.firstElementChild;
  if (opts.container) {
    opts.container.replaceChildren(el);
    opts.container.hidden = false;
  }
  return el;
}

const ERROR_COPY = {
  403: {
    icon: "lock",
    title: "You do not have access to this page",
    body: "You're signed in, but your account can't open this. Ask an owner or admin of this workspace if you need it.",
  },
  404: {
    icon: "unpinned",
    title: "This page came unpinned",
    body: "We looked all over the board and could not find it. The link may be old, or the story may have been moved or taken down.",
  },
  500: {
    icon: "unplugged",
    title: "Something broke on our side",
    body: "It is not you. Anything you already saved is safe. Try again in a moment, and if it keeps happening, send us the error ID.",
  },
};

function personInitials(p) {
  const src = String(p?.name || p?.email || "?").trim();
  const parts = src.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts[1]?.[0] || "")).toUpperCase();
}

/**
 * Full error screen markup for 403, 404 and 500 (pure string, safe to unit test).
 * opts: requestId, title, body, email, role, roles, workspaceName, helpers [{name,email,role}],
 *       homeHref, homeLabel, contactEmail.
 */
export function errorScreenHtml(code, opts = {}) {
  const c = ERROR_COPY[code] ? Number(code) : 500;
  const copy = ERROR_COPY[c];
  const {
    requestId = "",
    title = copy.title,
    homeHref = "/workspace.html",
    homeLabel = c === 404 ? "Go to my boards" : "Back to workspace",
    contactEmail = "",
    helpers = [],
    email = "",
    role = "",
    roles = null,
    workspaceName = "",
  } = opts;

  let bodyHtml = esc(opts.body || copy.body);
  if (c === 403 && !opts.body && (email || role)) {
    const who = email ? `You are signed in as ${esc(email)}` : "You are signed in";
    const asRole = role ? ` with the ${roleTagHtml(role, roles)} role` : "";
    const where = workspaceName ? ` in ${esc(workspaceName)}` : "";
    bodyHtml = `${who}${asRole}${where}. This page is open to the owner and admins only.`;
  }

  let extra = "";
  let actions = "";
  if (c === 403) {
    const people = (Array.isArray(helpers) ? helpers : []).filter((p) => p && (p.name || p.email)).slice(0, 4);
    if (people.length) {
      extra =
        `<div class="cf-state-helpers"><p class="cf-state-helpers-title">Who can help</p><ul>` +
        people
          .map(
            (p) =>
              `<li><span class="cf-state-avatar" aria-hidden="true">${esc(personInitials(p))}</span>` +
              `<span class="cf-state-person"><strong>${esc(p.name || p.email)}</strong>` +
              (p.name && p.email ? `<span>${esc(p.email)}</span>` : "") +
              `</span>${p.role ? roleTagHtml(p.role, roles) : ""}</li>`
          )
          .join("") +
        `</ul></div>`;
    }
    const ask = people.find((p) => p.email);
    actions =
      `<a class="btn-ghost" href="${esc(homeHref)}">${esc(homeLabel)}</a>` +
      (ask
        ? `<a class="btn-primary" href="mailto:${esc(ask.email)}?subject=${encodeURIComponent("Corkfolk access request")}">Ask an admin for access</a>`
        : "");
  } else if (c === 404) {
    actions =
      `<button type="button" class="btn-ghost" data-state-action="back">Go back</button>` +
      `<a class="btn-primary" href="${esc(homeHref)}">${esc(homeLabel)}</a>`;
  } else {
    actions =
      (requestId
        ? `<button type="button" class="btn-ghost" data-state-action="copy" data-request-id="${esc(requestId)}">Copy error ID: <span class="cf-state-reqid">${esc(requestId)}</span></button>`
        : "") + `<button type="button" class="btn-primary" data-state-action="retry">Try again</button>`;
    if (contactEmail) {
      const subject = encodeURIComponent(requestId ? `Corkfolk error (${requestId})` : "Corkfolk error");
      extra = `<p class="cf-state-contact">Still stuck? <a href="mailto:${esc(contactEmail)}?subject=${subject}">Contact us</a></p>`;
    }
  }

  return (
    `<section class="cf-state-screen" data-code="${c}" role="alert" aria-labelledby="cf-state-title-${c}">` +
    `<div class="cf-state-tile" aria-hidden="true">${STATE_ICONS[copy.icon]}</div>` +
    `<p class="cf-state-code">Error ${c}</p>` +
    `<h1 class="cf-state-title" id="cf-state-title-${c}">${esc(title)}</h1>` +
    `<p class="cf-state-body">${bodyHtml}</p>` +
    (c === 403 ? extra : "") +
    `<div class="cf-state-actions">${actions}</div>` +
    (c !== 403 ? extra : "") +
    `</section>`
  );
}

/**
 * Render a full error screen (403, 404 or 500) and wire its buttons.
 * Pass `container` to replace its contents (usually the page's <main>).
 */
export function renderErrorScreen(code, opts = {}) {
  const o = typeof opts === "string" ? { requestId: opts } : opts || {};
  const tpl = document.createElement("template");
  tpl.innerHTML = errorScreenHtml(code, o);
  const el = tpl.content.firstElementChild;

  el.querySelector('[data-state-action="retry"]')?.addEventListener("click", () => {
    if (typeof o.onRetry === "function") o.onRetry();
    else window.location.reload();
  });
  el.querySelector('[data-state-action="back"]')?.addEventListener("click", () => {
    if (window.history.length > 1) window.history.back();
    else window.location.assign(o.homeHref || "/");
  });
  const copyBtn = el.querySelector('[data-state-action="copy"]');
  copyBtn?.addEventListener("click", async () => {
    const id = copyBtn.getAttribute("data-request-id") || "";
    try {
      await navigator.clipboard.writeText(id);
      showToast({ type: "success", message: "Error ID copied." });
    } catch {
      showToast({ type: "info", message: `Error ID: ${id}` });
    }
  });

  if (o.container) {
    o.container.replaceChildren(el);
    o.container.hidden = false;
  }
  return el;
}

/** Map an API error to the right screen: 403, 404 or 500 (with its request id). */
export function errorCodeFor(err) {
  const status = Number(err?.status || 0);
  if (status === 403) return 403;
  if (status === 404) return 404;
  return 500;
}

export function renderLoadError(err, opts = {}) {
  return renderErrorScreen(errorCodeFor(err), { requestId: err?.requestId || "", ...opts });
}
