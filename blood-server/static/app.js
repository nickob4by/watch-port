(() => {
  const dataEl = document.getElementById("watch-data");
  if (!dataEl) return;
  const pieces = JSON.parse(dataEl.textContent || "[]");
  const count = pieces.length;
  if (!count) return;

  const frame = 1 / 24;
  const halfFrame = frame / 2;
  const pad2 = (n) => (n < 10 ? "0" + n : "" + n);
  const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);

  // Precompute static strings once so hot scroll/switch paths do zero joining or allocation.
  const files = pieces.map((w) => w.file);
  const posterPaths = files.map((f) => "/" + f + "-hd.jpg");
  const titleAria = pieces.map((w) => w.label + " " + w.title_first + " " + w.title_second);
  const titleLeadText = pieces.map((w) => w.title_first + " ");
  const metaRefText = pieces.map((w) => w.reference + " ");
  const metaDetailsText = pieces.map((w) => " " + w.details.join(" · "));
  const counterText = pieces.map((_, i) => " " + pad2(i + 1) + "\u3000/\u3000" + pad2(count) + " ");
  const indexText = pieces.map((_, i) => "№ " + pad2(i + 1) + " ");

  const videos = Array.from(document.querySelectorAll(".stage video"));
  const article = document.getElementById("watch-card");
  const indexEl = document.getElementById("watch-index");
  const labelEl = document.getElementById("watch-label");
  const titleEl = document.getElementById("watch-title");
  const metaEl = document.getElementById("watch-meta");
  const counterEl = document.getElementById("watch-counter");
  const prevBtn = document.getElementById("watch-prev");
  const nextBtn = document.getElementById("watch-next");

  // Reuse existing SSR nodes inside #watch-card to avoid createElement/appendChild churn.
  const titleLeadNode = titleEl?.firstChild;
  const titleEmNode = titleEl?.querySelector("em");
  const metaRefNode = metaEl?.firstChild;
  const metaDetailsNode = metaEl?.lastChild;
  const canPatchCard =
    titleLeadNode && titleLeadNode.nodeType === 3 &&
    titleEmNode &&
    metaRefNode && metaRefNode.nodeType === 3 &&
    metaDetailsNode && metaDetailsNode.nodeType === 3;

  // Flat typed state + JS mirror arrays eliminate DOM attribute/style reads in hot frames.
  const targets = new Float64Array(count);
  const maxTimes = new Float64Array(count);
  const curOpacity = new Float64Array(count);
  const failed = new Uint8Array(count);
  const unlocked = new Uint8Array(count);
  const curHidden = new Uint8Array(count);
  const curPreload = new Uint8Array(count);
  const curSrc = new Array(count).fill(null);

  for (let idx = 0; idx < videos.length; idx++) {
    const clip = videos[idx];
    clip.muted = true;
    clip.defaultMuted = true;
    clip.playsInline = true;
    clip.setAttribute("webkit-playsinline", "");
    if (clip.getAttribute("poster") !== posterPaths[idx]) {
      clip.setAttribute("poster", posterPaths[idx]);
    }
    curHidden[idx] = clip.hidden ? 1 : 0;
    curPreload[idx] = clip.preload === "auto" ? 1 : 0;
    curOpacity[idx] = -1;
    maxTimes[idx] = -1;
  }

  let active = -1;
  let warmed = -1;
  let unlockedCount = 0;

  const motionQuery = matchMedia("(prefers-reduced-motion: no-preference)");
  const coarseQuery = matchMedia("(pointer: coarse)");
  const largeQuery = matchMedia("(min-width: 960px) and (pointer: fine)");

  let animate = motionQuery.matches;
  let isCoarse = coarseQuery.matches;
  let touch = animate && isCoarse;
  let quality = touch ? "touch" : largeQuery.matches ? "large" : "scroll";
  let rate = touch ? 1 / 36 : 1 / 48;
  let maxScroll = 1;

  function measureScroll() {
    maxScroll = Math.max(1, document.documentElement.scrollHeight - innerHeight);
  }

  function applyTouchDataset() {
    const val = quality === "touch" ? "true" : "false";
    for (let idx = 0; idx < videos.length; idx++) {
      videos[idx].dataset.touch = val;
    }
  }

  function syncSources(i, neighbor) {
    let srcChanged = false;
    for (let idx = 0; idx < videos.length; idx++) {
      const clip = videos[idx];
      const wantHidden = idx !== i ? 1 : 0;
      if (curHidden[idx] !== wantHidden) {
        curHidden[idx] = wantHidden;
        clip.hidden = wantHidden === 1;
      }
      const isWanted = idx === i || idx === neighbor;
      const wantPreload = isWanted ? 1 : 0;
      if (curPreload[idx] !== wantPreload) {
        curPreload[idx] = wantPreload;
        clip.preload = isWanted ? "auto" : "none";
      }
      const prev = curSrc[idx];
      if (!animate || failed[idx]) {
        if (prev !== null) {
          curSrc[idx] = null;
          maxTimes[idx] = -1;
          if (unlocked[idx]) {
            unlocked[idx] = 0;
            unlockedCount--;
          }
          clip.removeAttribute("src");
          clip.load();
        }
      } else {
        const nextSrc = "/" + files[idx] + "-" + quality + ".mp4";
        if (isWanted) {
          if (prev !== nextSrc) {
            curSrc[idx] = nextSrc;
            maxTimes[idx] = -1;
            if (unlocked[idx]) {
              unlocked[idx] = 0;
              unlockedCount--;
            }
            clip.setAttribute("src", nextSrc);
            srcChanged = true;
          }
        } else if (prev !== null && prev !== nextSrc) {
          curSrc[idx] = null;
          maxTimes[idx] = -1;
          if (unlocked[idx]) {
            unlocked[idx] = 0;
            unlockedCount--;
          }
          clip.removeAttribute("src");
          clip.load();
        }
      }
    }
    if (srcChanged) {
      if (unlockDone) {
        unlockDone = false;
        attachUnlock();
      }
      if (hasUserGesture) {
        unlockVideos();
      }
    }
  }

  function renderCard(i, animateSwap) {
    const w = pieces[i];
    if (!w || !article) return;

    indexEl.textContent = indexText[i];
    labelEl.textContent = w.label;
    titleEl.setAttribute("aria-label", titleAria[i]);
    counterEl.textContent = counterText[i];

    if (canPatchCard) {
      titleLeadNode.data = titleLeadText[i];
      titleEmNode.textContent = w.title_second;
      metaRefNode.data = metaRefText[i];
      metaDetailsNode.data = metaDetailsText[i];
    } else {
      titleEl.textContent = "";
      titleEl.appendChild(document.createTextNode(titleLeadText[i]));
      const em = document.createElement("em");
      em.textContent = w.title_second;
      titleEl.appendChild(em);
      metaEl.textContent = "";
      metaEl.appendChild(document.createTextNode(metaRefText[i]));
      const sep = document.createElement("span");
      sep.setAttribute("aria-hidden", "true");
      sep.textContent = "·";
      metaEl.appendChild(sep);
      metaEl.appendChild(document.createTextNode(metaDetailsText[i]));
    }

    if (animateSwap && animate && typeof article.animate === "function") {
      article.animate(
        [
          { opacity: 0, translate: "0 12px" },
          { opacity: 1, translate: "0 0" },
        ],
        { duration: 550, easing: "ease-out" },
      );
    }
  }

  function seek(i) {
    const clip = videos[i];
    const maxTime = maxTimes[i];
    if (!clip || maxTime <= 0 || clip.seeking || clip.readyState < 1) return;
    const time = targets[i] * maxTime;
    // Seek inside the frame, away from rounding boundaries in mobile decoders.
    const target = touch ? (Math.round(time / frame) + 0.5) * frame : time;
    if (Math.abs(clip.currentTime - target) > halfFrame) {
      clip.currentTime = target;
    }
  }

  function draw(progress) {
    const i = clamp(Math.floor(progress), 0, count - 1);
    const p = progress - i;
    const changedActive = active !== i;
    if (changedActive) {
      const shouldAnimate = active !== -1;
      active = i;
      renderCard(i, shouldAnimate);
    }
    // Buffer the approaching watch while the current one is still visible.
    const neighbor = p > 0.55 ? (i + 1 < count ? i + 1 : i) : p < 0.25 ? (i > 0 ? i - 1 : 0) : i;
    if (changedActive || neighbor !== warmed) {
      warmed = neighbor;
      syncSources(i, neighbor);
    }
    const clip = videos[i];
    if (!clip) return;
    const opacity =
      animate && !touch
        ? Math.max(
            0.65,
            Math.min(1, i ? p * 12 : 1, i < count - 1 ? (1 - p) * 12 : 1),
          )
        : 1;
    if (Math.abs(curOpacity[i] - opacity) > 0.002) {
      curOpacity[i] = opacity;
      clip.style.opacity = opacity === 1 ? "1" : opacity.toFixed(3);
    }
    if (animate) {
      targets[i] = clamp(
        touch ? (p - 0.015) / 0.94 : (p - 0.08) / 0.76,
        0,
        1,
      );
      seek(i);
    }
  }

  // A critically damped playhead preserves velocity between touch samples.
  let position = 0;
  let destination = 0;
  let velocity = 0;
  let pending = 0;
  let last = 0;

  function tick(now) {
    const dt = now - last;
    const clampedDt = dt < 1 ? 1 : dt > 50 ? 50 : dt;
    last = now;
    const decay = Math.exp(-rate * clampedDt);
    const offset = position - destination;
    const slope = velocity + rate * offset;
    position = destination + (offset + slope * clampedDt) * decay;
    velocity = (velocity - rate * slope * clampedDt) * decay;
    if (Math.abs(destination - position) < 0.001 && Math.abs(velocity) < 0.00003) {
      position = destination;
      velocity = 0;
    }
    draw(position);
    pending = position === destination && velocity === 0 ? 0 : requestAnimationFrame(tick);
  }

  function onScroll() {
    destination = clamp(scrollY / maxScroll, 0, 1) * count;
    if (!animate || Math.abs(destination - position) > 0.65) {
      position = destination;
      velocity = 0;
      draw(position);
    } else if (!pending) {
      last = performance.now() - 16;
      pending = requestAnimationFrame(tick);
    }
  }

  function onResize() {
    measureScroll();
    onScroll();
  }

  function go(i) {
    const targetIdx = (i + count) % count;
    window.scrollTo({
      top: (maxScroll * (targetIdx + (isCoarse ? 0.02 : 0.09))) / count,
      behavior: animate ? "smooth" : "auto",
    });
  }

  let unlockDone = false;
  let unlockAttached = false;
  let hasUserGesture = false;
  let failCount = 0;

  function attachUnlock() {
    if (unlockAttached) return;
    unlockAttached = true;
    window.addEventListener("touchstart", unlockVideos, { passive: true });
    window.addEventListener("pointerdown", unlockVideos, { passive: true });
    window.addEventListener("click", unlockVideos, { passive: true });
  }
  function detachUnlock() {
    if (!unlockAttached) return;
    unlockAttached = false;
    window.removeEventListener("touchstart", unlockVideos);
    window.removeEventListener("pointerdown", unlockVideos);
    window.removeEventListener("click", unlockVideos);
  }
  function unlockVideos(e) {
    if (e) hasUserGesture = true;
    if (unlockDone || !animate) return;
    for (let idx = 0; idx < videos.length; idx++) {
      const startedSrc = curSrc[idx];
      if (
        failed[idx] ||
        !startedSrc ||
        unlocked[idx] ||
        (idx !== active && idx !== warmed)
      ) {
        continue;
      }
      const clip = videos[idx];
      clip.muted = true;
      clip.defaultMuted = true;
      clip.playsInline = true;
      const p = clip.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          if (curSrc[idx] !== startedSrc) return;
          if (!unlocked[idx]) {
            unlocked[idx] = 1;
            unlockedCount++;
          }
          clip.pause();
          seek(idx);
          if (unlockedCount + failCount >= videos.length) {
            unlockDone = true;
            detachUnlock();
          }
        }).catch(() => {});
      }
    }
  }

  for (let i = 0; i < videos.length; i++) {
    const clip = videos[i];
    clip.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(clip.duration) && clip.duration > frame) {
        maxTimes[i] = clip.duration - frame;
      }
      seek(i);
    });
    clip.addEventListener("loadeddata", () => seek(i));
    clip.addEventListener("canplay", () => seek(i));
    clip.addEventListener("seeked", () => seek(i));
    clip.addEventListener("error", () => {
      if (!failed[i]) {
        failed[i] = 1;
        failCount++;
        curSrc[i] = null;
        maxTimes[i] = -1;
        if (unlocked[i]) {
          unlocked[i] = 0;
          unlockedCount--;
        }
        clip.removeAttribute("src");
        clip.load();
      }
    });
  }

  attachUnlock();

  prevBtn?.addEventListener("click", () => go(active - 1));
  nextBtn?.addEventListener("click", () => go(active + 1));

  window.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") go(active - 1);
    else if (e.key === "ArrowRight") go(active + 1);
  });

  function syncMedia() {
    animate = motionQuery.matches;
    isCoarse = coarseQuery.matches;
    touch = animate && isCoarse;
    quality = touch ? "touch" : largeQuery.matches ? "large" : "scroll";
    rate = touch ? 1 / 36 : 1 / 48;
    applyTouchDataset();
    measureScroll();
    syncSources(active, warmed);
    onScroll();
  }

  motionQuery.addEventListener("change", syncMedia);
  coarseQuery.addEventListener("change", syncMedia);
  largeQuery.addEventListener("change", syncMedia);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onResize, { passive: true });
  window.addEventListener("orientationchange", onResize, { passive: true });
  window.addEventListener("load", onResize, { once: true });

  applyTouchDataset();
  measureScroll();
  position = clamp(scrollY / maxScroll, 0, 1) * count;
  destination = position;
  draw(position);
})();
