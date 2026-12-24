import { loadBoardData } from "../lib/board-data.js";
import {
  esc,
  safeImgUrl,
  youtubeId,
  resolvePhotoUrl,
  slugify,
  safeShape,
  safeTape,
} from "../lib/sanitize.js";
import { getTemplates } from "../lib/templates.js";
import { validateImageFile, uploadStoryImage } from "../lib/upload.js";
import { getAccessToken } from "../lib/auth.js";
import { initChrome } from "../lib/chrome.js";
import { authedFetch } from "../lib/api.js";
import { renderEmpty, renderLoadError, renderSkeleton, showToast } from "../lib/ui.js";

const PIN_COLORS = [
  ["#ff8a8a", "#E2553F"],
  ["#7ec8e8", "#3498db"],
  ["#9be7b8", "#4E9F7E"],
  ["#ffd07a", "#f39c12"],
  ["#d7b0ff", "#9b59b6"],
  ["#ffb8b8", "#e67e80"],
];
const STICKERS = ["★", "♥", "✿", "☀", "✦", "🌱"];
const REGIONS = ["All", "Americas", "Africa", "Asia", "Europe", "Oceania"];
const VIDEO_EVERY = 7;

const viewport = document.getElementById("viewport");
const boardLayer = document.getElementById("boardLayer");
const boardSurface = document.getElementById("boardSurface");
const modal = document.getElementById("modal");
const pinModal = document.getElementById("pinModal");
const filterPanel = document.getElementById("filterPanel");
const btnFilters = document.getElementById("btnFilters");
const filterDot = document.getElementById("filterDot");
const searchInput = document.getElementById("searchInput");
const searchBox = document.getElementById("searchBox");
const rWrap = document.getElementById("regionFilters");
const roleWrap = document.getElementById("roleFilters");
const emptyState = document.getElementById("emptyState");
const emptyStateText = document.getElementById("emptyStateText");
const countLabel = document.getElementById("countLabel");
const boardKicker = document.getElementById("boardKicker");
const boardFilterControls = document.getElementById("boardFilterControls");
const roleFilterSelect = document.getElementById("roleFilterSelect");
const placeFilterSelect = document.getElementById("placeFilterSelect");
const btnShare = document.getElementById("btnShare");
const btnPin = document.getElementById("btnPin");
const emptyBoardSteps = document.getElementById("emptyBoardSteps");

const mobileQuery = window.matchMedia("(max-width: 820px)");
let gridMode = mobileQuery.matches;
let scale = 1;
let panX = 0;
let panY = 0;
let dragging = false;
let dragX = 0;
let dragY = 0;

let mode = "demo";
let board = { roles: [] };
let program = {};
let helpers = null;
let accessToken = null;
let isBoardMember = false;
let viewerRole = null;
let canAdd = true;
let canManage = false;
let meData = null;
let currentModalList = [];
let currentModalIndex = -1;

let stories = [];
let filtered = [];
let activeRegion = "All";
let activeRole = "all";
let activeSearch = "";

function hash(n) {
  return ((n * 2654435761) >>> 0) % 1000;
}

