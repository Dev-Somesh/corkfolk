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
const isTouchDevice = window.matchMedia("(pointer: coarse)").matches;

let mode = "demo";
let board = { roles: [] };
let program = {};
let helpers = null;
let accessToken = null;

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

function rebuildVisiblePins() {
  clearPlacedPins();
  pinPoints.forEach((pt) => {
    if (getFilteredStories(pt.key).length > 0) {
      createStack(pt.key, pt.svgX, pt.svgY);
    }
  });
  if (mapG) {
    mapG.selectAll("path.country").classed("dim", (f) => Boolean(f.__key) && !isPlaceVisible(f.__key));
    mapG.selectAll("circle.city-dot").classed("dim", function () {
      return !isPlaceVisible(this.dataset.key);
    });
  }
  repositionStacks();
  repositionBalloons();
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

  const pagerHtml =
    pool.length > 1
      ? `<div class="pop-pager">` +
        `<button type="button" id="popPrev" aria-label="Previous story">← Prev</button>` +
        `<span>${currentPos + 1} / ${pool.length}</span>` +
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
    `      <div class="loc">${esc(nameOf(k))}</div>` +
    `      <span class="badge ${roleTone(s.role)}">${esc(roleOf(s.role).label)}</span>` +
    `      <p class="quote">"${esc(s.q)}"</p>` +
    (s.full && s.full !== s.q ? `<p class="full-copy">${esc(s.full)}</p>` : "") +
    `      <div class="divider"></div>` +
    `      <div class="byname">${esc(name)}</div>` +
    (detail ? `<p class="bydetail">${esc(detail)}</p>` : "") +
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
    .on("mouseleave", hideTip);

  const OVERRIDES = {
    India: [612, 210],
    Russia: [760, 118],
  };

  pinPoints.length = 0;
  const placedKeys = new Set();

  // 1. Place explicit city pins from global CITIES (demo mode) and program entries with coordinates
  const cityCoordsByKey = new Map();
  const citiesList = (typeof window !== "undefined" && window.CITIES) || (typeof CITIES !== "undefined" ? CITIES : null);
  if (Array.isArray(citiesList)) {
    citiesList.forEach((c) => {
      if (c && c.key && Array.isArray(c.coords) && c.coords.length === 2) {
        cityCoordsByKey.set(c.key, [Number(c.coords[0]), Number(c.coords[1])]);
      }
    });
  }
  Object.keys(program || {}).forEach((k) => {
    if (!cityCoordsByKey.has(k)) {
      const coords = resolveCoordsForProgramKey(k);
      if (coords) cityCoordsByKey.set(k, coords);
    }
  });

  cityCoordsByKey.forEach((coords, k) => {
    if (!hasProgramKey(k) || !program[k] || !program[k].stories || !program[k].stories.length) return;
    const projected = proj(coords);
    if (!projected || Number.isNaN(projected[0]) || Number.isNaN(projected[1])) return;
    const [sx, sy] = projected;
    placedKeys.add(k);
    pinPoints.push({ key: k, svgX: sx, svgY: sy, isCity: true });

    mapG
      .append("circle")
      .attr("class", "city-dot")
      .attr("data-key", k)
      .attr("cx", sx)
      .attr("cy", sy)
      .attr("r", 3.5)
      .on("mousemove", (e) => {
        if (isPlaceVisible(k)) quickTip(k, e);
      })
      .on("mouseleave", hideTip);
  });

  // 2. Place country polygon centroid pins for matched countries not already placed as city pins
  feats.forEach((f) => {
    if (!f.__key || placedKeys.has(f.__key) || !hasProgramKey(f.__key) || !program[f.__key]?.stories?.length) return;
    const [sx, sy] = Object.prototype.hasOwnProperty.call(OVERRIDES, f.__key)
      ? OVERRIDES[f.__key]
      : pathGen.centroid(f);
    if (Number.isNaN(sx) || Number.isNaN(sy)) return;
    placedKeys.add(f.__key);
    pinPoints.push({ key: f.__key, svgX: sx, svgY: sy, isCity: false });
  });

  rebuildVisiblePins();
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
      requestAnimationFrame(repositionStacks);
      if (isTouchDevice) requestAnimationFrame(repositionBalloons);
    });
  mapWrapSel.call(zoomBehavior);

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
  const logoLink = document.getElementById("mapLogoLink");
  const navHome = document.getElementById("navHome");
  const navBoard = document.getElementById("navBoard");
  const navAdmin = document.getElementById("navAdmin");
  const bannerNotice = document.getElementById("bannerNotice");

  if (logoLink) logoLink.href = "/";
  if (navHome) navHome.href = "/";

  if (mode === "live") {
    const encodedSlug = encodeURIComponent(board.slug || "");
    if (navBoard) navBoard.href = `/b/${encodedSlug}`;
    if (navAdmin) {
      navAdmin.href = `/b/${encodedSlug}/admin`;
      navAdmin.hidden = !accessToken;
    }
    const visText = board.visibility && board.visibility !== "public" ? ` · ${board.visibility}` : "";
    if (bannerNotice) {
      bannerNotice.innerHTML = `<strong>${esc(board.title || board.slug || "Corkfolk Map")}</strong>${esc(visText)}`;
    }
    document.getElementById("mapTitleText").textContent = (board.title || "Map") + " Map";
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
    if (navAdmin) navAdmin.hidden = true;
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

  try {
    const loaded = await loadBoardData({ accessToken });
    mode = loaded.mode;
    board = loaded.board || { roles: [] };
    program = loaded.program || {};
    helpers = loaded.helpers;

    updateLiveNavigationAndMeta();
    buildFilterChips();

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

initChrome({ mode: "auto", dark: true, currentPage: "map.html" });
init();
