"use client";

// The waveform: thin bars, cyan above and magenta below, that swell with a voice.
import { useEffect, useRef } from "react";

type Props = {
  level: () => number; // how loud the voice is right now, 0 to 1
  waiting?: boolean; // nobody is talking and a reply is on its way: a slow pulse travels across
  className?: string;
};

const GAP = 9; // px from one bar to the next
const BAR = 3;

// Fixed per-bar variation, so the outline looks like speech and not like a hill
const grain = (i: number) => 0.35 + 0.65 * Math.abs(Math.sin(i * 12.9898) * Math.cos(i * 4.1414));

export default function Waveform({ level, waiting = false, className = "" }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ level, waiting });
  useEffect(() => {
    live.current = { level, waiting };
  }, [level, waiting]);

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let shown = 0;
    let width = 0;
    let height = 0;
    let paint: CanvasGradient;

    const resize = () => {
      const scale = window.devicePixelRatio || 1;
      width = el.clientWidth;
      height = el.clientHeight;
      el.width = width * scale;
      el.height = height * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      paint = ctx.createLinearGradient(0, height * 0.28, 0, height * 0.72);
      paint.addColorStop(0, "#22d3ee");
      paint.addColorStop(0.42, "#6a7de0");
      paint.addColorStop(0.6, "#b43bb4");
      paint.addColorStop(1, "#d6249f");
    };
    const watch = new ResizeObserver(resize);
    watch.observe(el);
    resize();

    const draw = (now: number) => {
      const t = still.matches ? 0 : now / 1000;
      const target = Math.pow(live.current.level(), 0.6); // so quiet speech still shows
      shown += (target - shown) * (target > shown ? 0.35 : 0.12); // quick to rise, slow to settle
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = paint;
      const count = Math.ceil(width / GAP / 2);
      for (let n = -count; n <= count; n++) {
        const x = width / 2 + n * GAP;
        const edge = Math.abs(n) / count;
        const hill = Math.exp(-edge * edge * 5) * 0.75 + 0.25;
        const wobble = 0.7 + 0.3 * Math.sin(t * 7 + n * 1.7) * Math.cos(t * 3.1 + n * 0.6);
        const pulse = live.current.waiting ? 0.16 * Math.exp(-(((((t * 0.6) % 1.4) - 0.2) * 2 - 1 - n / count) ** 2) * 30) : 0;
        const size = 0.05 + 0.04 * grain(n) + pulse + shown * hill * grain(n + 40) * wobble;
        const h = Math.max(BAR, Math.min(1, size) * height * 0.92);
        ctx.beginPath();
        ctx.roundRect(x - BAR / 2, (height - h) / 2, BAR, h, BAR / 2);
        ctx.fill();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
    };
  }, []);

  return <canvas ref={canvas} aria-hidden="true" className={`block w-full ${className}`} />;
}