function hashString(str) {
  let h = 2166136261;
  const s = String(str ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100000;
}

function roleIdOf(r) {
  return (r && (r.id || r.slug)) || "member";
}

function roleOf(id) {
  if (helpers) return helpers.roleOf(id);
  return (board.roles || [])[0] || { id: "member", label: "Member", plural: "Members", icon: "🙂", tone: 0 };
}

function safeRole(id) {
  if (helpers) return helpers.safeRoleId(id);
  return roleIdOf((board.roles || [])[0]);
}

function roleTone(id) {
  if (helpers) return helpers.roleTone(id);
  return "tone-0";
}

function placeholderStoryImg(role) {
  const TONES = [
    ["0E7490", "0B4A5E"],
    ["4E9F7E", "2AA7B0"],
    ["D9902F", "A5772F"],
    ["B85C7F", "8A3F7D"],
  ];
  const rObj = roleOf(role);
  const colors = TONES[(Number(rObj.tone) || 0) % 4];
  const icon = rObj.icon || "📌";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="#${colors[0]}"/><stop offset="1" stop-color="#${colors[1]}"/></linearGradient></defs>` +
    `<rect width="240" height="180" fill="url(#g)"/>` +
    `<text x="120" y="98" font-size="52" text-anchor="middle" dominant-baseline="middle">${esc(icon)}</text></svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

function resolveCardImage(driveRaw, videoRaw, role) {
  const direct = resolvePhotoUrl(driveRaw);
  if (direct) return direct;
  const yt = youtubeId(videoRaw);
  if (yt) return `https://img.youtube.com/vi/${yt}/hqdefault.jpg`;
  return placeholderStoryImg(safeRole(role));
}

function enableDialogLightDismissFallback(dialogEl) {
  if (!dialogEl || "closedBy" in HTMLDialogElement.prototype) return;
  const isOutside = (e) => {
    const r = dialogEl.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialogEl.addEventListener("pointerdown", (e) => {
    pressedOutside = isOutside(e);
  });
  dialogEl.addEventListener("pointerup", (e) => {
    if (pressedOutside && isOutside(e)) dialogEl.close();
    pressedOutside = false;
  });
}

enableDialogLightDismissFallback(modal);
enableDialogLightDismissFallback(pinModal);

function buildStories() {
  const out = [];
  let n = 0;
  Object.keys(program || {}).forEach((k) => {
    const entry = program[k] || {};
    const entryPlace = entry.label || k;
    const entryRegion = entry.region || "Americas";
    (entry.stories || []).forEach((s, si) => {
      const meta = helpers.getStoryMeta(k, si);
      const id = s.id != null ? String(s.id) : String(n);
      const numSeed = Number.isFinite(Number(s.id)) ? Number(s.id) : hashString(id) + n;
      const yt = youtubeId(s.video);
      out.push({
        id,
        numSeed,
        place: s.place || entryPlace,
        country: s.country || entryPlace,
        iso: s.iso || entry.iso || "",
        region: s.region || entryRegion,
        role: safeRole(s.role),
        q: s.q || "",
        text: s.text || s.q || "",
        full: s.full || s.text || s.q || "",
        by: s.by || "Anonymous",
        img: s.img || "",
        thumb: s.thumb || s.img || "",
        cap: s.cap || "",
        video: s.video || "",
        hasVideo: mode === "live" ? Boolean(yt) : Boolean(yt) || n % VIDEO_EVERY === 3,
        shape: safeShape(s.shape || meta.shape),
        tape: safeTape(s.tape || meta.tape),
        cardWidth: Number(s.cardWidth) || 240,
        pin: PIN_COLORS[n % PIN_COLORS.length],
        sticker: n % 3 === 0 ? STICKERS[n % STICKERS.length] : null,
        rot: ((hash(numSeed) % 7) - 3) + "deg",
        swing: ((hash(numSeed * 3) % 25) / 10 + 1.2).toFixed(1) + "deg",
        swayDur: (3.8 + (hash(numSeed * 5) % 35) / 10).toFixed(1) + "s",
        swayDelay: ((hash(numSeed * 11) % 20) / 10) + "s",
      });
      n++;
    });
  });
  return out;
}

function inFilter(s) {
  const q = activeSearch.trim().toLowerCase();
  const matchSearch =
    !q ||
    (s.q && s.q.toLowerCase().includes(q)) ||
    (s.by && s.by.toLowerCase().includes(q)) ||
    (s.place && s.place.toLowerCase().includes(q));
  return (
    (activeRegion === "All" || s.region === activeRegion) &&
    (activeRole === "all" || s.role === activeRole) &&
    matchSearch
  );
}

function updateFilterDot() {
  filterDot.hidden = !(activeRegion !== "All" || activeRole !== "all" || Boolean(activeSearch.trim()));
}

function layoutBoard() {
  const PAD = 40;
  const NAIL = 22;
  const CARD_W = 240;
  const CARD_H = 318;
  const cols = Math.ceil(Math.sqrt(filtered.length || 1));
  filtered.forEach((s, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const seed = s.numSeed ?? i;
    const jx = (hash(seed * 17) % 100) - 50;
    const jy = (hash(seed * 23) % 80) - 40;
    s._x = col * 280 + jx;
    s._y = row * 340 + jy;
  });
  const minX = Math.min(...filtered.map((s) => s._x));
  const minY = Math.min(...filtered.map((s) => s._y));
  filtered.forEach((s) => {
    s._x = s._x - minX + PAD;
    s._y = s._y - minY + PAD + NAIL;
  });
  const maxX = Math.max(...filtered.map((s) => s._x)) + CARD_W + PAD;
  const maxY = Math.max(...filtered.map((s) => s._y)) + CARD_H + PAD;
  boardSurface.style.width = maxX + "px";
  boardSurface.style.height = maxY + "px";
}

function applyTransform() {
  boardLayer.style.transform = `translate(${panX}px,${panY}px) scale(${scale})`;
}

function fitBoard() {
  if (gridMode || !filtered.length) return;
  const vw = viewport.clientWidth;
  const vh = viewport.clientHeight;
  const bw = boardSurface.offsetWidth;
  const bh = boardSurface.offsetHeight;
  if (!vw || !vh || !bw || !bh) {
    requestAnimationFrame(fitBoard);
    return;
  }
  const fit = Math.min(vw / bw, vh / bh);
  scale = Math.max(0.35, Math.min(1.15, fit * 0.96));
  panX = (vw - bw * scale) / 2;
  panY = Math.max(12, (vh - bh * scale) / 2);
  applyTransform();
}

function renderCards() {
  const hasAnyStories = stories.length > 0;
  if (boardFilterControls) boardFilterControls.hidden = !hasAnyStories;

  if (!hasAnyStories && mode === "live") {
    filtered = [];
    countLabel.textContent = "0 stories";
    boardSurface.innerHTML = "";
    emptyState.classList.remove("show");
    if (emptyBoardSteps) emptyBoardSteps.classList.add("show");
    return;
  }

  if (emptyBoardSteps) emptyBoardSteps.classList.remove("show");

  filtered = stories.filter(inFilter);
  countLabel.textContent = filtered.length + " " + (filtered.length === 1 ? "story" : "stories");
  emptyStateText.textContent = "No stories match yet. Try a different region, role, or search term.";
  emptyState.classList.toggle("show", filtered.length === 0);
  updateFilterDot();
  if (!filtered.length) {
    boardSurface.innerHTML = "";
    return;
  }
  if (!gridMode) layoutBoard();

  const doodlesHtml = gridMode
    ? ""
    : `<div class="board-doodles" aria-hidden="true">
      <span class="d1">our stories</span>
      <span class="d2">you belong here</span>
      <span class="d3">thank you!</span>
      <span class="d4">✿</span>
      <svg width="90" height="90" style="top:140px;left:40px" viewBox="0 0 90 90"><path d="M10,45 Q30,10 55,30 T80,50" fill="none" stroke="#0B4A5E" stroke-width="2.5" stroke-linecap="round"/></svg>
      <svg width="70" height="70" style="bottom:60px;right:160px" viewBox="0 0 70 70"><path d="M8,35 Q25,8 45,28 T62,42" fill="none" stroke="#4E9F7E" stroke-width="2" stroke-linecap="round"/></svg>
    </div>`;

  boardSurface.innerHTML =
    doodlesHtml +
    filtered
      .map((s) => {
        const shape = safeShape(s.shape);
        const tape = safeTape(s.tape);
        const role = safeRole(s.role);
        const img = safeImgUrl(s.thumb || s.img) || placeholderStoryImg(role);
        const sticker = s.sticker ? esc(s.sticker) : "";
        const seed = s.numSeed ?? 0;
        const widthStyle = s.cardWidth && s.cardWidth !== 240 ? `width:${Number(s.cardWidth) || 240}px;` : "";
        const posStyle = gridMode
          ? ""
          : `left:${Number(s._x) || 0}px;top:${Number(s._y) || 0}px;--rot:${esc(s.rot)};--swing:${esc(s.swing)};--sway-dur:${esc(s.swayDur)};--sway-delay:${esc(s.swayDelay)};--pin:${esc(s.pin[1])};--pin-hi:${esc(s.pin[0])};${widthStyle}`;
        return `
    <div class="frame-wrap" data-id="${esc(s.id)}" style="${posStyle}">
      <span class="washi ${tape}" aria-hidden="true"></span>
      ${sticker ? `<span class="sticker" aria-hidden="true" style="top:${shape === "shape-sticky" ? "8" : "6"}px;left:${8 + (hash(seed) % 30)}px;transform:rotate(${(hash(seed) % 20) - 10}deg)">${sticker}</span>` : ""}
      <article class="frame ${shape}">
        ${shape === "shape-ticket" ? '<span class="ticket-stamp" aria-hidden="true">voice</span>' : ""}
        ${shape === "shape-tag" ? '<span class="tag-hole" aria-hidden="true"></span>' : ""}
        <div class="media">
          <img src="${esc(img)}" alt="${esc(s.cap || "")}" loading="lazy" />
          ${s.hasVideo ? '<div class="play" aria-hidden="true">▶</div>' : ""}
        </div>
        <div class="body">
          <p class="quote">${esc(s.q)}</p>
          <div class="place">${esc(s.place)}${s.date ? ` · ${esc(s.date)}` : ""}</div>
          <div class="card-foot">
            <span class="by">${esc(String(s.by || "").split(",")[0].trim())}</span>
            <span class="badge ${roleTone(role)}">${esc(roleOf(role).label)}</span>
          </div>
        </div>
      </article>
    </div>`;
      })
      .join("");

  boardSurface.querySelectorAll(".frame-wrap").forEach((wrap) => {
    const id = wrap.dataset.id;
    const match = filtered.find((x) => String(x.id) === String(id));
    const open = () => openModal(id);
    wrap.addEventListener("click", open);
    wrap.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        open();
      } else if (e.key === " ") {
        e.preventDefault();
      }
    });
    wrap.addEventListener("keyup", (e) => {
      if (e.key === " ") {
        e.preventDefault();
        open();
      }
    });
    wrap.setAttribute("tabindex", "0");
    wrap.setAttribute("role", "button");
    wrap.setAttribute("aria-label", "Story from " + (match ? match.place : "board"));
  });

  if (!gridMode) requestAnimationFrame(fitBoard);
}

