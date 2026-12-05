(function () {
  "use strict";
  if (typeof window === "undefined" || window.location.protocol !== "file:") return;
  if (typeof PROGRAM === "undefined" || typeof BOARD === "undefined") return;

  var PIN_COLORS = [
    ["#ff8a8a", "#E2553F"],
    ["#7ec8e8", "#3498db"],
    ["#9be7b8", "#4E9F7E"],
    ["#ffd07a", "#f39c12"],
    ["#d7b0ff", "#9b59b6"],
    ["#ffb8b8", "#e67e80"],
  ];
  var STICKERS = ["★", "♥", "✿", "☀", "✦", "🌱"];
  var REGIONS = ["All", "Americas", "Africa", "Asia", "Europe", "Oceania"];
  var VIDEO_EVERY = 7;

  var stories = [];
  var filtered = [];
  var activeRegion = "All";
  var activeRole = "all";
  var activeSearch = "";
  var mobileQuery = window.matchMedia("(max-width: 820px)");
  var gridMode = mobileQuery.matches;
  var scale = 1;
  var panX = 0;
  var panY = 0;
  var dragging = false;
  var dragX = 0;
  var dragY = 0;

  var viewport = document.getElementById("viewport");
  var boardLayer = document.getElementById("boardLayer");
  var boardSurface = document.getElementById("boardSurface");
  var modal = document.getElementById("modal");
  var pinModal = document.getElementById("pinModal");

  function hash(n) {
    return ((n * 2654435761) >>> 0) % 1000;
  }
  function nameOf(k) {
    return (PROGRAM[k] && PROGRAM[k].label) || k;
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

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

  function safeShape(v) {
    return ALLOWED_SHAPES[v] ? v : "shape-notebook";
  }
  function safeTape(v) {
    return ALLOWED_TAPES[v] ? v : "t0";
  }
  function safeRole(v) {
    return safeRoleId(v);
  }
  function safeImgUrl(raw) {
    var s = String(raw || "").trim();
    if (!s) return "";
    if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(s)) return s;
    if (s.indexOf("data:image/svg+xml,") === 0) return s;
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
  function resolvePhotoUrl(raw) {
    var trimmed = (raw || "").trim();
    if (!trimmed) return null;
    if (/drive\.google\.com/.test(trimmed)) {
      var m = trimmed.match(/\/file\/d\/([\w-]+)/) || trimmed.match(/[?&]id=([\w-]+)/);
      return m ? "https://drive.google.com/thumbnail?id=" + m[1] + "&sz=w1000" : null;
    }
    return safeImgUrl(trimmed) || null;
  }
  function placeholderStoryImg(role) {
    var TONES = [
      ["0E7490", "0B4A5E"],
      ["4E9F7E", "2AA7B0"],
      ["D9902F", "A5772F"],
      ["B85C7F", "8A3F7D"],
    ];
    var rObj = roleOf(role);
    var colors = TONES[(Number(rObj.tone) || 0) % 4];
    var icon = rObj.icon || "📌";
    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#' + colors[0] + '"/><stop offset="1" stop-color="#' + colors[1] + '"/></linearGradient></defs>' +
      '<rect width="240" height="180" fill="url(#g)"/>' +
      '<text x="120" y="98" font-size="52" text-anchor="middle" dominant-baseline="middle">' + esc(icon) + "</text></svg>";
    return "data:image/svg+xml," + encodeURIComponent(svg);
  }
  function resolveCardImage(driveRaw, videoRaw, role) {
    var direct = resolvePhotoUrl(driveRaw);
    if (direct) return direct;
    var yt = youtubeId(videoRaw);
    if (yt) return "https://img.youtube.com/vi/" + yt + "/hqdefault.jpg";
    return placeholderStoryImg(safeRole(role));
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
  enableLightDismissFallback(modal);
  enableLightDismissFallback(pinModal);

  function buildStories() {
    var out = [];
    var n = 0;
    Object.keys(PROGRAM).forEach(function (k) {
      var place = nameOf(k);
      var region = PROGRAM[k].region;
      (PROGRAM[k].stories || []).forEach(function (s, si) {
        var meta = getStoryMeta(k, si);
        out.push({
          id: String(n),
          numSeed: n,
          place: place,
          region: region,
          role: safeRoleId(s.role),
          q: s.q,
          text: s.text,
          full: s.full,
          by: s.by,
          img: s.img,
          cap: s.cap,
          video: s.video || "",
          hasVideo: Boolean(s.video) || n % VIDEO_EVERY === 3,
          shape: meta.shape,
          tape: meta.tape,
          pin: PIN_COLORS[n % PIN_COLORS.length],
          sticker: n % 3 === 0 ? STICKERS[n % STICKERS.length] : null,
          rot: ((hash(n) % 7) - 3) + "deg",
          swing: ((hash(n * 3) % 25) / 10 + 1.2).toFixed(1) + "deg",
          swayDur: (3.8 + (hash(n * 5) % 35) / 10).toFixed(1) + "s",
          swayDelay: ((hash(n * 11) % 20) / 10) + "s",
          cardWidth: 240,
        });
        n++;
      });
    });
    return out;
  }

  function inFilter(s) {
    var q = activeSearch.trim().toLowerCase();
    var matchSearch =
      !q ||
      (s.q && s.q.toLowerCase().indexOf(q) !== -1) ||
      (s.by && s.by.toLowerCase().indexOf(q) !== -1) ||
      (s.place && s.place.toLowerCase().indexOf(q) !== -1);
    return (
      (activeRegion === "All" || s.region === activeRegion) &&
      (activeRole === "all" || s.role === activeRole) &&
      matchSearch
    );
  }

  function updateFilterDot() {
    document.getElementById("filterDot").hidden = !(activeRegion !== "All" || activeRole !== "all" || Boolean(activeSearch.trim()));
  }

  function layoutBoard() {
    var PAD = 40;
    var NAIL = 22;
    var CARD_W = 240;
    var CARD_H = 318;
    var cols = Math.ceil(Math.sqrt(filtered.length || 1));
    filtered.forEach(function (s, i) {
      var col = i % cols;
      var row = Math.floor(i / cols);
      var jx = (hash(s.numSeed * 17) % 100) - 50;
      var jy = (hash(s.numSeed * 23) % 80) - 40;
      s._x = col * 280 + jx;
      s._y = row * 340 + jy;
    });
    var minX = Math.min.apply(null, filtered.map(function (s) { return s._x; }));
    var minY = Math.min.apply(null, filtered.map(function (s) { return s._y; }));
    filtered.forEach(function (s) {
      s._x = s._x - minX + PAD;
      s._y = s._y - minY + PAD + NAIL;
    });
    var maxX = Math.max.apply(null, filtered.map(function (s) { return s._x; })) + CARD_W + PAD;
    var maxY = Math.max.apply(null, filtered.map(function (s) { return s._y; })) + CARD_H + PAD;
    boardSurface.style.width = maxX + "px";
    boardSurface.style.height = maxY + "px";
  }

  function applyTransform() {
    boardLayer.style.transform = "translate(" + panX + "px," + panY + "px) scale(" + scale + ")";
  }

  function fitBoard() {
    if (gridMode || !filtered.length) return;
    var vw = viewport.clientWidth;
    var vh = viewport.clientHeight;
    var bw = boardSurface.offsetWidth;
    var bh = boardSurface.offsetHeight;
    if (!vw || !vh || !bw || !bh) {
      requestAnimationFrame(fitBoard);
      return;
    }
    var fit = Math.min(vw / bw, vh / bh);
    scale = Math.max(0.35, Math.min(1.15, fit * 0.96));
    panX = (vw - bw * scale) / 2;
    panY = Math.max(12, (vh - bh * scale) / 2);
    applyTransform();
  }

  function renderCards() {
    filtered = stories.filter(inFilter);
    document.getElementById("countLabel").textContent = filtered.length + " " + (filtered.length === 1 ? "story" : "stories");
    document.getElementById("emptyState").classList.toggle("show", filtered.length === 0);
    updateFilterDot();
    if (!filtered.length) {
      boardSurface.innerHTML = "";
      return;
    }
    if (!gridMode) layoutBoard();
    var doodles = gridMode
      ? ""
      : '<div class="board-doodles" aria-hidden="true">' +
        '<span class="d1">our stories</span>' +
        '<span class="d2">you belong here</span>' +
        '<span class="d3">thank you!</span>' +
        '<span class="d4">✿</span>' +
        '<svg width="90" height="90" style="top:140px;left:40px" viewBox="0 0 90 90"><path d="M10,45 Q30,10 55,30 T80,50" fill="none" stroke="#0B4A5E" stroke-width="2.5" stroke-linecap="round"/></svg>' +
        '<svg width="70" height="70" style="bottom:60px;right:160px" viewBox="0 0 70 70"><path d="M8,35 Q25,8 45,28 T62,42" fill="none" stroke="#4E9F7E" stroke-width="2" stroke-linecap="round"/></svg>' +
        "</div>";

    boardSurface.innerHTML =
      doodles +
      filtered
        .map(function (s) {
          var shape = safeShape(s.shape);
          var tape = safeTape(s.tape);
          var role = safeRole(s.role);
          var img = safeImgUrl(s.img) || placeholderStoryImg(role);
          var sticker = s.sticker ? esc(s.sticker) : "";
          var seed = s.numSeed || 0;
          var posStyle = gridMode
            ? ""
            : "left:" + (Number(s._x) || 0) + "px;top:" + (Number(s._y) || 0) + "px;--rot:" + esc(s.rot) + ";--swing:" + esc(s.swing) + ";--sway-dur:" + esc(s.swayDur) + ";--sway-delay:" + esc(s.swayDelay) + ";--pin:" + esc(s.pin[1]) + ";--pin-hi:" + esc(s.pin[0]) + ";" + (s.cardWidth && s.cardWidth !== 240 ? "width:" + Number(s.cardWidth) + "px;" : "");
          return (
            '<div class="frame-wrap" data-id="' + esc(s.id) + '" style="' + posStyle + '">' +
            '<span class="washi ' + tape + '" aria-hidden="true"></span>' +
            (sticker ? '<span class="sticker" aria-hidden="true" style="top:' + (shape === "shape-sticky" ? "8" : "6") + "px;left:" + (8 + (hash(seed) % 30)) + "px;transform:rotate(" + ((hash(seed) % 20) - 10) + 'deg)">' + sticker + "</span>" : "") +
            '<article class="frame ' + shape + '">' +
            (shape === "shape-ticket" ? '<span class="ticket-stamp" aria-hidden="true">voice</span>' : "") +
            (shape === "shape-tag" ? '<span class="tag-hole" aria-hidden="true"></span>' : "") +
            '<div class="media"><img src="' + esc(img) + '" alt="' + esc(s.cap || "") + '" loading="lazy" />' +
            (s.hasVideo ? '<div class="play" aria-hidden="true">▶</div>' : "") +
            "</div>" +
            '<div class="body">' +
            '<span class="badge ' + roleTone(role) + '">' + esc(roleOf(role).label) + "</span>" +
            '<div class="place">' + esc(s.place) + " · " + esc(s.region) + "</div>" +
            '<p class="quote">“' + esc(s.q) + "”</p>" +
            '<div class="by">- ' + esc(s.by) + "</div>" +
            "</div></article></div>"
          );
        })
        .join("");

    boardSurface.querySelectorAll(".frame-wrap").forEach(function (wrap) {
      var id = wrap.dataset.id;
      var match = filtered.find(function (x) { return String(x.id) === String(id); });
      function open() {
        openModal(id);
      }
      wrap.addEventListener("click", open);
      wrap.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          e.preventDefault();
          open();
        } else if (e.key === " ") {
          e.preventDefault();
        }
      });
      wrap.addEventListener("keyup", function (e) {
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
    var btnBoard = document.getElementById("btnBoard");
    var btnGrid = document.getElementById("btnGrid");
    btnBoard.classList.toggle("active", !on);
    btnGrid.classList.toggle("active", on);
    btnBoard.setAttribute("aria-pressed", String(!on));
    btnGrid.setAttribute("aria-pressed", String(on));
    document.querySelectorAll(".view-extra").forEach(function (el) {
      el.style.display = on ? "none" : "";
    });
    if (on) {
      boardLayer.style.transform = "";
      boardSurface.style.width = "";
      boardSurface.style.height = "";
    }
    renderCards();
  }

  // Pan and zoom
  var activePointers = new Map();
  var pinchStartDist = null;
  var pinchStartScale = 1;
  viewport.addEventListener("pointerdown", function (e) {
    if (gridMode) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size === 2) {
      dragging = false;
      viewport.classList.remove("dragging");
      var pts = Array.from(activePointers.values());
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
  viewport.addEventListener("pointermove", function (e) {
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (activePointers.size === 2 && pinchStartDist) {
      var pts = Array.from(activePointers.values());
      var dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      var midX = (pts[0].x + pts[1].x) / 2;
      var midY = (pts[0].y + pts[1].y) / 2;
      var ns = Math.min(2.2, Math.max(0.35, pinchStartScale * (dist / pinchStartDist)));
      var rect = viewport.getBoundingClientRect();
      var mx = midX - rect.left;
      var my = midY - rect.top;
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
  viewport.addEventListener("wheel", function (e) {
    if (gridMode) return;
    e.preventDefault();
    var d = -e.deltaY * 0.0012;
    var ns = Math.min(2.2, Math.max(0.35, scale + d));
    var rect = viewport.getBoundingClientRect();
    var mx = e.clientX - rect.left;
    var my = e.clientY - rect.top;
    panX = mx - (mx - panX) * (ns / scale);
    panY = my - (my - panY) * (ns / scale);
    scale = ns;
    applyTransform();
  }, { passive: false });

  document.getElementById("btnBoard").addEventListener("click", function () { setGridMode(false); });
  document.getElementById("btnGrid").addEventListener("click", function () { setGridMode(true); });
  mobileQuery.addEventListener("change", function (e) { setGridMode(e.matches); });
  document.getElementById("btnFit").addEventListener("click", fitBoard);
  document.getElementById("btnReset").addEventListener("click", fitBoard);
  document.getElementById("btnZoomIn").addEventListener("click", function () {
    if (gridMode) return;
    scale = Math.min(2.2, scale + 0.15);
    applyTransform();
  });
  document.getElementById("btnZoomOut").addEventListener("click", function () {
    if (gridMode) return;
    scale = Math.max(0.35, scale - 0.15);
    applyTransform();
  });

  var btnPauseSway = document.getElementById("btnPauseSway");
  if (btnPauseSway) {
    btnPauseSway.addEventListener("click", function () {
      var paused = boardSurface.classList.toggle("sway-off");
      btnPauseSway.textContent = paused ? "Resume sway" : "Pause sway";
    });
  }

  var btnFilters = document.getElementById("btnFilters");
  var filterPanel = document.getElementById("filterPanel");
  function setFilterPanel(open) {
    filterPanel.classList.toggle("show", open);
    btnFilters.setAttribute("aria-expanded", open ? "true" : "false");
  }
  btnFilters.addEventListener("click", function (e) {
    e.stopPropagation();
    setFilterPanel(!filterPanel.classList.contains("show"));
  });
  document.addEventListener("click", function (e) {
    if (filterPanel.classList.contains("show") && !filterPanel.contains(e.target) && e.target !== btnFilters) {
      setFilterPanel(false);
    }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && filterPanel.classList.contains("show")) setFilterPanel(false);
  });

  var searchInput = document.getElementById("searchInput");
  var searchBox = document.getElementById("searchBox");
  searchInput.addEventListener("input", function () {
    activeSearch = searchInput.value;
    searchBox.classList.toggle("has-value", Boolean(activeSearch));
    renderCards();
  });
  document.getElementById("searchClear").addEventListener("click", function () {
    searchInput.value = "";
    activeSearch = "";
    searchBox.classList.remove("has-value");
    renderCards();
    searchInput.focus();
  });

  var rWrap = document.getElementById("regionFilters");
  REGIONS.forEach(function (r) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (r === "All" ? " active" : "");
    b.textContent = r;
    b.addEventListener("click", function () {
      activeRegion = r;
      rWrap.querySelectorAll(".chip").forEach(function (c) { c.classList.toggle("active", c === b); });
      renderCards();
    });
    rWrap.appendChild(b);
  });

  var roleWrap = document.getElementById("roleFilters");
  function addRoleFilterChip(r) {
    if (roleWrap.querySelector('[data-role="' + CSS.escape(r.id) + '"]')) return;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.dataset.role = r.id;
    b.setAttribute("aria-pressed", "false");
    b.textContent = r.plural || r.label;
    b.addEventListener("click", function () {
      activeRole = r.id;
      roleWrap.querySelectorAll("[data-role]").forEach(function (c) {
        c.classList.toggle("active", c === b);
        c.setAttribute("aria-pressed", String(c === b));
      });
      renderCards();
    });
    roleWrap.appendChild(b);
  }
  BOARD.roles.forEach(addRoleFilterChip);
  document.getElementById("boardTagline").textContent = BOARD.tagline || "stories pinned where they happened";

  var allRoleChip = roleWrap.querySelector('[data-role="all"]');
  allRoleChip.addEventListener("click", function () {
    activeRole = "all";
    roleWrap.querySelectorAll("[data-role]").forEach(function (c) {
      c.classList.toggle("active", c === allRoleChip);
      c.setAttribute("aria-pressed", String(c === allRoleChip));
    });
    renderCards();
  });

  function resetFilters() {
    activeRegion = "All";
    activeRole = "all";
    activeSearch = "";
    searchInput.value = "";
    searchBox.classList.remove("has-value");
    rWrap.querySelectorAll(".chip").forEach(function (c) { c.classList.toggle("active", c.textContent === "All"); });
    roleWrap.querySelectorAll("[data-role]").forEach(function (c) {
      c.classList.toggle("active", c.dataset.role === "all");
      c.setAttribute("aria-pressed", String(c.dataset.role === "all"));
    });
    renderCards();
  }
  document.getElementById("btnClearFilters").addEventListener("click", resetFilters);

  var synth = window.speechSynthesis;
  var mListen = document.getElementById("mListen");
  var mListenLabel = document.getElementById("mListenLabel");
  var mEdit = document.getElementById("mEdit");
  var mDelete = document.getElementById("mDelete");
  if (!synth) mListen.style.display = "none";

  function stopListening() {
    if (synth) synth.cancel();
    mListen.classList.remove("playing");
    mListen.setAttribute("aria-pressed", "false");
    document.getElementById("mListenIcon").textContent = "🔊";
    mListenLabel.textContent = "Listen to story";
  }

  var deleteArmed = false;
  var deleteTimer = null;
  function resetDeleteConfirm() {
    clearTimeout(deleteTimer);
    deleteArmed = false;
    mDelete.classList.remove("confirming");
    mDelete.textContent = "🗑 Delete";
  }

  function openModal(id) {
    var s = stories.find(function (x) { return String(x.id) === String(id); });
    if (!s) return;
    var wrap = document.getElementById("mMediaWrap");
    var vid = document.getElementById("mVideo");
    var yt = youtubeId(s.video);
    if (yt) {
      wrap.classList.add("has-video");
      vid.src = "https://www.youtube-nocookie.com/embed/" + yt + "?rel=0";
      document.getElementById("mImg").alt = "";
    } else {
      wrap.classList.remove("has-video");
      vid.removeAttribute("src");
      document.getElementById("mImg").src = safeImgUrl(s.img) || placeholderStoryImg(safeRole(s.role));
      document.getElementById("mImg").alt = s.cap || "";
    }
    document.getElementById("mRole").textContent = roleOf(s.role).label + " voice";
    document.getElementById("mPlace").textContent = s.place + " · " + s.region;
    document.getElementById("mQ").textContent = "“" + s.q + "”";
    document.getElementById("mText").textContent = s.full;
    document.getElementById("mBy").textContent = "- " + s.by;
    modal.dataset.storyId = s.id;
    resetDeleteConfirm();
    if (!modal.open) modal.showModal();
    requestAnimationFrame(function () { document.getElementById("mClose").focus(); });
  }
  function closeModal() {
    if (modal.open) modal.close();
  }
  modal.addEventListener("close", function () {
    document.getElementById("mVideo").removeAttribute("src");
    document.getElementById("mMediaWrap").classList.remove("has-video");
    stopListening();
    resetDeleteConfirm();
  });
  document.getElementById("mClose").addEventListener("click", closeModal);

  mListen.addEventListener("click", function () {
    if (!synth) return;
    if (mListen.classList.contains("playing")) {
      stopListening();
      return;
    }
    synth.cancel();
    var s = stories.find(function (x) { return String(x.id) === String(modal.dataset.storyId); });
    if (!s) return;
    var utter = new SpeechSynthesisUtterance((s.full || s.q) + ". By " + s.by + ", " + s.place + ".");
    utter.onend = stopListening;
    utter.onerror = stopListening;
    mListen.classList.add("playing");
    mListen.setAttribute("aria-pressed", "true");
    document.getElementById("mListenIcon").textContent = "⏸";
    mListenLabel.textContent = "Stop";
    synth.speak(utter);
  });

  // Pin modal
  var pmQuote = document.getElementById("pmQuote");
  var pmCount = document.getElementById("pmCount");
  var pmName = document.getElementById("pmName");
  var pmLocation = document.getElementById("pmLocation");
  var pmRegionSel = document.getElementById("pmRegion");
  var pmSizeSel = document.getElementById("pmSize");
  var pmDrive = document.getElementById("pmDrive");
  var pmVideo = document.getElementById("pmVideo");
  var pmUpload = document.getElementById("pmUpload");
  var pmUploadError = document.getElementById("pmUploadError");
  var MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
  var ALLOWED_UPLOAD_TYPES = { "image/jpeg": true, "image/png": true, "image/webp": true, "image/gif": true };
  var pmPreview = document.getElementById("pmPreview");
  var pmPreviewImg = document.getElementById("pmPreviewImg");
  var pmPreviewEmpty = document.getElementById("pmPreviewEmpty");
  var pmPreviewPlay = document.getElementById("pmPreviewPlay");
  var PM_EMPTY_TEXT = pmPreviewEmpty.textContent;
  var PM_SHAPES = ["shape-notebook", "shape-polaroid", "shape-torn", "shape-rounded", "shape-circle", "shape-sticky"];
  var pmRole = BOARD.roles[0].id;
  var pmShape = "shape-notebook";
  var editingId = null;
  var pmUploadedImg = null;

  function setUploadError(msg) {
    pmUploadError.textContent = msg || "";
    pmUploadError.classList.toggle("show", Boolean(msg));
    pmUpload.setAttribute("aria-invalid", msg ? "true" : "false");
  }

  REGIONS.filter(function (r) { return r !== "All"; }).forEach(function (r) {
    var o = document.createElement("option");
    o.value = r;
    o.textContent = r;
    pmRegionSel.appendChild(o);
  });

  var pmRoleGroup = document.getElementById("pmRoleGroup");
  var pmTemplateSel = document.getElementById("pmTemplate");
  var pmCustomRoleWrap = document.getElementById("pmCustomRoleWrap");
  var pmCustomRole = document.getElementById("pmCustomRole");
  var allTemplates = (typeof BOARD_TEMPLATES !== "undefined" && BOARD_TEMPLATES) || { [BOARD.template || "default"]: { label: "Default", roles: BOARD.roles } };
  Object.keys(allTemplates).forEach(function (k) {
    var o = document.createElement("option");
    o.value = k;
    o.textContent = "Group: " + (allTemplates[k].label || k);
    pmTemplateSel.appendChild(o);
  });
  pmTemplateSel.value = allTemplates[BOARD.template] ? BOARD.template : Object.keys(allTemplates)[0];

  var currentTemplateRoles = [];
  function setPmRole(role) {
    pmRole = role;
    var isCustom = role === "__custom__";
    pmCustomRoleWrap.hidden = !isCustom;
    if (!isCustom) pmCustomRole.style.borderColor = "";
    pmRoleGroup.querySelectorAll(".pm-role-btn").forEach(function (b) {
      b.classList.toggle("active", b.dataset.role === role);
    });
  }
  function renderPmRoles(templateKey, selectedRoleId) {
    var tpl = allTemplates[templateKey];
    currentTemplateRoles = tpl && tpl.roles ? tpl.roles.slice() : BOARD.roles.slice();
    pmRoleGroup.innerHTML = "";
    currentTemplateRoles.forEach(function (r) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "pm-role-btn";
      b.dataset.role = r.id;
      b.textContent = (r.icon ? r.icon + " " : "") + (r.formLabel || r.label);
      b.addEventListener("click", function () { setPmRole(r.id); });
      pmRoleGroup.appendChild(b);
    });
    var customBtn = document.createElement("button");
    customBtn.type = "button";
    customBtn.className = "pm-role-btn";
    customBtn.dataset.role = "__custom__";
    customBtn.textContent = "✦ Custom role";
    customBtn.addEventListener("click", function () {
      setPmRole("__custom__");
      requestAnimationFrame(function () { pmCustomRole.focus(); });
    });
    pmRoleGroup.appendChild(customBtn);
    var fallbackId = (currentTemplateRoles[0] && currentTemplateRoles[0].id) || BOARD.roles[0].id;
    setPmRole(selectedRoleId || fallbackId);
  }
  pmTemplateSel.addEventListener("change", function () { renderPmRoles(pmTemplateSel.value); });
  renderPmRoles(pmTemplateSel.value, BOARD.roles[0].id);

  function ensureBoardRole(roleObj) {
    if (!BOARD.roles.some(function (r) { return r.id === roleObj.id; })) {
      BOARD.roles.push(roleObj);
      addRoleFilterChip(roleObj);
    }
    return roleObj.id;
  }

  function updatePmPreview() {
    pmPreview.classList.toggle("circle-crop", pmShape === "shape-circle");
    if (pmShape === "shape-sticky") {
      pmPreviewImg.style.display = "none";
      pmPreviewImg.removeAttribute("src");
      pmPreviewPlay.style.display = "none";
      var hasLink = Boolean(pmUploadedImg || pmDrive.value.trim() || pmVideo.value.trim());
      pmPreviewEmpty.style.display = "block";
      pmPreviewEmpty.textContent = hasLink
        ? "Sticky Note cards show text only. The photo or link is kept as reference, not shown as a photo."
        : PM_EMPTY_TEXT;
      return;
    }
    var yt = youtubeId(pmVideo.value);
    if (pmUploadedImg) {
      pmPreviewImg.src = pmUploadedImg;
      pmPreviewImg.style.display = "block";
      pmPreviewEmpty.style.display = "none";
      pmPreviewPlay.style.display = yt ? "flex" : "none";
      return;
    }
    var direct = resolvePhotoUrl(pmDrive.value);
    pmPreviewEmpty.textContent = PM_EMPTY_TEXT;
    if (direct) {
      pmPreviewImg.src = direct;
      pmPreviewImg.style.display = "block";
      pmPreviewEmpty.style.display = "none";
      pmPreviewPlay.style.display = yt ? "flex" : "none";
    } else if (yt) {
      pmPreviewImg.src = "https://img.youtube.com/vi/" + yt + "/hqdefault.jpg";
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

  function setPmShape(shape) {
    pmShape = shape;
    document.querySelectorAll(".pm-swatch").forEach(function (b) {
      b.classList.toggle("active", b.dataset.shape === shape);
    });
    updatePmPreview();
  }
  document.querySelectorAll(".pm-swatch").forEach(function (b) {
    b.addEventListener("click", function () { setPmShape(b.dataset.shape); });
  });
  pmQuote.addEventListener("input", function () {
    pmCount.textContent = String(Math.max(0, 240 - pmQuote.value.length));
  });

  pmPreviewImg.addEventListener("error", function () {
    if (pmUploadedImg) return;
    pmPreviewImg.style.display = "none";
    pmPreviewEmpty.style.display = "block";
    pmPreviewPlay.style.display = "none";
    pmPreviewEmpty.textContent = "Could not load that preview. Try uploading a photo instead.";
  });

  pmUpload.addEventListener("change", function () {
    setUploadError("");
    var file = pmUpload.files && pmUpload.files[0];
    if (!file) {
      pmUploadedImg = null;
      updatePmPreview();
      return;
    }
    if (file.type && !ALLOWED_UPLOAD_TYPES[file.type]) {
      pmUpload.value = "";
      pmUploadedImg = null;
      setUploadError("Please choose a JPG, PNG, WebP, or GIF image.");
      updatePmPreview();
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      var sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      pmUpload.value = "";
      pmUploadedImg = null;
      setUploadError("That image is " + sizeMb + " MB. Please choose a photo under 5 MB.");
      updatePmPreview();
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var res = typeof reader.result === "string" ? reader.result : "";
      pmUploadedImg = /^data:image\/(jpeg|png|webp|gif);base64,/i.test(res) ? res : null;
      if (!pmUploadedImg) setUploadError("Could not read that image. Please try a JPG, PNG, WebP, or GIF file.");
      updatePmPreview();
    };
    reader.onerror = function () {
      pmUpload.value = "";
      pmUploadedImg = null;
      setUploadError("Could not read that file. Please try another photo.");
      updatePmPreview();
    };
    reader.readAsDataURL(file);
  });

  var pmPreviewDebounce = null;
  function schedulePmPreview() {
    clearTimeout(pmPreviewDebounce);
    pmPreviewDebounce = setTimeout(updatePmPreview, 450);
  }
  pmDrive.addEventListener("input", schedulePmPreview);
  pmVideo.addEventListener("input", schedulePmPreview);

  function fillPinForm(s) {
    var rid = safeRoleId(s.role);
    var matchingTpl = Object.keys(allTemplates).find(function (k) {
      return allTemplates[k].roles.some(function (r) { return r.id === rid; });
    });
    if (matchingTpl) {
      pmTemplateSel.value = matchingTpl;
      renderPmRoles(matchingTpl, rid);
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
    setPmShape(PM_SHAPES.indexOf(s.shape) !== -1 ? s.shape : "shape-notebook");
    pmDrive.value = s.driveUrl || "";
    pmVideo.value = s.video || "";
    pmUploadedImg = s.img && s.img.indexOf("data:") === 0 && s.img.indexOf("svg+xml") === -1 ? s.img : null;
    pmUpload.value = "";
    setUploadError("");
    updatePmPreview();
  }
  function resetPinForm() {
    pmTemplateSel.value = allTemplates[BOARD.template] ? BOARD.template : Object.keys(allTemplates)[0];
    pmCustomRole.value = "";
    pmCustomRole.style.borderColor = "";
    renderPmRoles(pmTemplateSel.value, BOARD.roles[0].id);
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
    pmUpload.value = "";
    setUploadError("");
    updatePmPreview();
  }
  function openPinModal(story) {
    editingId = story ? story.id : null;
    document.getElementById("pmTitle").textContent = story ? "Edit Story" : "Pin a Story";
    document.getElementById("pmSubmit").textContent = story ? "Save Changes" : "+ Pin Story Live";
    pmQuote.style.borderColor = "";
    if (story) fillPinForm(story);
    else resetPinForm();
    if (!pinModal.open) pinModal.showModal();
    requestAnimationFrame(function () { pmQuote.focus(); });
  }
  function closePinModal() {
    if (pinModal.open) pinModal.close();
  }
  document.getElementById("btnPin").addEventListener("click", function () { openPinModal(); });
  document.getElementById("pmClose").addEventListener("click", closePinModal);

  mEdit.addEventListener("click", function () {
    var s = stories.find(function (x) { return String(x.id) === String(modal.dataset.storyId); });
    if (!s) return;
    closeModal();
    openPinModal(s);
  });
  mDelete.addEventListener("click", function () {
    var id = modal.dataset.storyId;
    if (!deleteArmed) {
      deleteArmed = true;
      mDelete.classList.add("confirming");
      mDelete.textContent = "Click again to confirm";
      deleteTimer = setTimeout(resetDeleteConfirm, 3000);
      return;
    }
    resetDeleteConfirm();
    stories = stories.filter(function (x) { return String(x.id) !== String(id); });
    closeModal();
    renderCards();
  });

  function flashCard(id) {
    requestAnimationFrame(function () {
      var wrap = boardSurface.querySelector('.frame-wrap[data-id="' + CSS.escape(String(id)) + '"]');
      if (!wrap) return;
      wrap.classList.add("just-pinned");
      setTimeout(function () { wrap.classList.remove("just-pinned"); }, 2400);
      if (gridMode) {
        wrap.scrollIntoView({
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
          block: "center",
        });
      }
    });
  }

  document.getElementById("pmSubmit").addEventListener("click", function () {
    var chosenRoleId = pmRole;
    if (pmRole === "__custom__") {
      var customLabel = pmCustomRole.value.trim().slice(0, 32);
      if (!customLabel) {
        pmCustomRole.focus();
        pmCustomRole.style.borderColor = "#E2553F";
        return;
      }
      pmCustomRole.style.borderColor = "";
      var existing = BOARD.roles.find(function (r) { return r.label.toLowerCase() === customLabel.toLowerCase(); });
      if (existing) {
        chosenRoleId = existing.id;
      } else {
        var baseSlug = customLabel
          .toLowerCase()
          .normalize("NFKD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^\p{L}\p{N}]+/gu, "-")
          .replace(/^-|-$/g, "");
        var slug = baseSlug === "all" ? "all-role" : baseSlug || "role-" + (BOARD.roles.length + 1);
        if (BOARD.roles.some(function (r) { return r.id === slug; })) slug = slug + "-" + (BOARD.roles.length + 1);
        chosenRoleId = ensureBoardRole({ id: slug, label: customLabel, plural: customLabel, icon: "✦", tone: BOARD.roles.length % 4 });
      }
    } else {
      var tplRole = currentTemplateRoles.find(function (r) { return r.id === pmRole; });
      if (tplRole) chosenRoleId = ensureBoardRole(Object.assign({}, tplRole));
    }

    var q = pmQuote.value.trim().slice(0, 240);
    if (!q) {
      pmQuote.focus();
      pmQuote.style.borderColor = "#E2553F";
      return;
    }
    pmQuote.style.borderColor = "";
    var region = REGIONS.indexOf(pmRegionSel.value) !== -1 ? pmRegionSel.value : "Americas";
    var place = (pmLocation.value.trim() || "Somewhere out there").slice(0, 120);
    var by = (pmName.value.trim() || "Anonymous").slice(0, 120);
    var cardWidth = Number(pmSizeSel.value) || 240;
    var driveUrl = pmDrive.value.trim().slice(0, 500);
    var videoUrl = pmVideo.value.trim().slice(0, 500);
    var role = safeRole(chosenRoleId);
    var shape = safeShape(pmShape);
    var img = pmUploadedImg && String(pmUploadedImg).indexOf("data:image/") === 0 ? pmUploadedImg : resolveCardImage(driveUrl, videoUrl, role);
    var hasVideo = Boolean(youtubeId(videoUrl));

    if (editingId != null) {
      var idx = stories.findIndex(function (x) { return String(x.id) === String(editingId); });
      if (idx > -1) {
        stories[idx] = Object.assign({}, stories[idx], {
          place: place,
          region: region,
          role: role,
          q: q,
          text: q,
          full: q,
          by: by,
          img: img,
          driveUrl: driveUrl,
          video: videoUrl || "",
          hasVideo: hasVideo,
          shape: shape,
          cardWidth: cardWidth,
        });
      }
      var editedId = editingId;
      closePinModal();
      renderCards();
      flashCard(editedId);
      return;
    }

    var n = stories.length;
    var newId = String(n);
    stories.push({
      id: newId,
      numSeed: n,
      place: place,
      region: region,
      role: role,
      q: q,
      text: q,
      full: q,
      by: by,
      img: img,
      driveUrl: driveUrl,
      cap: "",
      video: videoUrl || "",
      hasVideo: hasVideo,
      shape: shape,
      tape: safeTape("t" + (n % 4)),
      pin: PIN_COLORS[n % PIN_COLORS.length],
      sticker: STICKERS[n % STICKERS.length],
      rot: ((hash(n) % 7) - 3) + "deg",
      swing: ((hash(n * 3) % 25) / 10 + 1.2).toFixed(1) + "deg",
      swayDur: (3.8 + (hash(n * 5) % 35) / 10).toFixed(1) + "s",
      swayDelay: ((hash(n * 11) % 20) / 10) + "s",
      cardWidth: cardWidth,
    });
    resetFilters();
    closePinModal();
    flashCard(newId);
  });

  if (typeof d3 !== "undefined" && typeof topojson !== "undefined" && typeof WORLD_ATLAS !== "undefined") {
    var feats = topojson.feature(WORLD_ATLAS, WORLD_ATLAS.objects.countries).features;
    d3.select("#mapBg")
      .append("g")
      .selectAll("path")
      .data(feats)
      .join("path")
      .attr("d", d3.geoPath(d3.geoNaturalEarth1().scale(178).translate([480, 250])));
  }

  stories = buildStories();
  setGridMode(gridMode);
})();
