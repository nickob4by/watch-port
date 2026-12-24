"use client";
import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { pieces } from "./watch";

const count = pieces.length;
const frame = 1 / 24;
const number = (n: number) => String(n).padStart(2, "0");

export default function Home() {
  const videos = useRef<(HTMLVideoElement | null)[]>([]);
  const targets = useRef(pieces.map(() => 0));
  const [failed, setFailed] = useState(pieces.map(() => false));
  const [motion, setMotion] = useState(false);
  const [quality, setQuality] = useState("scroll");
  const [warm, setWarm] = useState(0);
  const [idx, setIndex] = useState(0);
  const watch = pieces[idx];

  function seek(i: number) {
    const clip = videos.current[i];
    if (!clip || clip.seeking || !Number.isFinite(clip.duration)) return;
    const target = targets.current[i] * (clip.duration - frame);
    if (Math.abs(clip.currentTime - target) > frame / 2)
      clip.currentTime = target;
  }

  useEffect(() => {
    gsap.registerPlugin(ScrollTrigger);
    const media = gsap.matchMedia();
    media.add(
      { motion: "(prefers-reduced-motion: no-preference)", all: "all" },
      (ctx) => {
        const animate = !!ctx.conditions?.motion;
        setQuality(
          matchMedia("(min-width: 960px) and (pointer: fine)").matches
            ? "large"
            : "scroll",
        );
        setMotion(animate);
        const smooth =
          animate && matchMedia("(pointer:fine)").matches
            ? new Lenis({
                autoRaf: true,
              })
            : null;
        smooth?.on("scroll", ScrollTrigger.update);
        let active = -1;
        let warmed = -1;
        function draw(t: ScrollTrigger) {
          const progress = t.progress * count;
          const i = Math.min(count - 1, Math.floor(progress));
          const p = progress - i;
          if (active !== i) {
            active = i;
            setIndex(i);
          }
          // Buffer the approaching watch while the current one is still visible.
          const neighbor = p > 0.55 ? i + 1 : p < 0.25 ? i - 1 : i;
          if (neighbor !== warmed) {
            warmed = neighbor;
            setWarm(neighbor);
          }
          const clip = videos.current[i];
          if (!clip) return;
          clip.style.opacity = String(
            animate
              ? Math.max(
                  0.65,
                  Math.min(1, i ? p * 12 : 1, i < count - 1 ? (1 - p) * 12 : 1),
                )
              : 1,
          );
          if (animate) {
            targets.current[i] = gsap.utils.clamp(0, 1, (p - 0.08) / 0.76);
            seek(i);
          }
        }
        const trigger = ScrollTrigger.create({
          trigger: "main",
          start: "top top",
          end: "bottom bottom",
          onUpdate: draw,
          onRefresh: draw,
        });
        draw(trigger);
        return () => {
          trigger.kill();
          smooth?.destroy();
        };
      },
    );
    return () => media.revert();
  }, []);

  function go(i: number) {
    window.scrollTo({
      top:
        ((document.documentElement.scrollHeight - innerHeight) *
          (((i + count) % count) + 0.09)) /
        count,
    });
  }

  return (
    <main>
      <title>Time Kept — Private Watch Collection</title>
      <section>
        <header>
          <b>
            Time <em>Kept</em>
          </b>
          <span>Private collection</span>
          <a
            href="https://www.facebook.com/n1ckobaby"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Inquire on Facebook (opens in a new tab)"
          >
            Inquire ↗
          </a>
        </header>
        <div className="stage">
          {pieces.map(({ file, model }, i) => (
            <video
              key={file + (motion && !failed[i] ? "-video" : "-poster")}
              ref={(el) => {
                videos.current[i] = el;
              }}
              hidden={idx !== i}
              muted
              playsInline
              preload={idx === i || warm === i ? "auto" : "none"}
              aria-label={model}
              src={
                motion && !failed[i]
                  ? "/" + file + "-" + quality + ".mp4"
                  : undefined
              }
              poster={"/" + file + "-hd.jpg"}
              onLoadedMetadata={() => seek(i)}
              onSeeked={() => seek(i)}
              onError={() =>
                setFailed((old) =>
                  old[i] ? old : old.map((x, j) => x || j === i),
                )
              }
            />
          ))}
        </div>
        <article key={watch.file} aria-live="polite">
          <small>
            № {number(idx + 1)} <i aria-hidden="true" /> {watch.label}
          </small>
          <h1 aria-label={watch.label + " " + watch.title.join(" ")}>
            {watch.title[0]} <em>{watch.title[1]}</em>
          </h1>
          <p>
            {watch.reference} <span aria-hidden="true">·</span>{" "}
            {watch.details.join(" · ")}
          </p>
        </article>
        <footer>
          <nav aria-label="Watch collection">
            <button aria-label="Previous watch" onClick={() => go(idx - 1)}>
              ←
            </button>{" "}
            {number(idx + 1)}　/　{number(count)}{" "}
            <button aria-label="Next watch" onClick={() => go(idx + 1)}>
              →
            </button>
          </nav>
        </footer>
      </section>
    </main>
  );
}