function setGridMode(on) {
  gridMode = on;
  viewport.classList.toggle("grid-mode", on);
  boardSurface.classList.toggle("grid-layout", on);
  const btnBoard = document.getElementById("btnBoard");
  const btnGrid = document.getElementById("btnGrid");
  btnBoard.classList.toggle("active", !on);
  btnGrid.classList.toggle("active", on);
  btnBoard.setAttribute("aria-pressed", String(!on));
  btnGrid.setAttribute("aria-pressed", String(on));
  document.querySelectorAll(".view-extra").forEach((el) => {
    el.style.display = on ? "none" : "";
  });
  if (on) {
    boardLayer.style.transform = "";
    boardSurface.style.width = "";
    boardSurface.style.height = "";
  }
  renderCards();
}

// Pan & zoom (board mode)
const activePointers = new Map();
let pinchStartDist = null;
let pinchStartScale = 1;

viewport.addEventListener("pointerdown", (e) => {
  if (gridMode) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (activePointers.size === 2) {
    dragging = false;
    viewport.classList.remove("dragging");
    const pts = [...activePointers.values()];
    pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    pinchStartScale = scale;
    return;
  }
  if (e.target.closest(".frame")) return;
  dragging = true;
  dragX = e.clientX - panX;
  dragY = e.clientY - panY;
  viewport.classList.add("dragging");
  viewport.setPointerCapture(e.pointerId);
});

viewport.addEventListener("pointermove", (e) => {
  if (activePointers.has(e.pointerId)) {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  if (activePointers.size === 2 && pinchStartDist) {
    const pts = [...activePointers.values()];
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    const midX = (pts[0].x + pts[1].x) / 2;
    const midY = (pts[0].y + pts[1].y) / 2;
    const ns = Math.min(2.2, Math.max(0.35, pinchStartScale * (dist / pinchStartDist)));
    const rect = viewport.getBoundingClientRect();
    const mx = midX - rect.left;
    const my = midY - rect.top;
    panX = mx - (mx - panX) * (ns / scale);
    panY = my - (my - panY) * (ns / scale);
    scale = ns;
    applyTransform();
    return;
  }
  if (!dragging) return;
  panX = e.clientX - dragX;
  panY = e.clientY - dragY;
  applyTransform();
});

function endPointer(e) {
  activePointers.delete(e.pointerId);
  if (activePointers.size < 2) pinchStartDist = null;
  if (activePointers.size === 0) {
    dragging = false;
    viewport.classList.remove("dragging");
  }
}

viewport.addEventListener("pointerup", endPointer);
viewport.addEventListener("pointercancel", endPointer);
viewport.addEventListener(
  "wheel",
  (e) => {
    if (gridMode) return;
    e.preventDefault();
    const d = -e.deltaY * 0.0012;
    const ns = Math.min(2.2, Math.max(0.35, scale + d));
    const rect = viewport.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    panX = mx - (mx - panX) * (ns / scale);
    panY = my - (my - panY) * (ns / scale);
    scale = ns;
    applyTransform();
  },
  { passive: false }
);

document.getElementById("btnBoard").addEventListener("click", () => setGridMode(false));
document.getElementById("btnGrid").addEventListener("click", () => setGridMode(true));
mobileQuery.addEventListener("change", (e) => setGridMode(e.matches));
document.getElementById("btnFit").addEventListener("click", fitBoard);
document.getElementById("btnReset").addEventListener("click", fitBoard);
document.getElementById("btnZoomIn").addEventListener("click", () => {
  if (gridMode) return;
  scale = Math.min(2.2, scale + 0.15);
  applyTransform();
});
document.getElementById("btnZoomOut").addEventListener("click", () => {
  if (gridMode) return;
  scale = Math.max(0.35, scale - 0.15);
  applyTransform();
});

const btnPauseSway = document.getElementById("btnPauseSway");
if (btnPauseSway) {
  btnPauseSway.addEventListener("click", () => {
    const paused = boardSurface.classList.toggle("sway-off");
    btnPauseSway.textContent = paused ? "Resume sway" : "Pause sway";
  });
}

// Filters panel
function setFilterPanel(open) {
  filterPanel.classList.toggle("show", open);
  btnFilters.setAttribute("aria-expanded", open ? "true" : "false");
}
btnFilters.addEventListener("click", (e) => {
  e.stopPropagation();
  setFilterPanel(!filterPanel.classList.contains("show"));
});
document.addEventListener("click", (e) => {
  if (filterPanel.classList.contains("show") && !filterPanel.contains(e.target) && e.target !== btnFilters) {
    setFilterPanel(false);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && filterPanel.classList.contains("show")) {
    setFilterPanel(false);
  }
});

searchInput.addEventListener("input", () => {
  activeSearch = searchInput.value;
  searchBox.classList.toggle("has-value", Boolean(activeSearch));
  renderCards();
});
document.getElementById("searchClear").addEventListener("click", () => {
  searchInput.value = "";
  activeSearch = "";
  searchBox.classList.remove("has-value");
  renderCards();
  searchInput.focus();
});

REGIONS.forEach((r) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chip" + (r === "All" ? " active" : "");
  b.textContent = r;
  b.addEventListener("click", () => {
    activeRegion = r;
    rWrap.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === b));
    if (placeFilterSelect) placeFilterSelect.value = r;
    renderCards();
  });
  rWrap.appendChild(b);

  if (placeFilterSelect && r !== "All") {
    const opt = document.createElement("option");
    opt.value = r;
    opt.textContent = `Place: ${r}`;
    placeFilterSelect.appendChild(opt);
  }
});

if (placeFilterSelect) {
  placeFilterSelect.addEventListener("change", () => {
    activeRegion = placeFilterSelect.value || "All";
    rWrap.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c.textContent === activeRegion));
    renderCards();
  });
}

if (roleFilterSelect) {
  roleFilterSelect.addEventListener("change", () => {
    activeRole = roleFilterSelect.value || "all";
    roleWrap.querySelectorAll("[data-role]").forEach((c) => {
      const match = c.dataset.role === activeRole;
      c.classList.toggle("active", match);
      c.setAttribute("aria-pressed", String(match));
    });
    renderCards();
  });
}

if (btnShare) {
  btnShare.addEventListener("click", async () => {
    const shareUrl = window.location.href;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        showToast({ type: "success", message: "Board link copied." });
        return;
      }
    } catch {
      /* fallback below */
    }
    showToast({ type: "info", message: "Copy the page link from your browser bar to share." });
  });
}

