(() => {
  const dataEl = document.getElementById("watch-data");
  if (!dataEl) return;
  const pieces = JSON.parse(dataEl.textContent || "[]");
  const count = pieces.length;
  if (!count) return;

  const frame = 1 / 24;
  const pad2 = (n) => String(n).padStart(2, "0");
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  const videos = Array.from(document.querySelectorAll(".stage video"));
  videos.forEach((clip) => {
    clip.muted = true;
    clip.defaultMuted = true;
    clip.playsInline = true;
    clip.setAttribute("webkit-playsinline", "");
  });
  const article = document.getElementById("watch-card");
  const indexEl = document.getElementById("watch-index");
  const labelEl = document.getElementById("watch-label");
  const titleEl = document.getElementById("watch-title");
  const metaEl = document.getElementById("watch-meta");
  const counterEl = document.getElementById("watch-counter");
  const prevBtn = document.getElementById("watch-prev");
  const nextBtn = document.getElementById("watch-next");

  const targets = pieces.map(() => 0);
  const failed = pieces.map(() => false);
  let active = -1;
  let warmed = -1;

  const motionQuery = matchMedia("(prefers-reduced-motion: no-preference)");
  const coarseQuery = matchMedia("(pointer: coarse)");
  const largeQuery = matchMedia("(min-width: 960px) and (pointer: fine)");

  let animate = motionQuery.matches;
  let touch = animate && coarseQuery.matches;
  let quality = touch ? "touch" : largeQuery.matches ? "large" : "scroll";

  function syncSources(i, neighbor) {
    let srcChanged = false;
    videos.forEach((clip, idx) => {
      const w = pieces[idx];
      const isWanted = idx === i || idx === neighbor;
      clip.hidden = idx !== i;
      clip.preload = isWanted ? "auto" : "none";
      clip.dataset.touch = String(quality === "touch");
      const posterPath = "/" + w.file + "-hd.jpg";
      if (clip.getAttribute("poster") !== posterPath) {
        clip.setAttribute("poster", posterPath);
      }
      const nextSrc = "/" + w.file + "-" + quality + ".mp4";
      const curSrc = clip.getAttribute("src");
      if (!animate || failed[idx]) {
        if (curSrc !== null) {
          clip.removeAttribute("src");
          clip.dataset.unlocked = "false";
          clip.load();
        }
      } else if (isWanted) {
        if (curSrc !== nextSrc) {
          clip.setAttribute("src", nextSrc);
          clip.dataset.unlocked = "false";
          srcChanged = true;
        }
      } else if (curSrc !== null && curSrc !== nextSrc) {
        clip.removeAttribute("src");
        clip.dataset.unlocked = "false";
        clip.load();
      }
    });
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

    indexEl.textContent = "№ " + pad2(i + 1) + " ";
    labelEl.textContent = w.label;
    titleEl.setAttribute("aria-label", w.label + " " + w.title_first + " " + w.title_second);
    titleEl.textContent = "";
    titleEl.appendChild(document.createTextNode(w.title_first + " "));
    const em = document.createElement("em");
    em.textContent = w.title_second;
    titleEl.appendChild(em);

    metaEl.textContent = "";
    metaEl.appendChild(document.createTextNode(w.reference + " "));
    const sep = document.createElement("span");
    sep.setAttribute("aria-hidden", "true");
    sep.textContent = "·";
    metaEl.appendChild(sep);
    metaEl.appendChild(document.createTextNode(" " + w.details.join(" · ")));

    counterEl.textContent = " " + pad2(i + 1) + "\u3000/\u3000" + pad2(count) + " ";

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
    if (!clip || clip.seeking || clip.readyState < 1 || !Number.isFinite(clip.duration)) return;
    const time = targets[i] * (clip.duration - frame);
    // Seek inside the frame, away from rounding boundaries in mobile decoders.
    const target =
      clip.dataset.touch === "true"
        ? (Math.round(time / frame) + 0.5) * frame
        : time;
    if (Math.abs(clip.currentTime - target) > frame / 2) {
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
    const neighbor = p > 0.55 ? i + 1 : p < 0.25 ? i - 1 : i;
    if (changedActive || neighbor !== warmed) {
      warmed = neighbor;
      syncSources(i, neighbor);
    }
    const clip = videos[i];
    if (!clip) return;
    const opacity = String(
      animate && !touch
        ? Math.max(
            0.65,
            Math.min(1, i ? p * 12 : 1, i < count - 1 ? (1 - p) * 12 : 1),
          )
        : 1,
    );
    if (clip.style.opacity !== opacity) clip.style.opacity = opacity;
    if (animate) {
      targets[i] = clamp(
        touch ? (p - 0.015) / 0.94 : (p - 0.08) / 0.76,
        0,
        1,
      );
      seek(i);
    }
  }

  function scrollProgress() {
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - innerHeight);
    return clamp(scrollY / maxScroll, 0, 1);
  }

  // A critically damped playhead preserves velocity between touch samples.
  let position = 0;
  let destination = 0;
  let velocity = 0;
  let pending = 0;
  let last = 0;

  function tick(now) {
    const dt = Math.max(1, Math.min(50, now - last));
    last = now;
    const rate = touch ? 1 / 36 : 1 / 48;
    const decay = Math.exp(-rate * dt);
    const offset = position - destination;
    const slope = velocity + rate * offset;
    position = destination + (offset + slope * dt) * decay;
    velocity = (velocity - rate * slope * dt) * decay;
    if (Math.abs(destination - position) < 0.001 && Math.abs(velocity) < 0.00003) {
      position = destination;
      velocity = 0;
    }
    draw(position);
    pending = position === destination && velocity === 0 ? 0 : requestAnimationFrame(tick);
  }

  function onScroll() {
    destination = scrollProgress() * count;
    if (!animate || Math.abs(destination - position) > 0.65) {
      position = destination;
      velocity = 0;
      draw(position);
    } else if (!pending) {
      last = performance.now() - 16;
      pending = requestAnimationFrame(tick);
    }
  }

  function go(i) {
    const targetIdx = (i + count) % count;
    const maxScroll = document.documentElement.scrollHeight - innerHeight;
    window.scrollTo({
      top: (maxScroll * (targetIdx + (coarseQuery.matches ? 0.02 : 0.09))) / count,
      behavior: animate ? "smooth" : "auto",
    });
  }

  let unlockDone = false;
  let unlockAttached = false;
  let hasUserGesture = false;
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
    videos.forEach((clip, idx) => {
      const startedSrc = clip.getAttribute("src");
      if (
        failed[idx] ||
        !startedSrc ||
        clip.dataset.unlocked === "true" ||
        (idx !== active && idx !== warmed)
      ) {
        return;
      }
      clip.muted = true;
      clip.defaultMuted = true;
      clip.playsInline = true;
      const p = clip.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          if (clip.getAttribute("src") !== startedSrc) return;
          clip.dataset.unlocked = "true";
          clip.pause();
          seek(idx);
          if (videos.every((v, i) => failed[i] || v.dataset.unlocked === "true")) {
            unlockDone = true;
            detachUnlock();
          }
        }).catch(() => {});
      }
    });
  }

  videos.forEach((clip, i) => {
    clip.addEventListener("loadedmetadata", () => seek(i));
    clip.addEventListener("loadeddata", () => seek(i));
    clip.addEventListener("canplay", () => seek(i));
    clip.addEventListener("seeked", () => seek(i));
    clip.addEventListener("error", () => {
      if (!failed[i]) {
        failed[i] = true;
        clip.removeAttribute("src");
        clip.dataset.unlocked = "false";
        clip.load();
      }
    });
  });

  attachUnlock();

  prevBtn?.addEventListener("click", () => go(active - 1));
  nextBtn?.addEventListener("click", () => go(active + 1));

  window.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") go(active - 1);
    else if (e.key === "ArrowRight") go(active + 1);
  });

  function syncMedia() {
    animate = motionQuery.matches;
    touch = animate && coarseQuery.matches;
    quality = touch ? "touch" : largeQuery.matches ? "large" : "scroll";
    syncSources(active, warmed);
    onScroll();
  }

  motionQuery.addEventListener("change", syncMedia);
  coarseQuery.addEventListener("change", syncMedia);
  largeQuery.addEventListener("change", syncMedia);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });

  position = scrollProgress() * count;
  destination = position;
  draw(position);
})();
