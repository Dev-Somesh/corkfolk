import { loadBoardData } from "../lib/board-data.js";
import { esc, safeImgUrl, safeShape, safeTape, youtubeId } from "../lib/sanitize.js";
import { getAccessToken } from "../lib/auth.js";
import { initChrome } from "../lib/chrome.js";

const REGIONS = ["All", "Americas", "Africa", "Asia", "Europe", "Oceania"];
const CARD_W = 72;
const PIN_COLORS = [
  ["#ff8a8a", "#E2553F"],
  ["#7ec8e8", "#3498db"],
  ["#9be7b8", "#4E9F7E"],
  ["#ffd07a", "#f39c12"],
  ["#d7b0ff", "#9b59b6"],
  ["#ffb8a0", "#d06040"],
  ["#a8e6cf", "#2e8b57"],
  ["#ffd1dc", "#c0607a"],
];
const SWAYS = [
  { rot: -2.4, swing: 4.0, dur: 2.2, delay: 0 },
  { rot: 1.8, swing: 3.5, dur: 2.6, delay: 0.3 },
  { rot: -1.3, swing: 4.5, dur: 2.0, delay: 0.6 },
  { rot: 2.2, swing: 3.8, dur: 2.4, delay: 0.9 },
  { rot: -1.9, swing: 4.2, dur: 2.1, delay: 0.45 },
  { rot: 1.4, swing: 3.6, dur: 2.7, delay: 0.75 },
  { rot: -2.1, swing: 4.0, dur: 2.3, delay: 1.0 },
  { rot: 1.7, swing: 3.9, dur: 2.5, delay: 0.2 },
];
const SHAPE_STACK_PRIORITY = {
  "shape-torn": 5,
  "shape-ticket": 4,
  "shape-sticky": 3,
  "shape-tag": 2,
  "shape-arch": 1,
};

const ZOOM_SHOW_AT = 1;
const W = 960;
const H = 500;
const OVERLAP_PX = 44;

const tip = document.getElementById("tip");
const mapWrap = document.getElementById("mapWrap");
const popup = document.getElementById("popup");
const helpPanel = document.getElementById("helpPanel");
const pinPicker = document.getElementById("pinPicker");
const btnHowTo = document.getElementById("btnHowTo");
const fWrap = document.getElementById("filters");
const roleWrap = document.getElementById("roleFilters");
const filterDivider = document.getElementById("filterDivider");
const countryBadgesEl = document.getElementById("countryBadges");
const edgeChipWest = document.getElementById("edgeChipWest");
const edgeChipEast = document.getElementById("edgeChipEast");
const btnWholeWorld = document.getElementById("btnWholeWorld");
const mapEmptyOverlay = document.getElementById("mapEmptyOverlay");
const mapKicker = document.getElementById("mapKicker");
const btnAddStoryMap = document.getElementById("btnAddStoryMap");
const btnEmptyAddStory = document.getElementById("btnEmptyAddStory");
const panelKicker = document.getElementById("panelKicker");
const panelCountryName = document.getElementById("panelCountryName");
const panelCountChip = document.getElementById("panelCountChip");
const countryStoryList = document.getElementById("countryStoryList");
const countryPanelEmpty = document.getElementById("countryPanelEmpty");
const isTouchDevice = window.matchMedia("(pointer: coarse)").matches;
const mobileMapQuery = window.matchMedia("(max-width: 820px)");

let mode = "demo";
let board = { roles: [] };
let program = {};
let helpers = null;
let accessToken = null;
let canAdd = true;
let selectedCountryKey = null;
let countryBadgeData = []; // { key, svgX, svgY, count, el }

let activeRegion = "All";
let activeRole = "all";
let currentZoom = 1;
let mapG = null;
let zoomBehavior = null;
let proj = null;
let pathGen = null;

const stackData = [];
const balloonData = [];
const pinPoints = []; // { key, svgX, svgY, isCity }
let stackSeq = 0;