function addRoleFilterChip(r) {
  const id = roleIdOf(r);
  if (roleWrap.querySelector(`[data-role="${CSS.escape(id)}"]`)) return;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chip";
  b.dataset.role = id;
  b.setAttribute("aria-pressed", "false");
  b.textContent = r.plural || r.label || id;
  b.addEventListener("click", () => {
    activeRole = id;
    roleWrap.querySelectorAll("[data-role]").forEach((c) => {
      c.classList.toggle("active", c === b);
      c.setAttribute("aria-pressed", String(c === b));
    });
    if (roleFilterSelect) roleFilterSelect.value = id;
    renderCards();
  });
  roleWrap.appendChild(b);

  if (roleFilterSelect) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = `Role: ${r.plural || r.label || id}`;
    roleFilterSelect.appendChild(opt);
  }
}

const allRoleChip = roleWrap.querySelector('[data-role="all"]');
allRoleChip.addEventListener("click", () => {
  activeRole = "all";
  roleWrap.querySelectorAll("[data-role]").forEach((c) => {
    c.classList.toggle("active", c === allRoleChip);
    c.setAttribute("aria-pressed", String(c === allRoleChip));
  });
  if (roleFilterSelect) roleFilterSelect.value = "all";
  renderCards();
});

function resetFilters() {
  activeRegion = "All";
  activeRole = "all";
  activeSearch = "";
  searchInput.value = "";
  searchBox.classList.remove("has-value");
  if (placeFilterSelect) placeFilterSelect.value = "All";
  if (roleFilterSelect) roleFilterSelect.value = "all";
  rWrap.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c.textContent === "All"));
  roleWrap.querySelectorAll("[data-role]").forEach((c) => {
    c.classList.toggle("active", c.dataset.role === "all");
    c.setAttribute("aria-pressed", String(c.dataset.role === "all"));
  });
  renderCards();
}
document.getElementById("btnClearFilters").addEventListener("click", resetFilters);

// Story detail modal
const synth = window.speechSynthesis;
const mListen = document.getElementById("mListen");
const mListenLabel = document.getElementById("mListenLabel");
const mEdit = document.getElementById("mEdit");
const mDelete = document.getElementById("mDelete");
if (!synth) mListen.style.display = "none";

function stopListening() {
  if (synth) synth.cancel();
  mListen.classList.remove("playing");
  mListen.setAttribute("aria-pressed", "false");
  document.getElementById("mListenIcon").textContent = "🔊";
  mListenLabel.textContent = "Listen to story";
}

let deleteArmed = false;
let deleteTimer = null;
function resetDeleteConfirm() {
  clearTimeout(deleteTimer);
  deleteArmed = false;
  mDelete.classList.remove("confirming");
  mDelete.textContent = "🗑 Delete";
}

function updateModalActionVisibility() {
  const canEdit = mode === "demo" || canManage;
  mEdit.hidden = !canEdit;
  mDelete.hidden = !canEdit;
}

function updateModalNavButtons() {
  const total = currentModalList.length;
  const label = total > 0 ? `Story ${currentModalIndex + 1} of ${total}` : "Story";
  const shortLabel = total > 0 ? `${currentModalIndex + 1} of ${total}` : "";
  const mCounter = document.getElementById("mCounter");
  const mCounterMobile = document.getElementById("mCounterMobile");
  if (mCounter) mCounter.textContent = label;
  if (mCounterMobile) mCounterMobile.textContent = shortLabel;

  const prevDisabled = currentModalIndex <= 0;
  const nextDisabled = currentModalIndex < 0 || currentModalIndex >= total - 1;
  ["mPrev", "mPrevMobile"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.disabled = prevDisabled;
  });
  ["mNext", "mNextMobile"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.disabled = nextDisabled;
  });
}

function navigateModal(delta) {
  if (!modal.open || !currentModalList.length) return;
  const nextIdx = currentModalIndex + delta;
  if (nextIdx < 0 || nextIdx >= currentModalList.length) return;
  openModal(currentModalList[nextIdx].id);
}

function openModal(id) {
  const list = filtered.length ? filtered : stories;
  let idx = list.findIndex((x) => String(x.id) === String(id));
  let s = idx >= 0 ? list[idx] : stories.find((x) => String(x.id) === String(id));
  if (!s) return;
  if (idx < 0) {
    currentModalList = stories;
    currentModalIndex = stories.indexOf(s);
  } else {
    currentModalList = list;
    currentModalIndex = idx;
  }

  const wrap = document.getElementById("mMediaWrap");
  const vid = document.getElementById("mVideo");
  const yt = youtubeId(s.video);
  if (yt) {
    wrap.classList.add("has-video");
    vid.src = "https://www.youtube-nocookie.com/embed/" + yt + "?rel=0";
    document.getElementById("mImg").alt = "";
  } else {
    wrap.classList.remove("has-video");
    vid.removeAttribute("src");
    document.getElementById("mImg").src = safeImgUrl(s.img || s.thumb) || placeholderStoryImg(safeRole(s.role));
    document.getElementById("mImg").alt = s.cap || "";
  }
  const mCap = document.getElementById("mCap");
  if (mCap) {
    mCap.textContent = s.cap || "";
    mCap.hidden = !s.cap;
  }
  const mRoleEl = document.getElementById("mRole");
  if (mRoleEl) {
    const rObj = roleOf(s.role);
    mRoleEl.textContent = rObj.label;
    mRoleEl.className = `mrole-tag ${roleTone(s.role)}`;
  }
  document.getElementById("mPlace").textContent = s.place + (s.region ? " · " + s.region : "");
  const mDate = document.getElementById("mDate");
  if (mDate) {
    mDate.textContent = s.date || "";
    mDate.hidden = !s.date;
  }
  document.getElementById("mQ").textContent = s.q;
  document.getElementById("mText").textContent = s.full;
  document.getElementById("mBy").textContent = s.by;
  const mConsentText = document.getElementById("mConsentText");
  if (mConsentText) {
    mConsentText.textContent = s.by
      ? `Shared with consent. ${s.by} and everyone pictured agreed to this story being pinned to this board.`
      : "Shared with consent. Everyone pictured agreed to this story being pinned to this board.";
  }
  const mPostedBy = document.getElementById("mPostedBy");
  if (mPostedBy) {
    mPostedBy.textContent = s.by ? `Pinned by ${s.by}` : "";
  }

  modal.dataset.storyId = s.id;
  const pathMatch = window.location.pathname.match(/^\/b\/([^/]+)/);
  const paramSlug = new URLSearchParams(window.location.search).get("b") || new URLSearchParams(window.location.search).get("board") || "";
  const curSlug = (mode === "live" && board.slug ? board.slug : pathMatch ? decodeURIComponent(pathMatch[1]) : paramSlug).trim();

  const mSeeOnMap = document.getElementById("mSeeOnMap");
  if (mSeeOnMap) {
    const mapBase = curSlug ? `/b/${encodeURIComponent(curSlug)}/map` : "/map.html";
    const mapQs = new URLSearchParams();
    if (s.id) mapQs.set("story", String(s.id));
    if (s.country || s.place) mapQs.set("country", s.country || s.place);
    mSeeOnMap.href = `${mapBase}?${mapQs.toString()}`;
  }

  const mTakedown = document.getElementById("mTakedown");
  if (mTakedown) {
    const qs = new URLSearchParams();
    if (curSlug) qs.set("board", curSlug);
    if (s.id) qs.set("story", String(s.id));
    mTakedown.href = `/takedown.html${qs.toString() ? `?${qs.toString()}` : ""}`;
  }

  updateModalNavButtons();
  updateModalActionVisibility();
  resetDeleteConfirm();
  const wasOpen = modal.open;
  if (!wasOpen) modal.showModal();
  if (!wasOpen) {
    requestAnimationFrame(() => document.getElementById("mClose").focus());
  }
}

