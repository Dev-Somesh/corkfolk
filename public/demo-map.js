(function () {
  "use strict";
  if (typeof window === "undefined" || window.location.protocol !== "file:") return;

  var REGIONS = ["All", "Americas", "Africa", "Asia", "Europe", "Oceania"];
  var CARD_W = 72;
  var PIN_COLORS = [
    ["#ff8a8a", "#E2553F"],
    ["#7ec8e8", "#3498db"],
    ["#9be7b8", "#4E9F7E"],
    ["#ffd07a", "#f39c12"],
    ["#d7b0ff", "#9b59b6"],
    ["#ffb8a0", "#d06040"],
    ["#a8e6cf", "#2e8b57"],
    ["#ffd1dc", "#c0607a"],
  ];
  var SWAYS = [
    { rot: -2.4, swing: 4.0, dur: 2.2, delay: 0 },
    { rot: 1.8, swing: 3.5, dur: 2.6, delay: 0.3 },
    { rot: -1.3, swing: 4.5, dur: 2.0, delay: 0.6 },
    { rot: 2.2, swing: 3.8, dur: 2.4, delay: 0.9 },
    { rot: -1.9, swing: 4.2, dur: 2.1, delay: 0.45 },
    { rot: 1.4, swing: 3.6, dur: 2.7, delay: 0.75 },
    { rot: -2.1, swing: 4.0, dur: 2.3, delay: 1.0 },
    { rot: 1.7, swing: 3.9, dur: 2.5, delay: 0.2 },
  ];
  var SHAPE_STACK_PRIORITY = {
    "shape-torn": 5,
    "shape-ticket": 4,
    "shape-sticky": 3,
    "shape-tag": 2,
    "shape-arch": 1,
  };
  var ALLOWED_SHAPES = {
    "shape-sticky": true,
    "shape-polaroid": true,
    "shape-torn": true,
    "shape-ticket": true,
    "shape-postcard": true,
    "shape-tag": true,
    "shape-rounded": true,
    "shape-notebook": true,
    "shape-circle": true,
    "shape-arch": true,
  };
  var ALLOWED_TAPES = { t0: true, t1: true, t2: true, t3: true };
  var ZOOM_SHOW_AT = 1;
  var W = 960;
  var H = 500;
  var OVERLAP_PX = 44;

  var activeRegion = "All";
  var activeRole = "all";
  var currentZoom = 1;
  var stackData = [];
  var balloonData = [];
  var pinPoints = [];
  var stackSeq = 0;
  var isTouchDevice = window.matchMedia("(pointer: coarse)").matches;

  var tip = document.getElementById("tip");
  var mapWrap = document.getElementById("mapWrap");
  var popup = document.getElementById("popup");
  var helpPanel = document.getElementById("helpPanel");
  var pinPicker = document.getElementById("pinPicker");
  var btnHowTo = document.getElementById("btnHowTo");
  var mapG = null;

  function showBanner(msg) {
    var b = document.getElementById("banner");
    b.textContent = msg;
    b.style.display = "block";
  }

  if (typeof d3 === "undefined" || typeof topojson === "undefined") {
    showBanner("Map code did not load. Check public/vendor/d3.min.js.");
    return;
  }
  if (typeof PROGRAM === "undefined" || typeof BOARD === "undefined") {
    showBanner("public/stories.js not found.");
    return;
  }
  if (typeof WORLD_ATLAS === "undefined") {
    showBanner("public/assets/countries-110m.js not found.");
    return;
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function safeShape(v) {
    return ALLOWED_SHAPES[v] ? v : "shape-notebook";
  }
  function safeTape(v) {
    return ALLOWED_TAPES[v] ? v : "t0";
  }
  function safeImgUrl(raw) {
    var s = String(raw || "").trim();
    if (!s) return "";
    if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(s)) return s;
    if (s.indexOf("data:image/svg+xml") === 0) return s;
    try {
      var u = new URL(s);
      if (u.protocol === "https:") return u.href;
    } catch (_err) {
      /* ignore invalid URL */
    }
    return "";
  }
  function youtubeId(url) {
    if (!url) return null;
    var m = String(url).match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/);
    return m ? m[1] : null;
  }

  function enableLightDismissFallback(dialogEl) {
    if (!dialogEl || "closedBy" in HTMLDialogElement.prototype) return;
    function isOutside(e) {
      var r = dialogEl.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    }
    var pressedOutside = false;
    dialogEl.addEventListener("pointerdown", function (e) {
      pressedOutside = isOutside(e);
    });
    dialogEl.addEventListener("pointerup", function (e) {
      if (pressedOutside && isOutside(e)) dialogEl.close();
      pressedOutside = false;
    });
  }
  enableLightDismissFallback(popup);
  enableLightDismissFallback(helpPanel);
  enableLightDismissFallback(pinPicker);

  function nameOf(k) {
    return (PROGRAM[k] && PROGRAM[k].label) || k;
  }
  function getFilteredStories(k) {
    var all = (PROGRAM[k] && PROGRAM[k].stories) || [];
    if (activeRole === "all") {
      return all.map(function (s, idx) { return { s: s, idx: idx }; });
    }
    return all
      .map(function (s, idx) { return { s: s, idx: idx }; })
      .filter(function (entry) { return safeRoleId(entry.s.role) === activeRole; });
  }
  function isPlaceVisible(k) {
    var entry = PROGRAM[k];
    if (!entry) return false;
    if (activeRegion !== "All" && entry.region !== activeRegion) return false;
    return getFilteredStories(k).length > 0;
  }

  document.getElementById("legendActive").textContent = BOARD.mapActiveLabel || "Has stories";
  document.getElementById("legendInactive").textContent = BOARD.mapInactiveLabel || "No stories yet";

  var proj = d3.geoNaturalEarth1().scale(178).translate([W / 2, H / 2 + 8]);
  var pathGen = d3.geoPath(proj);
  var mapSvg = d3.select("#map");
  var mapWrapSel = d3.select("#mapWrap");

  var zoom = d3
    .zoom()
    .scaleExtent([1, 10])
    .translateExtent([
      [-W * 0.6, -H * 0.6],
      [W * 1.6, H * 1.6],
    ])
    .on("zoom", function (event) {
      if (mapG) mapG.attr("transform", event.transform);
      currentZoom = event.transform.k;
      requestAnimationFrame(repositionStacks);
      if (isTouchDevice) requestAnimationFrame(repositionBalloons);
    });
  mapWrapSel.call(zoom);

  function zoomMs(ms) {
    return matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
  }
  document.getElementById("btnZoomIn").addEventListener("click", function () {
    mapWrapSel.transition().duration(zoomMs(300)).call(zoom.scaleBy, 1.9);
  });
  document.getElementById("btnZoomOut").addEventListener("click", function () {
    mapWrapSel.transition().duration(zoomMs(300)).call(zoom.scaleBy, 1 / 1.9);
  });
  document.getElementById("btnZoomReset").addEventListener("click", function () {
    mapWrapSel.transition().duration(zoomMs(400)).call(zoom.transform, d3.zoomIdentity);
  });

  btnHowTo.addEventListener("click", function () {
    btnHowTo.setAttribute("aria-expanded", "true");
    if (!helpPanel.open) helpPanel.showModal();
  });
  document.getElementById("dismissHelp").addEventListener("click", function () {
    if (helpPanel.open) helpPanel.close();
  });
  helpPanel.addEventListener("close", function () {
    btnHowTo.setAttribute("aria-expanded", "false");
  });

  if (isTouchDevice) {
    var hdrP = document.getElementById("mapTagline");
    if (hdrP) hdrP.textContent = "Tap a pin to read a story · filter by region or voice · pinch to zoom";
    var ol = helpPanel.querySelector("ol");
    if (ol) {
      ol.innerHTML =
        "<li><b>Tap:</b> tap a balloon pin to open that place's story</li>" +
        "<li><b>Pinch:</b> pinch to zoom in on a region; spread to zoom out</li>" +
        "<li><b>Drag:</b> drag to pan around the map</li>" +
        "<li><b>Filter:</b> pick a region or voice with the chips above</li>" +
        "<li><b>Badge:</b> a 2 badge means two stories are available</li>";
    }
  }

  function svgToViewport(sx, sy) {
    var mr = mapWrap.getBoundingClientRect();
    var base = Math.min(mr.width / W, mr.height / H);
    var t = d3.zoomTransform(mapWrap);
    var vx = sx * t.k + t.x;
    var vy = sy * t.k + t.y;
    return [
      mr.left + (mr.width - W * base) / 2 + vx * base,
      mr.top + (mr.height - H * base) / 2 + vy * base,
    ];
  }

  function repositionStacks() {
    var show = currentZoom >= ZOOM_SHOW_AT;
    stackData.forEach(function (item) {
      var pt = svgToViewport(item.svgX, item.svgY);
      item.el.style.left = pt[0] - CARD_W / 2 + "px";
      item.el.style.top = pt[1] + 22 + "px";
      item.el.classList.toggle("visible", show && isPlaceVisible(item.key));
    });
  }

  function repositionBalloons() {
    var scale = Math.pow(currentZoom, 0.5).toFixed(3);
    balloonData.forEach(function (item) {
      var pt = svgToViewport(item.svgX, item.svgY);
      item.el.style.left = pt[0] - 9 + "px";
      item.el.style.top = pt[1] - 23 + "px";
      item.el.style.setProperty("--zoom-scale", scale);
      item.el.style.visibility = isPlaceVisible(item.k) ? "visible" : "hidden";
    });
  }

  window.addEventListener("resize", function () {
    requestAnimationFrame(repositionStacks);
    requestAnimationFrame(repositionBalloons);
  });

  function cardExtras(shape) {
    if (shape === "shape-ticket") return '<span class="ticket-stamp" aria-hidden="true">voice</span>';
    if (shape === "shape-tag") return '<span class="tag-hole" aria-hidden="true"></span>';
    return "";
  }

  function pickStoryEntries(k) {
    var all = getFilteredStories(k);
    if (!all.length) return [];
    var firstRoleId = BOARD.roles[0].id || BOARD.roles[0].slug;
    var firstIdx = all.findIndex(function (e) { return safeRoleId(e.s.role) === firstRoleId; });
    var a = firstIdx >= 0 ? firstIdx : 0;
    var b = all.findIndex(function (e, i) { return i !== a && safeRoleId(e.s.role) !== safeRoleId(all[a].s.role); });
    if (b >= 0) return [all[a], all[b]];
    return all.slice(0, 2);
  }

  function orderStackEntries(k, entries) {
    if (entries.length < 2) return entries;
    return entries.slice().sort(function (a, b) {
      var pa = SHAPE_STACK_PRIORITY[getStoryMeta(k, a.idx).shape] || 0;
      var pb = SHAPE_STACK_PRIORITY[getStoryMeta(k, b.idx).shape] || 0;
      return pb - pa;
    });
  }

  function smallCardHtml(s, meta) {
    var shape = safeShape(meta.shape);
    var tape = safeTape(meta.tape);
    var img = safeImgUrl(s.img);
    var byFirst = (s.by || "Anonymous").split(",")[0];
    var mediaHtml =
      shape === "shape-sticky" || !img
        ? ""
        : '<div class="media"><img src="' + esc(img) + '" alt="' + esc(s.cap || byFirst) + '" loading="lazy" /></div>';
    return (
      '<div class="map-card">' +
      '<span class="washi ' + tape + '" aria-hidden="true"></span>' +
      '<article class="frame ' + shape + '">' +
      cardExtras(shape) +
      mediaHtml +
      '<div class="body">' +
      '<p class="quote">"' + esc(s.q) + '"</p>' +
      '<div class="byline">' + esc(byFirst) + "</div>" +
      "</div></article></div>"
    );
  }

  function clearPlacedPins() {
    stackData.forEach(function (item) { item.el.remove(); });
    stackData.length = 0;
    balloonData.forEach(function (item) { item.el.remove(); });
    balloonData.length = 0;
    stackSeq = 0;
  }

  function createBalloon(k, svgX, svgY, picks, pin) {
    var s = picks[0].s;
    var isDouble = picks.length === 2;
    var pt = svgToViewport(svgX, svgY);
    var img = safeImgUrl(s.img);

    var el = document.createElement("div");
    el.className = "map-balloon";
    el.dataset.key = k;
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.setAttribute("aria-label", "Stories from " + nameOf(k) + (isDouble ? " (2 stories)" : ""));
    el.style.cssText = "--pin:" + pin[1] + ";left:" + (pt[0] - 9) + "px;top:" + (pt[1] - 23) + "px;position:fixed;";
    el.innerHTML =
      '<div class="balloon-circle">' +
      (img ? '<img src="' + esc(img) + '" alt="' + esc(nameOf(k)) + '" loading="lazy" />' : "") +
      "</div>" +
      '<div class="balloon-tail"></div>' +
      (isDouble ? '<div class="balloon-count" aria-hidden="true">2</div>' : "");

    el.addEventListener("click", function () { showPickerOrOpen({ k: k, svgX: svgX, svgY: svgY, picks: picks, pin: pin }); });
    el.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        showPickerOrOpen({ k: k, svgX: svgX, svgY: svgY, picks: picks, pin: pin });
      }
    });
    document.body.appendChild(el);
    balloonData.push({ el: el, svgX: svgX, svgY: svgY, k: k, picks: picks, pin: pin });
  }

  function createStack(k, svgX, svgY) {
    var picks = orderStackEntries(k, pickStoryEntries(k));
    if (!picks.length) return;
    var i = stackSeq++;
    var sw = SWAYS[i % SWAYS.length];
    var firstMeta = getStoryMeta(k, picks[0].idx);
    var pin = PIN_COLORS[firstMeta.globalIdx % PIN_COLORS.length];

    if (isTouchDevice) {
      createBalloon(k, svgX, svgY, picks, pin);
      return;
    }

    var pt = svgToViewport(svgX, svgY);
    var isDouble = picks.length === 2;

    var el = document.createElement("div");
    el.className = "card-stack " + (isDouble ? "double" : "single");
    el.dataset.key = k;
    el.dataset.stackIdx = String(i);
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", "Stories from " + nameOf(k));
    el.style.cssText =
      "left:" + (pt[0] - CARD_W / 2) + "px;top:" + (pt[1] + 22) + "px;" +
      "--rot:" + sw.rot + "deg;--swing:" + sw.swing + "deg;" +
      "--sway-dur:" + sw.dur + "s;--sway-delay:" + sw.delay + "s;" +
      "--pin:" + pin[1] + ";--pin-hi:" + pin[0];

    picks.forEach(function (entry) {
      var meta = getStoryMeta(k, entry.idx);
      var tmp = document.createElement("div");
      tmp.innerHTML = smallCardHtml(entry.s, meta);
      var mc = tmp.firstChild;
      mc.setAttribute("tabindex", "0");
      mc.setAttribute("role", "button");
      mc.setAttribute("aria-label", "Story by " + (entry.s.by || "Anonymous").split(",")[0] + " from " + nameOf(k));
      mc.addEventListener("click", function (e) {
        e.stopPropagation();
        openModal(k, entry.idx, pin);
      });
      mc.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openModal(k, entry.idx, pin);
        }
      });
      el.appendChild(mc);
    });

    document.body.appendChild(el);
    stackData.push({ el: el, svgX: svgX, svgY: svgY, key: k });
  }

  function rebuildVisiblePins() {
    clearPlacedPins();
    pinPoints.forEach(function (pt) {
      if (getFilteredStories(pt.key).length > 0) {
        createStack(pt.key, pt.svgX, pt.svgY);
      }
    });
    if (mapG) {
      mapG.selectAll("path.country").classed("dim", function (f) {
        return Boolean(f.__key) && !isPlaceVisible(f.__key);
      });
      mapG.selectAll("circle.city-dot").classed("dim", function () {
        return !isPlaceVisible(this.dataset.key);
      });
    }
    repositionStacks();
    repositionBalloons();
  }

  function quickTip(k, e) {
    tip.innerHTML = "<b>" + esc(nameOf(k)) + "</b>";
    tip.classList.add("show");
    var r = mapWrap.getBoundingClientRect();
    var x = e.clientX - r.left + 14;
    var y = e.clientY - r.top + 14;
    if (x + tip.offsetWidth > r.width) x = e.clientX - r.left - tip.offsetWidth - 14;
    if (y + tip.offsetHeight > r.height) y = e.clientY - r.top - tip.offsetHeight - 14;
    tip.style.left = x + "px";
    tip.style.top = y + "px";
  }
  function hideTip() {
    tip.classList.remove("show");
  }

  function openModal(k, storyIdx, pinColors) {
    var allStories = (PROGRAM[k] && PROGRAM[k].stories) || [];
    var filteredEntries = getFilteredStories(k);
    var pool = filteredEntries.length ? filteredEntries : allStories.map(function (s, idx) { return { s: s, idx: idx }; });
    var currentPos = pool.findIndex(function (e) { return e.idx === storyIdx; });
    if (currentPos < 0) currentPos = 0;
    var entry = pool[currentPos];
    if (!entry) return;

    var s = entry.s;
    var meta = getStoryMeta(k, entry.idx);
    var pin = pinColors || PIN_COLORS[meta.globalIdx % PIN_COLORS.length];
    var shape = safeShape(meta.shape);
    var tape = safeTape(meta.tape);
    var parts = (s.by || "Anonymous").split(",").map(function (p) { return p.trim(); });
    var name = parts[0] || "Anonymous";
    var detail = parts.slice(1).join(", ");
    var yt = youtubeId(s.video);
    var img = safeImgUrl(s.img);

    var mediaHtml = "";
    if (yt) {
      mediaHtml = '<div class="media"><iframe class="mvideo" src="https://www.youtube-nocookie.com/embed/' + esc(yt) + '?rel=0" title="Story video" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>';
    } else if (shape !== "shape-sticky" && img) {
      mediaHtml = '<div class="media"><img src="' + esc(img) + '" alt="' + esc(s.cap || name) + '" /></div>';
    }

    var pagerHtml =
      pool.length > 1
        ? '<div class="pop-pager">' +
          '<button type="button" id="popPrev" aria-label="Previous story">← Prev</button>' +
          "<span>" + (currentPos + 1) + " / " + pool.length + "</span>" +
          '<button type="button" id="popNext" aria-label="Next story">Next →</button>' +
          "</div>"
        : "";

    popup.dataset.key = k;
    popup.style.setProperty("--pin", pin[1]);
    popup.style.setProperty("--pin-hi", pin[0]);
    popup.innerHTML =
      '<div class="modal-pin">' +
      '<span class="washi ' + tape + '" aria-hidden="true"></span>' +
      '<article class="frame ' + shape + '">' +
      cardExtras(shape) +
      '<button type="button" class="pop-close" id="popClose" aria-label="Close">×</button>' +
      mediaHtml +
      '<div class="mbody">' +
      '<div class="loc">' + esc(nameOf(k)) + "</div>" +
      '<span class="badge ' + roleTone(s.role) + '">' + esc(roleOf(s.role).label) + "</span>" +
      '<p class="quote">"' + esc(s.q) + '"</p>' +
      (s.full && s.full !== s.q ? '<p class="full-copy">' + esc(s.full) + "</p>" : "") +
      '<div class="divider"></div>' +
      '<div class="byname">' + esc(name) + "</div>" +
      (detail ? '<p class="bydetail">' + esc(detail) + "</p>" : "") +
      pagerHtml +
      "</div></article></div>";

    document.getElementById("popClose").addEventListener("click", closeModal);
    var popPrev = document.getElementById("popPrev");
    var popNext = document.getElementById("popNext");
    if (popPrev) {
      popPrev.addEventListener("click", function () {
        var nextPos = (currentPos - 1 + pool.length) % pool.length;
        openModal(k, pool[nextPos].idx, pin);
      });
    }
    if (popNext) {
      popNext.addEventListener("click", function () {
        var nextPos = (currentPos + 1) % pool.length;
        openModal(k, pool[nextPos].idx, pin);
      });
    }
    if (!popup.open) popup.showModal();
    requestAnimationFrame(function () {
      var btn = document.getElementById("popClose");
      if (btn) btn.focus();
    });
  }

  function closeModal() {
    if (popup.open) popup.close();
  }

  popup.addEventListener("close", function () {
    var iframe = popup.querySelector("iframe");
    if (iframe) iframe.removeAttribute("src");
  });

  function showPickerOrOpen(entry) {
    var pt = svgToViewport(entry.svgX, entry.svgY);
    var nearby = balloonData.filter(function (b) {
      if (b.k === entry.k || b.el.style.visibility === "hidden") return false;
      var bp = svgToViewport(b.svgX, b.svgY);
      return Math.hypot(bp[0] - pt[0], bp[1] - pt[1]) <= OVERLAP_PX;
    });
    if (nearby.length === 0) {
      openModal(entry.k, entry.picks[0].idx, entry.pin);
    } else {
      showPicker([entry].concat(nearby));
    }
  }

  function showPicker(entries) {
    var list = document.getElementById("pickerList");
    list.innerHTML = "";
    entries.forEach(function (e) {
      var s = e.picks[0].s;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "picker-item";
      btn.innerHTML =
        '<div class="picker-dot" style="background:' + esc(e.pin[1]) + '"></div>' +
        '<div><p class="picker-name">' + esc(nameOf(e.k)) + "</p>" +
        '<p class="picker-by">' + esc((s.by || "Anonymous").split(",")[0]) + "</p></div>";
      btn.addEventListener("click", function () {
        if (pinPicker.open) pinPicker.close();
        openModal(e.k, e.picks[0].idx, e.pin);
      });
      list.appendChild(btn);
    });
    if (!pinPicker.open) pinPicker.showModal();
  }

  // Filters
  var fWrap = document.getElementById("filters");
  REGIONS.forEach(function (r) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (r === "All" ? " active" : "");
    b.textContent = r;
    b.addEventListener("click", function () {
      activeRegion = r;
      Array.from(fWrap.children).forEach(function (c) { c.classList.toggle("active", c === b); });
      rebuildVisiblePins();
      if (popup.open && !isPlaceVisible(popup.dataset.key)) closeModal();
    });
    fWrap.appendChild(b);
  });

  var roleWrap = document.getElementById("roleFilters");
  var allRoleBtn = roleWrap.querySelector('[data-role="all"]');
  allRoleBtn.addEventListener("click", function () {
    activeRole = "all";
    roleWrap.querySelectorAll("[data-role]").forEach(function (c) {
      c.classList.toggle("active", c === allRoleBtn);
      c.setAttribute("aria-pressed", String(c === allRoleBtn));
    });
    rebuildVisiblePins();
    if (popup.open && !isPlaceVisible(popup.dataset.key)) closeModal();
  });
  BOARD.roles.forEach(function (r) {
    var id = r.id || r.slug;
    if (roleWrap.querySelector('[data-role="' + CSS.escape(id) + '"]')) return;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.dataset.role = id;
    b.setAttribute("aria-pressed", "false");
    b.textContent = r.plural || r.label || id;
    b.addEventListener("click", function () {
      activeRole = id;
      roleWrap.querySelectorAll("[data-role]").forEach(function (c) {
        c.classList.toggle("active", c === b);
        c.setAttribute("aria-pressed", String(c === b));
      });
      rebuildVisiblePins();
      if (popup.open && !isPlaceVisible(popup.dataset.key)) closeModal();
    });
    roleWrap.appendChild(b);
  });

  // Build ISO lookup and draw map + city pins
  var isoLookup = {};
  Object.keys(PROGRAM).forEach(function (k) {
    var iso = PROGRAM[k] && PROGRAM[k].iso;
    if (!iso) return;
    isoLookup[iso] = k;
    isoLookup[String(parseInt(iso, 10))] = k;
  });

  function drawMap(world) {
    var feats = topojson.feature(world, world.objects.countries).features;
    feats.forEach(function (f) {
      f.__key = isoLookup[String(f.id)] || (PROGRAM[f.properties && f.properties.name] ? f.properties.name : null);
    });

    mapG = mapSvg.append("g");
    mapG
      .selectAll("path")
      .data(feats)
      .join("path")
      .attr("d", pathGen)
      .attr("class", function (f) { return "country" + (f.__key ? " served" : ""); })
      .attr("data-key", function (f) { return f.__key || ""; })
      .on("mousemove", function (e, f) {
        if (f.__key && isPlaceVisible(f.__key)) quickTip(f.__key, e);
      })
      .on("mouseleave", hideTip);

    var OVERRIDES = {
      India: [612, 210],
      Russia: [760, 118],
    };

    var placedKeys = new Set();

    if (typeof CITIES !== "undefined" && Array.isArray(CITIES)) {
      CITIES.forEach(function (c) {
        if (!c || !c.key || !Array.isArray(c.coords) || !PROGRAM[c.key] || !PROGRAM[c.key].stories || !PROGRAM[c.key].stories.length) {
          return;
        }
        var pt = proj(c.coords);
        if (!pt || isNaN(pt[0]) || isNaN(pt[1])) return;
        placedKeys.add(c.key);
        pinPoints.push({ key: c.key, svgX: pt[0], svgY: pt[1], isCity: true });
        mapG
          .append("circle")
          .attr("class", "city-dot")
          .attr("data-key", c.key)
          .attr("cx", pt[0])
          .attr("cy", pt[1])
          .attr("r", 3.5)
          .on("mousemove", function (e) {
            if (isPlaceVisible(c.key)) quickTip(c.key, e);
          })
          .on("mouseleave", hideTip);
      });
    }

    feats.forEach(function (f) {
      if (!f.__key || placedKeys.has(f.__key) || !PROGRAM[f.__key] || !PROGRAM[f.__key].stories || !PROGRAM[f.__key].stories.length) {
        return;
      }
      var pt = OVERRIDES[f.__key] || pathGen.centroid(f);
      if (isNaN(pt[0]) || isNaN(pt[1])) return;
      placedKeys.add(f.__key);
      pinPoints.push({ key: f.__key, svgX: pt[0], svgY: pt[1], isCity: false });
    });

    rebuildVisiblePins();
  }

  try {
    drawMap(WORLD_ATLAS);
  } catch (err) {
    showBanner("Map failed to render: " + err);
  }
})();