function showBanner(msg, action = null) {
  const b = document.getElementById("banner");
  b.textContent = msg;
  if (action && action.href && action.label) {
    b.appendChild(document.createTextNode(" "));
    const a = document.createElement("a");
    a.href = action.href;
    a.textContent = action.label;
    b.appendChild(a);
  }
  b.style.display = "block";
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

enableDialogLightDismissFallback(popup);
enableDialogLightDismissFallback(helpPanel);
enableDialogLightDismissFallback(pinPicker);

function roleIdOf(r) {
  return (r && (r.id || r.slug)) || "member";
}

function roleOf(id) {
  return helpers ? helpers.roleOf(id) : { id: "member", label: "Member", plural: "Members", icon: "🙂", tone: 0 };
}

function safeRoleId(id) {
  return helpers ? helpers.safeRoleId(id) : "member";
}

function roleTone(id) {
  return helpers ? helpers.roleTone(id) : "tone-0";
}

function hasProgramKey(key) {
  return Boolean(program && key != null && Object.prototype.hasOwnProperty.call(program, key));
}

function nameOf(k) {
  return (hasProgramKey(k) && program[k] && program[k].label) || k;
}

function getFilteredStories(k) {
  const all = (hasProgramKey(k) && program[k] && program[k].stories) || [];
  if (activeRole === "all") return all.map((s, idx) => ({ s, idx }));
  return all
    .map((s, idx) => ({ s, idx }))
    .filter((entry) => safeRoleId(entry.s.role) === activeRole);
}

function isPlaceVisible(k) {
  const entry = hasProgramKey(k) ? program[k] : null;
  if (!entry) return false;
  const regionMatch = activeRegion === "All" || entry.region === activeRegion;
  if (!regionMatch) return false;
  return getFilteredStories(k).length > 0;
}

function svgToViewport(sx, sy) {
  const mr = mapWrap.getBoundingClientRect();
  const base = Math.min(mr.width / W, mr.height / H);
  const t = window.d3.zoomTransform(mapWrap);
  const vx = sx * t.k + t.x;
  const vy = sy * t.k + t.y;
  return [
    mr.left + (mr.width - W * base) / 2 + vx * base,
    mr.top + (mr.height - H * base) / 2 + vy * base,
  ];
}

function repositionStacks() {
  const show = currentZoom >= ZOOM_SHOW_AT;
  stackData.forEach(({ el, svgX, svgY, key }) => {
    const [cx, cy] = svgToViewport(svgX, svgY);
    el.style.left = cx - CARD_W / 2 + "px";
    el.style.top = cy + 22 + "px";
    el.classList.toggle("visible", show && isPlaceVisible(key));
  });
}

function repositionBalloons() {
  const scale = Math.pow(currentZoom, 0.5).toFixed(3);
  balloonData.forEach(({ el, svgX, svgY, k }) => {
    const [cx, cy] = svgToViewport(svgX, svgY);
    el.style.left = cx - 9 + "px";
    el.style.top = cy - 23 + "px";
    el.style.setProperty("--zoom-scale", scale);
    el.style.visibility = isPlaceVisible(k) ? "visible" : "hidden";
  });
}

window.addEventListener("resize", () => {
  requestAnimationFrame(repositionStacks);
  requestAnimationFrame(repositionBalloons);
});

function cardExtras(shape) {
  if (shape === "shape-ticket") return '<span class="ticket-stamp" aria-hidden="true">voice</span>';
  if (shape === "shape-tag") return '<span class="tag-hole" aria-hidden="true"></span>';
  return "";
}

function placeholderMiniImg(role) {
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
    `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#${colors[0]}"/><stop offset="1" stop-color="#${colors[1]}"/></linearGradient></defs>` +
    `<rect width="160" height="120" fill="url(#g)"/><text x="80" y="66" font-size="38" text-anchor="middle" dominant-baseline="middle">${esc(icon)}</text></svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

function pickStoryEntries(k) {
  const all = getFilteredStories(k);
  if (!all.length) return [];
  const firstRoleId = roleIdOf((board.roles || [])[0]);
  const firstIdx = all.findIndex((e) => safeRoleId(e.s.role) === firstRoleId);
  const a = firstIdx >= 0 ? firstIdx : 0;
  const b = all.findIndex((e, i) => i !== a && safeRoleId(e.s.role) !== safeRoleId(all[a].s.role));
  if (b >= 0) return [all[a], all[b]];
  return all.slice(0, 2);
}

function orderStackEntries(k, entries) {
  if (entries.length < 2) return entries;
  return [...entries].sort((a, b) => {
    const sa = safeShape(a.s.shape || helpers.getStoryMeta(k, a.idx).shape);
    const sb = safeShape(b.s.shape || helpers.getStoryMeta(k, b.idx).shape);
    return (SHAPE_STACK_PRIORITY[sb] || 0) - (SHAPE_STACK_PRIORITY[sa] || 0);
  });
}

function smallCardHtml(s, meta) {
  const shape = safeShape(s.shape || meta.shape);
  const tape = safeTape(s.tape || meta.tape);
  const img = safeImgUrl(s.thumb || s.img) || placeholderMiniImg(s.role);
  const byFirst = (s.by || "Anonymous").split(",")[0];
  const mediaHtml =
    shape === "shape-sticky"
      ? ""
      : `<div class="media"><img src="${esc(img)}" alt="${esc(s.cap || byFirst)}" loading="lazy" /></div>`;
  return (
    `<div class="map-card">` +
    `<span class="washi ${tape}" aria-hidden="true"></span>` +
    `<article class="frame ${shape}">` +
    cardExtras(shape) +
    mediaHtml +
    `<div class="body">` +
    `  <p class="quote">"${esc(s.q)}"</p>` +
    `  <div class="byline">${esc(byFirst)}</div>` +
    `</div>` +
    `</article>` +
    `</div>`
  );
}

function clearPlacedPins() {
  stackData.forEach(({ el }) => el.remove());
  stackData.length = 0;
  balloonData.forEach(({ el }) => el.remove());
  balloonData.length = 0;
  stackSeq = 0;
}

function createBalloon(k, svgX, svgY, picks, pin) {
  const s = picks[0].s;
  const isDouble = picks.length === 2;
  const [cx, cy] = svgToViewport(svgX, svgY);
  const img = safeImgUrl(s.thumb || s.img) || placeholderMiniImg(s.role);

  const el = document.createElement("div");
  el.className = "map-balloon";
  el.dataset.key = k;
  el.setAttribute("role", "button");
  el.setAttribute("tabindex", "0");
  el.setAttribute("aria-label", "Stories from " + nameOf(k) + (isDouble ? " (2 stories)" : ""));
  el.style.cssText = `--pin:${pin[1]};left:${cx - 9}px;top:${cy - 23}px;position:fixed;`;

  el.innerHTML =
    `<div class="balloon-circle">` +
    `  <img src="${esc(img)}" alt="${esc(nameOf(k))}" loading="lazy" />` +
    `</div>` +
    `<div class="balloon-tail"></div>` +
    (isDouble ? `<div class="balloon-count" aria-hidden="true">2</div>` : "");

  el.addEventListener("click", () => showPickerOrOpen({ k, svgX, svgY, picks, pin }));
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      showPickerOrOpen({ k, svgX, svgY, picks, pin });
    }
  });

  document.body.appendChild(el);
  balloonData.push({ el, svgX, svgY, k, picks, pin });
}

function createStack(k, svgX, svgY) {
  const picks = orderStackEntries(k, pickStoryEntries(k));
  if (!picks.length) return;
  const i = stackSeq++;
  const sw = SWAYS[i % SWAYS.length];
  const firstMeta = helpers.getStoryMeta(k, picks[0].idx);
  const pin = PIN_COLORS[firstMeta.globalIdx % PIN_COLORS.length];

  if (isTouchDevice) {
    createBalloon(k, svgX, svgY, picks, pin);
    return;
  }

  const [cx, cy] = svgToViewport(svgX, svgY);
  const isDouble = picks.length === 2;

  const el = document.createElement("div");
  el.className = "card-stack " + (isDouble ? "double" : "single");
  el.dataset.key = k;
  el.dataset.stackIdx = String(i);
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", "Stories from " + nameOf(k));
  el.style.cssText =
    `left:${cx - CARD_W / 2}px;top:${cy + 22}px;` +
    `--rot:${sw.rot}deg;--swing:${sw.swing}deg;` +
    `--sway-dur:${sw.dur}s;--sway-delay:${sw.delay}s;` +
    `--pin:${pin[1]};--pin-hi:${pin[0]}`;

  picks.forEach(({ s, idx }) => {
    const meta = helpers.getStoryMeta(k, idx);
    const tmp = document.createElement("div");
    tmp.innerHTML = smallCardHtml(s, meta);
    const mc = tmp.firstChild;
    mc.setAttribute("tabindex", "0");
    mc.setAttribute("role", "button");
    mc.setAttribute("aria-label", "Story by " + (s.by || "Anonymous").split(",")[0] + " from " + nameOf(k));
    mc.addEventListener("click", (e) => {
      e.stopPropagation();
      openModal(k, idx, pin);
    });
    mc.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openModal(k, idx, pin);
      }
    });
    el.appendChild(mc);
  });

  document.body.appendChild(el);
  stackData.push({ el, svgX, svgY, key: k });
}

function svgToMapLocal(sx, sy) {
  const mr = mapWrap.getBoundingClientRect();
  const base = Math.min(mr.width / W, mr.height / H);
  const t = window.d3.zoomTransform(mapWrap);
  const vx = sx * t.k + t.x;
  const vy = sy * t.k + t.y;
  return [
    (mr.width - W * base) / 2 + vx * base,
    (mr.height - H * base) / 2 + vy * base,
  ];
}

function repositionCountryBadges() {
  if (!countryBadgesEl || !countryBadgeData.length) {
    if (edgeChipWest) edgeChipWest.hidden = true;
    if (edgeChipEast) edgeChipEast.hidden = true;
    return;
  }
  const mr = mapWrap.getBoundingClientRect();
  const placed = [];
  const offLeft = [];
  const offRight = [];
  const MIN_SEP = 34;

  countryBadgeData.forEach((b) => {
    const [lx, ly] = svgToMapLocal(b.svgX, b.svgY);
    if (lx < 16) {
      offLeft.push(b);
      b.el.style.display = "none";
      return;
    }
    if (lx > mr.width - 16) {
      offRight.push(b);
      b.el.style.display = "none";
      return;
    }
    if (ly < 16 || ly > mr.height - 16) {
      b.el.style.display = "none";
      return;
    }

    let x = lx;
    let y = ly;
    for (let iter = 0; iter < 8; iter++) {
      let nudged = false;
      for (const p of placed) {
        const dx = x - p.x;
        const dy = y - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist < MIN_SEP) {
          const angle = dist > 0.1 ? Math.atan2(dy, dx) : (placed.length * 1.1);
          const push = (MIN_SEP - dist) * 0.65;
          x += Math.cos(angle) * push;
          y += Math.sin(angle) * push;
          nudged = true;
        }
      }
      if (!nudged) break;
    }
    x = Math.max(18, Math.min(mr.width - 18, x));
    y = Math.max(18, Math.min(mr.height - 18, y));
    placed.push({ x, y });
    b.el.style.display = "inline-flex";
    b.el.style.left = `${x}px`;
    b.el.style.top = `${y}px`;
  });

  if (edgeChipWest) {
    if (offLeft.length > 0 && mobileMapQuery.matches) {
      const first = offLeft[0];
      const total = offLeft.reduce((acc, item) => acc + item.count, 0);
      edgeChipWest.textContent = offLeft.length === 1 ? `‹ ${nameOf(first.key)} ${first.count}` : `‹ ${offLeft.length} west (${total})`;
      edgeChipWest.dataset.targetKey = first.key;
      edgeChipWest.hidden = false;
    } else {
      edgeChipWest.hidden = true;
    }
  }
  if (edgeChipEast) {
    if (offRight.length > 0 && mobileMapQuery.matches) {
      const first = offRight[0];
      const total = offRight.reduce((acc, item) => acc + item.count, 0);
      edgeChipEast.textContent = offRight.length === 1 ? `${nameOf(first.key)} ${first.count} ›` : `${offRight.length} east (${total}) ›`;
      edgeChipEast.dataset.targetKey = first.key;
      edgeChipEast.hidden = false;
    } else {
      edgeChipEast.hidden = true;
    }
  }
}

function zoomToCountry(k, instant = false) {
  if (!zoomBehavior || !window.d3) return;
  const pt = pinPoints.find((p) => p.key === k);
  if (!pt) return;
  const d3 = window.d3;
  const mr = mapWrap.getBoundingClientRect();
  if (!mr.width || !mr.height) return;
  const scale = mobileMapQuery.matches ? 2.8 : 2.2;
  const tx = W / 2 - pt.svgX * scale;
  const ty = H / 2 - pt.svgY * scale;
  const ms = instant || matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 400;
  const sel = d3.select("#mapWrap");
  const transform = d3.zoomIdentity.translate(tx, ty).scale(scale);
  if (ms === 0) {
    sel.call(zoomBehavior.transform, transform);
  } else {
    sel.transition().duration(ms).call(zoomBehavior.transform, transform);
  }
}

function renderCountryPanel() {
  const visibleKeys = pinPoints.map((p) => p.key).filter((k) => isPlaceVisible(k));
  const totalStories = visibleKeys.reduce((sum, k) => sum + getFilteredStories(k).length, 0);

  if (mapKicker) {
    if (visibleKeys.length === 0) {
      mapKicker.textContent = "No places pinned yet";
    } else {
      mapKicker.textContent = `${totalStories} ${totalStories === 1 ? "story" : "stories"} across ${visibleKeys.length} ${visibleKeys.length === 1 ? "country" : "countries"}`;
    }
  }

  if (mapEmptyOverlay) {
    mapEmptyOverlay.classList.toggle("show", visibleKeys.length === 0);
  }

  if (visibleKeys.length === 0) {
    selectedCountryKey = null;
    if (panelKicker) panelKicker.textContent = "Places";
    if (panelCountryName) panelCountryName.textContent = "Nothing here yet";
    if (panelCountChip) panelCountChip.textContent = "0 countries";
    if (countryStoryList) {
      countryStoryList.innerHTML = "";
      countryStoryList.hidden = true;
    }
    if (countryPanelEmpty) countryPanelEmpty.hidden = false;
    return;
  }

  if (!selectedCountryKey || !visibleKeys.includes(selectedCountryKey)) {
    selectedCountryKey = visibleKeys[0];
  }

  if (countryPanelEmpty) countryPanelEmpty.hidden = true;
  if (countryStoryList) countryStoryList.hidden = false;

  const entries = getFilteredStories(selectedCountryKey);
  if (panelKicker) panelKicker.textContent = "Selected country";
  if (panelCountryName) panelCountryName.textContent = nameOf(selectedCountryKey);
  if (panelCountChip) {
    panelCountChip.textContent = `${entries.length} ${entries.length === 1 ? "story" : "stories"}`;
  }

  if (countryStoryList) {
    countryStoryList.innerHTML = entries
      .map(({ s, idx }) => {
        const img = safeImgUrl(s.thumb || s.img) || placeholderMiniImg(s.role);
        const rObj = roleOf(s.role);
        const metaParts = [s.place || nameOf(selectedCountryKey), s.date || "", (s.by || "").split(",")[0].trim()].filter(Boolean);
        return `
          <button type="button" class="country-story-row" data-story-idx="${idx}">
            <img class="country-story-thumb" src="${esc(img)}" alt="" loading="lazy" />
            <div class="country-story-info">
              <p class="country-story-quote">${esc(s.q || "")}</p>
              <div class="country-story-meta">${esc(metaParts.join(" · "))} · <span class="badge ${roleTone(s.role)}">${esc(rObj.label)}</span></div>
            </div>
          </button>`;
      })
      .join("");

    countryStoryList.querySelectorAll(".country-story-row").forEach((row) => {
      row.addEventListener("click", () => {
        const idx = Number(row.dataset.storyIdx);
        openModal(selectedCountryKey, idx);
      });
    });
  }
}

function selectCountry(k) {
  if (!k || !isPlaceVisible(k)) return;
  selectedCountryKey = k;
  if (mapG) {
    mapG.selectAll("path.country").classed("selected", (f) => f.__key === selectedCountryKey);
  }
  countryBadgeData.forEach((b) => {
    b.el.classList.toggle("selected", b.key === selectedCountryKey);
  });
  renderCountryPanel();
}

function rebuildVisiblePins() {
  clearPlacedPins();
  if (countryBadgesEl) countryBadgesEl.innerHTML = "";
  countryBadgeData = [];

  const visibleKeys = pinPoints.map((p) => p.key).filter((k) => isPlaceVisible(k));
  if (!selectedCountryKey || !visibleKeys.includes(selectedCountryKey)) {
    selectedCountryKey = visibleKeys[0] || null;
  }

  pinPoints.forEach((pt) => {
    const entries = getFilteredStories(pt.key);
    if (!entries.length || !isPlaceVisible(pt.key)) return;
    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "country-badge" + (pt.key === selectedCountryKey ? " selected" : "");
    badge.textContent = String(entries.length);
    badge.setAttribute("aria-label", `${nameOf(pt.key)}: ${entries.length} ${entries.length === 1 ? "story" : "stories"}`);
    badge.addEventListener("click", (e) => {
      e.stopPropagation();
      selectCountry(pt.key);
    });
    if (countryBadgesEl) countryBadgesEl.appendChild(badge);
    countryBadgeData.push({
      key: pt.key,
      svgX: pt.svgX,
      svgY: pt.svgY,
      count: entries.length,
      el: badge,
    });
  });

  if (mapG) {
    mapG.selectAll("path.country")
      .classed("dim", (f) => Boolean(f.__key) && !isPlaceVisible(f.__key))
      .classed("selected", (f) => Boolean(f.__key) && f.__key === selectedCountryKey);
  }

  renderCountryPanel();
  repositionCountryBadges();
}

function quickTip(k, e) {
  tip.innerHTML = `<b>${esc(nameOf(k))}</b>`;
  tip.classList.add("show");
  const r = mapWrap.getBoundingClientRect();
  let x = e.clientX - r.left + 14;
  let y = e.clientY - r.top + 14;
  if (x + tip.offsetWidth > r.width) x = e.clientX - r.left - tip.offsetWidth - 14;
  if (y + tip.offsetHeight > r.height) y = e.clientY - r.top - tip.offsetHeight - 14;
  tip.style.left = x + "px";
  tip.style.top = y + "px";
}

function hideTip() {
  tip.classList.remove("show");
}

function openModal(k, storyIdx, pinColors) {
  const allStories = (hasProgramKey(k) && program[k] && program[k].stories) || [];
  const filteredEntries = getFilteredStories(k);
  const pool = filteredEntries.length ? filteredEntries : allStories.map((s, idx) => ({ s, idx }));
  let currentPos = pool.findIndex((e) => e.idx === storyIdx);
  if (currentPos < 0) currentPos = 0;

  const entry = pool[currentPos];
  if (!entry) return;
  const s = entry.s;
  const meta = helpers.getStoryMeta(k, entry.idx);
  const pin = pinColors || PIN_COLORS[meta.globalIdx % PIN_COLORS.length];
  const shape = safeShape(s.shape || meta.shape);
  const tape = safeTape(s.tape || meta.tape);
  const parts = (s.by || "Anonymous").split(",").map((p) => p.trim());
  const name = parts[0] || "Anonymous";
  const detail = parts.slice(1).join(", ");
  const yt = youtubeId(s.video);
  const img = safeImgUrl(s.img || s.thumb) || placeholderMiniImg(s.role);

  let mediaHtml = "";
  if (yt) {
    mediaHtml = `<div class="media"><iframe class="mvideo" src="https://www.youtube-nocookie.com/embed/${esc(yt)}?rel=0" title="Story video" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`;
  } else if (shape !== "shape-sticky") {
    mediaHtml = `<div class="media"><img src="${esc(img)}" alt="${esc(s.cap || name)}" /></div>`;
  }

  const curSlug = mode === "live" && board.slug ? board.slug : "";
  const takedownQs = new URLSearchParams();
  if (curSlug) takedownQs.set("board", curSlug);
  if (s.id) takedownQs.set("story", String(s.id));
  const takedownHref = `/takedown.html${takedownQs.toString() ? `?${takedownQs.toString()}` : ""}`;
  const consentNote = `Shared with consent. ${esc(name)} and everyone pictured agreed to this story being pinned to this board.`;

  const pagerHtml =
    pool.length > 1
      ? `<div class="pop-pager">` +
        `<button type="button" id="popPrev" aria-label="Previous story">← Previous</button>` +
        `<span>${currentPos + 1} of ${pool.length}</span>` +
        `<button type="button" id="popNext" aria-label="Next story">Next →</button>` +
        `</div>`
      : "";

  popup.dataset.key = k;
  popup.style.setProperty("--pin", pin[1]);
  popup.style.setProperty("--pin-hi", pin[0]);

  popup.innerHTML =
    `<div class="modal-pin">` +
    `  <span class="washi ${tape}" aria-hidden="true"></span>` +
    `  <article class="frame ${shape}">` +
    cardExtras(shape) +
    `    <button type="button" class="pop-close" id="popClose" aria-label="Close">×</button>` +
    mediaHtml +
    `    <div class="mbody">` +
    `      <div class="loc">${esc(s.place || nameOf(k))}</div>` +
    `      <span class="badge ${roleTone(s.role)}">${esc(roleOf(s.role).label)}</span>` +
    `      <p class="quote">"${esc(s.q)}"</p>` +
    (s.full && s.full !== s.q ? `<p class="full-copy">${esc(s.full)}</p>` : "") +
    `      <div class="divider"></div>` +
    `      <div class="byname">${esc(name)}</div>` +
    (detail ? `<p class="bydetail">${esc(detail)}</p>` : "") +
    `      <p style="margin:10px 0 6px;padding:8px 10px;border-radius:8px;background:rgba(78,159,126,0.1);font-size:12px;line-height:1.45;color:#1E2A30;">✓ ${consentNote}</p>` +
    `      <p style="margin:6px 0 0;font-size:12px;"><a href="${esc(takedownHref)}" style="color:#E2553F;font-weight:600;text-decoration:none;">Report or request removal</a></p>` +
    pagerHtml +
    `    </div>` +
    `  </article>` +
    `</div>`;

  document.getElementById("popClose").addEventListener("click", closeModal);
  const popPrev = document.getElementById("popPrev");
  const popNext = document.getElementById("popNext");
  if (popPrev) {
    popPrev.addEventListener("click", () => {
      const nextPos = (currentPos - 1 + pool.length) % pool.length;
      openModal(k, pool[nextPos].idx, pin);
    });
  }
  if (popNext) {
    popNext.addEventListener("click", () => {
      const nextPos = (currentPos + 1) % pool.length;
      openModal(k, pool[nextPos].idx, pin);
    });
  }

  if (!popup.open) popup.showModal();
  requestAnimationFrame(() => document.getElementById("popClose")?.focus());
}

function closeModal() {
  if (popup.open) popup.close();
}

popup.addEventListener("close", () => {
  const iframe = popup.querySelector("iframe");
  if (iframe) iframe.removeAttribute("src");
});

function showPickerOrOpen(entry) {
  const [cx, cy] = svgToViewport(entry.svgX, entry.svgY);
  const nearby = balloonData.filter((b) => {
    if (b.k === entry.k || b.el.style.visibility === "hidden") return false;
    const [bx, by] = svgToViewport(b.svgX, b.svgY);
    return Math.hypot(bx - cx, by - cy) <= OVERLAP_PX;
  });
  if (nearby.length === 0) {
    openModal(entry.k, entry.picks[0].idx, entry.pin);
  } else {
    showPicker([entry, ...nearby]);
  }
}

function showPicker(entries) {
  const list = document.getElementById("pickerList");
  list.innerHTML = "";
  entries.forEach((e) => {
    const s = e.picks[0].s;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "picker-item";
    btn.innerHTML =
      `<div class="picker-dot" style="background:${esc(e.pin[1])}"></div>` +
      `<div><p class="picker-name">${esc(nameOf(e.k))}</p>` +
      `<p class="picker-by">${esc((s.by || "Anonymous").split(",")[0])}</p></div>`;
    btn.addEventListener("click", () => {
      if (pinPicker.open) pinPicker.close();
      openModal(e.k, e.picks[0].idx, e.pin);
    });
    list.appendChild(btn);
  });
  if (!pinPicker.open) pinPicker.showModal();
}

function isFiniteCoordValue(v) {
  return v != null && v !== "" && Number.isFinite(Number(v));
}

function resolveCoordsForProgramKey(k) {
  const entry = hasProgramKey(k) ? program[k] : null;
  if (!entry) return null;
  if (
    Array.isArray(entry.coords) &&
    entry.coords.length === 2 &&
    isFiniteCoordValue(entry.coords[0]) &&
    isFiniteCoordValue(entry.coords[1])
  ) {
    return [Number(entry.coords[0]), Number(entry.coords[1])];
  }
  if (entry.lng != null && entry.lat != null && isFiniteCoordValue(entry.lng) && isFiniteCoordValue(entry.lat)) {
    return [Number(entry.lng), Number(entry.lat)];
  }
  const stories = entry.stories || [];
  for (const s of stories) {
    if (
      Array.isArray(s.coords) &&
      s.coords.length === 2 &&
      isFiniteCoordValue(s.coords[0]) &&
      isFiniteCoordValue(s.coords[1])
    ) {
      return [Number(s.coords[0]), Number(s.coords[1])];
    }
    if (s.lng != null && s.lat != null && isFiniteCoordValue(s.lng) && isFiniteCoordValue(s.lat)) {
      return [Number(s.lng), Number(s.lat)];
    }
  }
  return null;
}

function buildIsoLookup() {
  const isoLookup = Object.create(null);
  Object.keys(program || {}).forEach((k) => {
    const entry = program[k] || {};
    const candidates = [entry.iso];
    (entry.stories || []).forEach((s) => {
      if (s && s.iso) candidates.push(s.iso);
    });
    candidates.forEach((rawIso) => {
      if (!rawIso) return;
      const str = String(rawIso).trim();
      if (!str) return;
      isoLookup[str] = k;
      const num = parseInt(str, 10);
      if (Number.isFinite(num)) isoLookup[String(num)] = k;
    });
  });
  return isoLookup;
}

function drawMap(world) {
  const d3 = window.d3;
  const topojson = window.topojson;
  const isoLookup = buildIsoLookup();
  const feats = topojson.feature(world, world.objects.countries).features;

  feats.forEach((f) => {
    const featName = f.properties && f.properties.name;
    f.__key =
      isoLookup[String(f.id)] ||
      (featName && Object.prototype.hasOwnProperty.call(program, featName) ? featName : null);
  });

  mapG = d3.select("#map").append("g");
  mapG
    .selectAll("path")
    .data(feats)
    .join("path")
    .attr("d", pathGen)
    .attr("class", (f) => "country" + (f.__key ? " served" : ""))
    .attr("data-key", (f) => f.__key || "")
    .on("mousemove", (e, f) => {
      if (f.__key && isPlaceVisible(f.__key)) quickTip(f.__key, e);
    })
    .on("click", (e, f) => {
      if (f.__key && isPlaceVisible(f.__key)) {
        selectCountry(f.__key);
      }
    })
    .on("mouseleave", hideTip);

  const OVERRIDES = {
    India: [612, 210],
    Russia: [760, 118],
  };

  pinPoints.length = 0;
  const placedKeys = new Set();

  // Country-level only (privacy): place centroid pins for countries with stories
  feats.forEach((f) => {
    if (!f.__key || placedKeys.has(f.__key) || !hasProgramKey(f.__key) || !program[f.__key]?.stories?.length) return;
    const [sx, sy] = Object.prototype.hasOwnProperty.call(OVERRIDES, f.__key)
      ? OVERRIDES[f.__key]
      : pathGen.centroid(f);
    if (Number.isNaN(sx) || Number.isNaN(sy)) return;
    placedKeys.add(f.__key);
    pinPoints.push({ key: f.__key, svgX: sx, svgY: sy, isCity: false });
  });

  // Fallback for any program keys with coordinates not matched to a country polygon
  Object.keys(program || {}).forEach((k) => {
    if (placedKeys.has(k) || !program[k]?.stories?.length) return;
    const coords = resolveCoordsForProgramKey(k);
    if (!coords) return;
    const projected = proj(coords);
    if (!projected || Number.isNaN(projected[0]) || Number.isNaN(projected[1])) return;
    placedKeys.add(k);
    pinPoints.push({ key: k, svgX: projected[0], svgY: projected[1], isCity: false });
  });

  rebuildVisiblePins();

  const params = new URLSearchParams(window.location.search);
  const reqCountry = params.get("country");
  const reqStory = params.get("story");
  if (reqCountry && isPlaceVisible(reqCountry)) {
    selectCountry(reqCountry);
  }
  if (mobileMapQuery.matches && selectedCountryKey) {
    zoomToCountry(selectedCountryKey, true);
  }
  if (reqStory && selectedCountryKey) {
    const entries = getFilteredStories(selectedCountryKey);
    const match = entries.find(({ s }) => String(s.id) === String(reqStory));
    if (match) openModal(selectedCountryKey, match.idx);
  }
}

function setupZoomAndHelp() {
  const d3 = window.d3;
  proj = d3.geoNaturalEarth1().scale(178).translate([W / 2, H / 2 + 8]);
  pathGen = d3.geoPath(proj);

  const mapWrapSel = d3.select("#mapWrap");
  zoomBehavior = d3
    .zoom()
    .scaleExtent([1, 10])
    .translateExtent([
      [-W * 0.6, -H * 0.6],
      [W * 1.6, H * 1.6],
    ])
    .on("zoom", (event) => {
      if (mapG) mapG.attr("transform", event.transform);
      currentZoom = event.transform.k;
      requestAnimationFrame(repositionCountryBadges);
    });
  mapWrapSel.call(zoomBehavior);

  if (btnWholeWorld) {
    btnWholeWorld.addEventListener("click", () => {
      const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 400;
      mapWrapSel.transition().duration(ms).call(zoomBehavior.transform, d3.zoomIdentity);
    });
  }
  if (edgeChipWest) {
    edgeChipWest.addEventListener("click", () => {
      const k = edgeChipWest.dataset.targetKey;
      if (k) {
        selectCountry(k);
        zoomToCountry(k);
      }
    });
  }
  if (edgeChipEast) {
    edgeChipEast.addEventListener("click", () => {
      const k = edgeChipEast.dataset.targetKey;
      if (k) {
        selectCountry(k);
        zoomToCountry(k);
      }
    });
  }
  window.addEventListener("resize", () => requestAnimationFrame(repositionCountryBadges));

  const zoomMs = (ms) => (matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms);
  document.getElementById("btnZoomIn").addEventListener("click", () => {
    mapWrapSel.transition().duration(zoomMs(300)).call(zoomBehavior.scaleBy, 1.9);
  });
  document.getElementById("btnZoomOut").addEventListener("click", () => {
    mapWrapSel.transition().duration(zoomMs(300)).call(zoomBehavior.scaleBy, 1 / 1.9);
  });
  document.getElementById("btnZoomReset").addEventListener("click", () => {
    mapWrapSel.transition().duration(zoomMs(400)).call(zoomBehavior.transform, d3.zoomIdentity);
  });

  btnHowTo.addEventListener("click", () => {
    btnHowTo.setAttribute("aria-expanded", "true");
    if (!helpPanel.open) helpPanel.showModal();
  });
  document.getElementById("dismissHelp").addEventListener("click", () => {
    if (helpPanel.open) helpPanel.close();
  });
  helpPanel.addEventListener("close", () => {
    btnHowTo.setAttribute("aria-expanded", "false");
  });

  if (isTouchDevice) {
    const hdrP = document.getElementById("mapTagline");
    if (hdrP) hdrP.textContent = "Tap a pin to read a story · filter by region or voice · pinch to zoom";
    const ol = helpPanel.querySelector("ol");
    if (ol) {
      ol.innerHTML =
        "<li><b>Tap:</b> tap a balloon pin to open that place's story</li>" +
        "<li><b>Pinch:</b> pinch to zoom in on a region; spread to zoom out</li>" +
        "<li><b>Drag:</b> drag to pan around the map</li>" +
        "<li><b>Filter:</b> pick a region or voice with the chips above</li>" +
        "<li><b>Badge:</b> a 2 badge means two stories are available</li>";
    }
  }
}

function buildFilterChips() {
  REGIONS.forEach((r) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (r === "All" ? " active" : "");
    b.textContent = r;
    b.addEventListener("click", () => {
      activeRegion = r;
      [...fWrap.children].forEach((c) => c.classList.toggle("active", c === b));
      rebuildVisiblePins();
      if (popup.open && !isPlaceVisible(popup.dataset.key)) closeModal();
    });
    fWrap.appendChild(b);
  });

  const allRoleBtn = roleWrap.querySelector('[data-role="all"]');
  allRoleBtn.addEventListener("click", () => {
    activeRole = "all";
    roleWrap.querySelectorAll("[data-role]").forEach((c) => {
      c.classList.toggle("active", c === allRoleBtn);
      c.setAttribute("aria-pressed", String(c === allRoleBtn));
    });
    rebuildVisiblePins();
    if (popup.open && !isPlaceVisible(popup.dataset.key)) closeModal();
  });

  (board.roles || []).forEach((r) => {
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
      rebuildVisiblePins();
      if (popup.open && !isPlaceVisible(popup.dataset.key)) closeModal();
    });
    roleWrap.appendChild(b);
  });
}

function updateLiveNavigationAndMeta() {
  const navBoard = document.getElementById("navBoard");

  if (mode === "live") {
    const encodedSlug = encodeURIComponent(board.slug || "");
    if (navBoard) navBoard.href = `/b/${encodedSlug}`;
    if (btnAddStoryMap) {
      btnAddStoryMap.href = `/submit.html?b=${encodedSlug}`;
      btnAddStoryMap.hidden = !canAdd;
    }
    if (btnEmptyAddStory) {
      btnEmptyAddStory.href = `/submit.html?b=${encodedSlug}`;
      btnEmptyAddStory.hidden = !canAdd;
    }
    document.getElementById("mapTitleText").textContent = board.title || "Corkfolk Map";
    document.title = (board.title || "Corkfolk") + " Map - Corkfolk";
    if (!isTouchDevice) {
      document.getElementById("mapTagline").textContent = board.tagline || "Stories pinned where they happened";
    }
    if (board.visibility === "public" && board.allowIndexing === true) {
      const robots = document.querySelector('meta[name="robots"]');
      if (robots) robots.remove();
    }
  } else {
    if (navBoard) navBoard.href = "/board.html";
    if (btnAddStoryMap) {
      btnAddStoryMap.href = "/board.html";
      btnAddStoryMap.hidden = false;
    }
    if (btnEmptyAddStory) {
      btnEmptyAddStory.href = "/board.html";
      btnEmptyAddStory.hidden = false;
    }
  }

  document.getElementById("legendActive").textContent = board.mapActiveLabel || "Has stories";
  document.getElementById("legendInactive").textContent = board.mapInactiveLabel || "No stories yet";
}

async function init() {
  if (typeof window.d3 === "undefined" || typeof window.topojson === "undefined") {
    showBanner("Map library did not load. Check vendor/d3.min.js.");
    return;
  }

  setupZoomAndHelp();
  accessToken = getAccessToken();

  const chromeRes = await initChrome({ mode: "auto", dark: true, currentPage: "map.html" }).catch(() => ({ me: null }));
  const me = chromeRes?.me || null;
  const viewerRole = me?.activeWorkspace?.role ? String(me.activeWorkspace.role).toLowerCase() : null;
  canAdd = viewerRole === "owner" || viewerRole === "admin" || viewerRole === "contributor";

  try {
    const loaded = await loadBoardData({ accessToken });
    mode = loaded.mode;
    board = loaded.board || { roles: [] };
    program = loaded.program || {};
    helpers = loaded.helpers;
    if (mode === "demo") {
      canAdd = true;
    }

    const hasStories = Object.values(program || {}).some((entry) => Array.isArray(entry?.stories) && entry.stories.length > 0);
    if (fWrap) fWrap.hidden = !hasStories;
    if (roleWrap) roleWrap.hidden = !hasStories;
    if (filterDivider) filterDivider.hidden = !hasStories;

    updateLiveNavigationAndMeta();
    if (hasStories) buildFilterChips();

    const world = window.WORLD_ATLAS
      ? window.WORLD_ATLAS
      : await window.d3.json("/assets/countries-110m.json");
    if (!world) {
      showBanner("World map data failed to load.");
      return;
    }
    drawMap(world);
  } catch (err) {
    updateLiveNavigationAndMeta();
    if (err && (err.status === 401 || err.status === 403)) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      showBanner(err.message || "This board is private.", {
        href: `/login.html?next=${next}`,
        label: "Sign in",
      });
    } else {
      showBanner(err?.message || "Failed to load board map.");
    }
  }
}

init();