function closeModal() {
  if (modal.open) modal.close();
}

modal.addEventListener("close", () => {
  document.getElementById("mVideo").removeAttribute("src");
  document.getElementById("mMediaWrap").classList.remove("has-video");
  stopListening();
  resetDeleteConfirm();
});

modal.addEventListener("keydown", (e) => {
  if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    navigateModal(-1);
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    navigateModal(1);
  }
});

document.getElementById("mClose").addEventListener("click", closeModal);
["mPrev", "mPrevMobile"].forEach((id) => {
  const el = document.getElementById(id);
  if (el) el.addEventListener("click", () => navigateModal(-1));
});
["mNext", "mNextMobile"].forEach((id) => {
  const el = document.getElementById(id);
  if (el) el.addEventListener("click", () => navigateModal(1));
});

mListen.addEventListener("click", () => {
  if (!synth) return;
  if (mListen.classList.contains("playing")) {
    stopListening();
    return;
  }
  synth.cancel();
  const s = stories.find((x) => String(x.id) === String(modal.dataset.storyId));
  if (!s) return;
  const utter = new SpeechSynthesisUtterance((s.full || s.q) + ". By " + s.by + ", " + s.place + ".");
  utter.onend = stopListening;
  utter.onerror = stopListening;
  mListen.classList.add("playing");
  mListen.setAttribute("aria-pressed", "true");
  document.getElementById("mListenIcon").textContent = "⏸";
  mListenLabel.textContent = "Stop";
  synth.speak(utter);
});

// Pin / Edit modal (used in Demo mode, and for authenticated board members in Live mode)
const pmQuote = document.getElementById("pmQuote");
const pmCount = document.getElementById("pmCount");
const pmName = document.getElementById("pmName");
const pmLocation = document.getElementById("pmLocation");
const pmRegionSel = document.getElementById("pmRegion");
const pmSizeSel = document.getElementById("pmSize");
const pmDrive = document.getElementById("pmDrive");
const pmVideo = document.getElementById("pmVideo");
const pmUpload = document.getElementById("pmUpload");
const pmUploadError = document.getElementById("pmUploadError");
const pmSubmitError = document.getElementById("pmSubmitError");
const pmPreview = document.getElementById("pmPreview");
const pmPreviewImg = document.getElementById("pmPreviewImg");
const pmPreviewEmpty = document.getElementById("pmPreviewEmpty");
const pmPreviewPlay = document.getElementById("pmPreviewPlay");
const PM_EMPTY_TEXT = pmPreviewEmpty.textContent;
const PM_SHAPES = ["shape-notebook", "shape-polaroid", "shape-torn", "shape-rounded", "shape-circle", "shape-sticky"];
const pmRoleGroup = document.getElementById("pmRoleGroup");
const pmTemplateSel = document.getElementById("pmTemplate");
const pmCustomRoleWrap = document.getElementById("pmCustomRoleWrap");
const pmCustomRole = document.getElementById("pmCustomRole");

let pmRole = "member";
let pmShape = "shape-notebook";
let editingId = null;
let pmUploadedImg = null;
let pmUploadedFile = null;
let currentTemplateRoles = [];
let allTemplates = getTemplates();

REGIONS.filter((r) => r !== "All").forEach((r) => {
  const o = document.createElement("option");
  o.value = r;
  o.textContent = r;
  pmRegionSel.appendChild(o);
});

function setUploadError(msg) {
  pmUploadError.textContent = msg || "";
  pmUploadError.classList.toggle("show", Boolean(msg));
  pmUpload.setAttribute("aria-invalid", msg ? "true" : "false");
}

function setSubmitError(msg) {
  pmSubmitError.textContent = msg || "";
  pmSubmitError.classList.toggle("show", Boolean(msg));
}

function setPmRole(role) {
  pmRole = role;
  const isCustom = role === "__custom__";
  pmCustomRoleWrap.hidden = !isCustom;
  if (!isCustom) pmCustomRole.style.borderColor = "";
  pmRoleGroup.querySelectorAll(".pm-role-btn").forEach((b) => b.classList.toggle("active", b.dataset.role === role));
}

function renderPmRoles(templateKey, selectedRoleId) {
  const tpl = allTemplates[templateKey];
  currentTemplateRoles = tpl && tpl.roles ? tpl.roles.slice() : (board.roles || []).slice();
  pmRoleGroup.innerHTML = "";
  currentTemplateRoles.forEach((r) => {
    const id = roleIdOf(r);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pm-role-btn";
    b.dataset.role = id;
    b.textContent = (r.icon ? r.icon + " " : "") + (r.formLabel || r.label);
    b.addEventListener("click", () => setPmRole(id));
    pmRoleGroup.appendChild(b);
  });
  if (mode === "demo") {
    const customBtn = document.createElement("button");
    customBtn.type = "button";
    customBtn.className = "pm-role-btn";
    customBtn.dataset.role = "__custom__";
    customBtn.textContent = "✦ Custom role";
    customBtn.addEventListener("click", () => {
      setPmRole("__custom__");
      requestAnimationFrame(() => pmCustomRole.focus());
    });
    pmRoleGroup.appendChild(customBtn);
  }
  const fallbackId = roleIdOf(currentTemplateRoles[0] || (board.roles || [])[0]);
  setPmRole(selectedRoleId || fallbackId);
}

function populateTemplateSelector() {
  allTemplates = getTemplates();
  if (!allTemplates || !Object.keys(allTemplates).length) {
    allTemplates = { [board.template || "default"]: { label: "Default", roles: board.roles || [] } };
  }
  pmTemplateSel.innerHTML = "";
  Object.keys(allTemplates).forEach((k) => {
    const o = document.createElement("option");
    o.value = k;
    o.textContent = "Group: " + (allTemplates[k].label || k);
    pmTemplateSel.appendChild(o);
  });
  pmTemplateSel.value = allTemplates[board.template] ? board.template : Object.keys(allTemplates)[0];
  renderPmRoles(pmTemplateSel.value, roleIdOf((board.roles || [])[0]));
}

pmTemplateSel.addEventListener("change", () => renderPmRoles(pmTemplateSel.value));

function ensureBoardRole(roleObj) {
  const id = roleIdOf(roleObj);
  if (!(board.roles || []).some((r) => roleIdOf(r) === id)) {
    board.roles.push(roleObj);
    addRoleFilterChip(roleObj);
  }
  return id;
}

function setPmShape(shape) {
  pmShape = shape;
  document.querySelectorAll(".pm-swatch").forEach((b) => b.classList.toggle("active", b.dataset.shape === shape));
  updatePmPreview();
}

document.querySelectorAll(".pm-swatch").forEach((b) => {
  b.addEventListener("click", () => setPmShape(b.dataset.shape));
});

pmQuote.addEventListener("input", () => {
  pmCount.textContent = String(Math.max(0, 240 - pmQuote.value.length));
});

function updatePmPreview() {
  pmPreview.classList.toggle("circle-crop", pmShape === "shape-circle");
  if (pmShape === "shape-sticky") {
    pmPreviewImg.style.display = "none";
    pmPreviewImg.removeAttribute("src");
    pmPreviewPlay.style.display = "none";
    const hasLink = Boolean(pmUploadedImg || pmDrive.value.trim() || pmVideo.value.trim());
    pmPreviewEmpty.style.display = "block";
    pmPreviewEmpty.textContent = hasLink
      ? "Sticky Note cards show text only. The photo or link is kept as reference, not shown as a photo."
      : PM_EMPTY_TEXT;
    return;
  }

  const yt = youtubeId(pmVideo.value);
  if (pmUploadedImg) {
    pmPreviewImg.src = pmUploadedImg;
    pmPreviewImg.style.display = "block";
    pmPreviewEmpty.style.display = "none";
    pmPreviewPlay.style.display = yt ? "flex" : "none";
    return;
  }

  const direct = resolvePhotoUrl(pmDrive.value);
  pmPreviewEmpty.textContent = PM_EMPTY_TEXT;
  if (direct) {
    pmPreviewImg.src = direct;
    pmPreviewImg.style.display = "block";
    pmPreviewEmpty.style.display = "none";
    pmPreviewPlay.style.display = yt ? "flex" : "none";
  } else if (yt) {
    pmPreviewImg.src = `https://img.youtube.com/vi/${yt}/hqdefault.jpg`;
    pmPreviewImg.style.display = "block";
    pmPreviewEmpty.style.display = "none";
    pmPreviewPlay.style.display = "flex";
  } else {
    pmPreviewImg.style.display = "none";
    pmPreviewImg.removeAttribute("src");
    pmPreviewEmpty.style.display = "block";
    pmPreviewPlay.style.display = "none";
  }
}

pmPreviewImg.addEventListener("error", () => {
  if (pmUploadedImg) return;
  pmPreviewImg.style.display = "none";
  pmPreviewEmpty.style.display = "block";
  pmPreviewPlay.style.display = "none";
  pmPreviewEmpty.textContent = "Could not preview that link. Try uploading a photo instead.";
});

pmUpload.addEventListener("change", () => {
  setUploadError("");
  const file = pmUpload.files && pmUpload.files[0];
  if (!file) {
    pmUploadedImg = null;
    pmUploadedFile = null;
    updatePmPreview();
    return;
  }
  const check = validateImageFile(file);
  if (!check.ok) {
    pmUpload.value = "";
    pmUploadedImg = null;
    pmUploadedFile = null;
    setUploadError(check.error);
    updatePmPreview();
    return;
  }
  pmUploadedFile = file;
  const reader = new FileReader();
  reader.onload = () => {
    const res = typeof reader.result === "string" ? reader.result : "";
    pmUploadedImg = /^data:image\/(jpeg|png|webp|gif);base64,/i.test(res) ? res : null;
    if (!pmUploadedImg) setUploadError("Could not read that image. Please try a JPG, PNG, WebP, or GIF file.");
    updatePmPreview();
  };
  reader.onerror = () => {
    pmUpload.value = "";
    pmUploadedImg = null;
    pmUploadedFile = null;
    setUploadError("Could not read that file. Please try another photo.");
    updatePmPreview();
  };
  reader.readAsDataURL(file);
});

let pmPreviewDebounce = null;
function schedulePmPreview() {
  clearTimeout(pmPreviewDebounce);
  pmPreviewDebounce = setTimeout(updatePmPreview, 450);
}
pmDrive.addEventListener("input", schedulePmPreview);
pmVideo.addEventListener("input", schedulePmPreview);

function fillPinForm(s) {
  const rid = safeRole(s.role);
  const matchingTpl = Object.keys(allTemplates).find((k) =>
    (allTemplates[k].roles || []).some((r) => roleIdOf(r) === rid)
  );
  if (matchingTpl && mode === "demo") {
    pmTemplateSel.value = matchingTpl;
    renderPmRoles(matchingTpl, rid);
  } else if (mode === "live") {
    currentTemplateRoles = (board.roles || []).slice();
    pmRoleGroup.innerHTML = "";
    currentTemplateRoles.forEach((r) => {
      const id = roleIdOf(r);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pm-role-btn";
      b.dataset.role = id;
      b.textContent = (r.icon ? r.icon + " " : "") + (r.formLabel || r.label);
      b.addEventListener("click", () => setPmRole(id));
      pmRoleGroup.appendChild(b);
    });
    setPmRole(rid);
  } else {
    renderPmRoles(pmTemplateSel.value, "__custom__");
    pmCustomRole.value = roleOf(rid).label || rid;
  }
  pmQuote.value = s.q || "";
  pmCount.textContent = String(Math.max(0, 240 - pmQuote.value.length));
  pmName.value = s.by || "";
  pmLocation.value = s.place || "";
  pmRegionSel.value = s.region || pmRegionSel.options[0].value;
  pmSizeSel.value = String(s.cardWidth || 240);
  setPmShape(PM_SHAPES.includes(s.shape) ? s.shape : "shape-notebook");
  pmDrive.value = s.driveUrl || "";
  pmVideo.value = s.video || "";
  pmUploadedImg = s.img && s.img.startsWith("data:") && !s.img.includes("svg+xml") ? s.img : null;
  pmUploadedFile = null;
  pmUpload.value = "";
  setUploadError("");
  setSubmitError("");
  updatePmPreview();
}

function resetPinForm() {
  pmTemplateSel.value = allTemplates[board.template] ? board.template : Object.keys(allTemplates)[0];
  pmCustomRole.value = "";
  pmCustomRole.style.borderColor = "";
  renderPmRoles(pmTemplateSel.value, roleIdOf((board.roles || [])[0]));
  pmQuote.value = "";
  pmCount.textContent = "240";
  pmName.value = "";
  pmLocation.value = "";
  pmRegionSel.selectedIndex = 0;
  pmSizeSel.value = "240";
  setPmShape("shape-notebook");
  pmDrive.value = "";
  pmVideo.value = "";
  pmUploadedImg = null;
  pmUploadedFile = null;
  pmUpload.value = "";
  setUploadError("");
  setSubmitError("");
  updatePmPreview();
}

function openPinModal(story) {
  editingId = story ? story.id : null;
  document.getElementById("pmTitle").textContent = story ? "Edit Story" : "Pin a Story";
  document.getElementById("pmSubmit").textContent = story ? "Save Changes" : "+ Pin Story Live";
  pmTemplateSel.hidden = mode === "live";
  pmQuote.style.borderColor = "";
  if (story) fillPinForm(story);
  else resetPinForm();
  if (!pinModal.open) pinModal.showModal();
  requestAnimationFrame(() => pmQuote.focus());
}

function closePinModal() {
  if (pinModal.open) pinModal.close();
}

document.getElementById("pmClose").addEventListener("click", closePinModal);

document.getElementById("btnPin").addEventListener("click", () => {
  if (mode === "live") {
    const slug = encodeURIComponent(board.slug || "");
    window.location.href = `/submit.html?b=${slug}`;
    return;
  }
  openPinModal();
});

mEdit.addEventListener("click", () => {
  const s = stories.find((x) => String(x.id) === String(modal.dataset.storyId));
  if (!s) return;
  closeModal();
  openPinModal(s);
});

mDelete.addEventListener("click", async () => {
  const id = modal.dataset.storyId;
  if (!deleteArmed) {
    deleteArmed = true;
    mDelete.classList.add("confirming");
    mDelete.textContent = "Click again to confirm";
    deleteTimer = setTimeout(resetDeleteConfirm, 3000);
    return;
  }
  resetDeleteConfirm();
  if (mode === "live" && isBoardMember && accessToken) {
    try {
      const res = await authedFetch(`/api/stories/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message || "Failed to delete story.");
      }
    } catch (err) {
      mDelete.textContent = err.message || "Delete failed";
      return;
    }
  }
  stories = stories.filter((x) => String(x.id) !== String(id));
  closeModal();
  renderCards();
});

function flashCard(id) {
  requestAnimationFrame(() => {
    const wrap = boardSurface.querySelector(`.frame-wrap[data-id="${CSS.escape(String(id))}"]`);
    if (!wrap) return;
    wrap.classList.add("just-pinned");
    setTimeout(() => wrap.classList.remove("just-pinned"), 2400);
    if (gridMode) {
      wrap.scrollIntoView({
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "center",
      });
    }
  });
}

document.getElementById("pmSubmit").addEventListener("click", async () => {
  setSubmitError("");
  let chosenRoleId = pmRole;
  if (pmRole === "__custom__") {
    const customLabel = pmCustomRole.value.trim().slice(0, 32);
    if (!customLabel) {
      pmCustomRole.focus();
      pmCustomRole.style.borderColor = "#E2553F";
      return;
    }
    pmCustomRole.style.borderColor = "";
    const existing = (board.roles || []).find((r) => (r.label || "").toLowerCase() === customLabel.toLowerCase());
    if (existing) {
      chosenRoleId = roleIdOf(existing);
    } else {
      let slug = slugify(customLabel, "role-" + ((board.roles || []).length + 1));
      if ((board.roles || []).some((r) => roleIdOf(r) === slug)) {
        slug = slug + "-" + ((board.roles || []).length + 1);
      }
      chosenRoleId = ensureBoardRole({
        id: slug,
        slug,
        label: customLabel,
        plural: customLabel,
        icon: "✦",
        tone: (board.roles || []).length % 4,
      });
    }
  } else {
    const tplRole = currentTemplateRoles.find((r) => roleIdOf(r) === pmRole);
    if (tplRole) chosenRoleId = ensureBoardRole({ ...tplRole, id: roleIdOf(tplRole), slug: roleIdOf(tplRole) });
  }

  const q = pmQuote.value.trim().slice(0, 240);
  if (!q) {
    pmQuote.focus();
    pmQuote.style.borderColor = "#E2553F";
    return;
  }
  pmQuote.style.borderColor = "";

  const region = REGIONS.includes(pmRegionSel.value) ? pmRegionSel.value : "Americas";
  const place = (pmLocation.value.trim() || "Somewhere out there").slice(0, 120);
  const by = (pmName.value.trim() || "Anonymous").slice(0, 120);
  const cardWidth = Math.max(180, Math.min(320, Number(pmSizeSel.value) || 240));
  const driveUrl = pmDrive.value.trim().slice(0, 500);
  const videoUrl = pmVideo.value.trim().slice(0, 500);
  const role = safeRole(chosenRoleId);
  const shape = safeShape(pmShape);

  if (mode === "live" && isBoardMember && accessToken && editingId != null) {
    try {
      let mediaDisplay = null;
      let mediaThumb = null;
      let mediaId = null;
      if (pmUploadedFile) {
        const uploaded = await uploadStoryImage(pmUploadedFile, {
          boardSlug: board.slug,
          accessToken,
        });
        mediaId = uploaded?.mediaId || null;
        mediaDisplay = uploaded?.displayUrl || null;
        mediaThumb = uploaded?.thumbUrl || mediaDisplay;
      }
      const updates = {
        quote: q,
        byline: by,
        placeName: place,
        region,
        roleSlug: role,
        cardShape: shape,
        cardWidth,
        ...(mediaId ? { mediaId } : {}),
      };
      const res = await authedFetch(`/api/stories/${encodeURIComponent(editingId)}/review`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          action: "edit",
          updates,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message || "Failed to save story changes.");
      }
      const idx = stories.findIndex((x) => String(x.id) === String(editingId));
      if (idx > -1) {
        stories[idx] = {
          ...stories[idx],
          place,
          region,
          role,
          q,
          by,
          shape,
          cardWidth,
          ...(mediaDisplay ? { img: mediaDisplay, thumb: mediaThumb } : {}),
        };
      }
      const editedId = editingId;
      closePinModal();
      renderCards();
      flashCard(editedId);
    } catch (err) {
      setSubmitError(err.message || "Could not update story.");
    }
    return;
  }

  const img =
    pmUploadedImg && String(pmUploadedImg).startsWith("data:image/")
      ? pmUploadedImg
      : resolveCardImage(driveUrl, videoUrl, role);
  const hasVideo = Boolean(youtubeId(videoUrl));

  if (editingId != null) {
    const idx = stories.findIndex((x) => String(x.id) === String(editingId));
    if (idx > -1) {
      stories[idx] = {
        ...stories[idx],
        place,
        region,
        role,
        q,
        text: q,
        full: q,
        by,
        img,
        thumb: img,
        driveUrl,
        video: videoUrl || "",
        hasVideo,
        shape,
        cardWidth,
      };
    }
    const editedId = editingId;
    closePinModal();
    renderCards();
    flashCard(editedId);
    return;
  }

  const n = stories.length;
  const newId = String(n);
  stories.push({
    id: newId,
    numSeed: n,
    place,
    region,
    role,
    q,
    text: q,
    full: q,
    by,
    img,
    thumb: img,
    driveUrl,
    cap: "",
    video: videoUrl || "",
    hasVideo,
    shape,
    tape: safeTape("t" + (n % 4)),
    pin: PIN_COLORS[n % PIN_COLORS.length],
    sticker: STICKERS[n % STICKERS.length],
    rot: ((hash(n) % 7) - 3) + "deg",
    swing: ((hash(n * 3) % 25) / 10 + 1.2).toFixed(1) + "deg",
    swayDur: (3.8 + (hash(n * 5) % 35) / 10).toFixed(1) + "s",
    swayDelay: ((hash(n * 11) % 20) / 10) + "s",
    cardWidth,
  });

  resetFilters();
  closePinModal();
  flashCard(newId);
});

function renderBackgroundMap() {
  if (typeof window.d3 === "undefined" || typeof window.topojson === "undefined") return;
  const atlasPromise = window.WORLD_ATLAS
    ? Promise.resolve(window.WORLD_ATLAS)
    : window.d3.json("/assets/countries-110m.json");
  atlasPromise
    .then((world) => {
      if (!world || !world.objects || !world.objects.countries) return;
      const feats = window.topojson.feature(world, world.objects.countries).features;
      window.d3
        .select("#mapBg")
        .append("g")
        .selectAll("path")
        .data(feats)
        .join("path")
        .attr("d", window.d3.geoPath(window.d3.geoNaturalEarth1().scale(178).translate([480, 250])));
    })
    .catch(() => {
      /* optional decorative background map */
    });
}

function updateLiveNavigationAndMeta() {
  const navMap = document.getElementById("navMap");

  if (mode === "live") {
    const encodedSlug = encodeURIComponent(board.slug || "");
    if (navMap) navMap.href = `/b/${encodedSlug}/map`;
    document.getElementById("boardTitleText").textContent = board.title || "Board";
    document.title = (board.title || "Corkfolk Board") + " - Corkfolk";

    if (boardKicker) {
      if (stories.length === 0) {
        boardKicker.textContent = "A new board, just you so far";
      } else if (meData?.activeWorkspace?.memberCount) {
        const mc = Number(meData.activeWorkspace.memberCount);
        boardKicker.textContent = `Shared with ${mc} ${mc === 1 ? "person" : "people"}`;
      } else {
        boardKicker.textContent = board.visibility === "public" ? "Public board" : "Shared board";
      }
    }

    if (btnPin) {
      btnPin.hidden = !canAdd;
    }

    const addLink = document.getElementById("emptyAddStoryLink");
    const inviteLink = document.getElementById("emptyInviteLink");
    const settingsLink = document.getElementById("emptySettingsLink");
    if (addLink) {
      addLink.href = `/submit.html?b=${encodedSlug}`;
      addLink.hidden = !canAdd;
    }
    if (inviteLink) {
      inviteLink.href = `/admin.html?b=${encodedSlug}#people`;
      inviteLink.hidden = !canManage;
    }
    if (settingsLink) {
      settingsLink.href = `/admin.html?b=${encodedSlug}#settings`;
      settingsLink.hidden = !canManage;
    }
    const emptySub = document.getElementById("emptyBoardSub");
    const emptyGrid = document.getElementById("emptyStepsGrid");
    const emptyHead = emptyBoardSteps ? emptyBoardSteps.querySelector(".empty-board-head") : null;
    const emptyViewer = document.getElementById("emptyBoardViewer");
    const viewerOnly = !canAdd && !canManage;
    if (emptyHead) emptyHead.hidden = viewerOnly;
    if (emptyGrid) emptyGrid.hidden = viewerOnly;
    if (emptySub && !viewerOnly) emptySub.textContent = "Three small steps get it going. Nothing is public until you choose to share it.";
    if (emptyViewer) {
      if (viewerOnly) {
        renderEmpty({
          icon: "pin",
          title: "A clean board, ready for its first pin",
          body: "No stories have been pinned to this board yet. They will show up here as soon as someone adds one.",
          container: emptyViewer,
        });
      } else {
        emptyViewer.hidden = true;
      }
    }

    if (board.visibility === "public" && board.allowIndexing === true) {
      const robots = document.querySelector('meta[name="robots"]');
      if (robots) robots.remove();
    }
  } else {
    if (navMap) navMap.href = "/map.html";
    if (boardKicker) boardKicker.textContent = "Demo board";
    if (btnPin) btnPin.hidden = false;
  }

  document.getElementById("boardTagline").textContent = board.tagline || "stories pinned where they happened";
}

async function init() {
  renderBackgroundMap();
  accessToken = getAccessToken();

  const chromeRes = await initChrome({ mode: "auto", currentPage: "board.html" }).catch(() => ({ me: null }));
  meData = chromeRes?.me || null;
  viewerRole = meData?.activeWorkspace?.role ? String(meData.activeWorkspace.role).toLowerCase() : null;
  canAdd = viewerRole === "owner" || viewerRole === "admin" || viewerRole === "contributor";
  canManage = viewerRole === "owner" || viewerRole === "admin";
  isBoardMember = canAdd || viewerRole === "viewer";

  const viewportEl = document.getElementById("viewport");
  const loadingEl = document.createElement("div");
  loadingEl.className = "cf-state-overlay cf-board-loading";
  renderSkeleton({ kind: "cards", count: 6, label: "Loading the board", container: loadingEl });
  viewportEl?.appendChild(loadingEl);

  try {
    const loaded = await loadBoardData({ accessToken });
    loadingEl.remove();
    mode = loaded.mode;
    board = loaded.board || { roles: [] };
    program = loaded.program || {};
    helpers = loaded.helpers;
    if (mode === "demo") {
      canAdd = true;
    }

    stories = buildStories();
    updateLiveNavigationAndMeta();

    const roles = Array.isArray(board.roles) ? board.roles : [];
    roles.forEach(addRoleFilterChip);
    populateTemplateSelector();

    setGridMode(gridMode);
  } catch (err) {
    loadingEl.remove();
    updateLiveNavigationAndMeta();
    countLabel.textContent = "0 stories";
    boardSurface.innerHTML = "";
    if (err && err.status !== 401) {
      const overlay = document.createElement("div");
      overlay.className = "cf-state-overlay";
      viewportEl?.appendChild(overlay);
      renderLoadError(err, { container: overlay, homeHref: "/workspace.html", homeLabel: "Go to my boards" });
      return;
    }
    emptyState.classList.add("show");
    if (err && err.status === 401) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      emptyStateText.textContent = (err.message || "This board is private.") + " ";
      const signInLink = document.createElement("a");
      signInLink.href = `/login.html?next=${next}`;
      signInLink.textContent = "Sign in";
      emptyStateText.appendChild(signInLink);
    } else {
      emptyStateText.textContent = err?.message || "Could not load this board.";
    }
  }
}

init();
