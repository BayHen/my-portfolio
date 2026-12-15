"use client";

import type { PointerEvent, ReactNode } from "react";

// Writes CSS variables only (no React state), so pointer moves never re-render.
// The CSS in globals.css turns the effect off for touch and reduced motion.
export function PointerGlow({
  children,
  className = "",
  tilt = false,
}: {
  children: ReactNode;
  className?: string;
  tilt?: boolean;
}) {
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse") return;
    const el = event.currentTarget;
    el.dataset.glow = "";
    const box = el.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    el.style.setProperty("--mx", `${x}px`);
    el.style.setProperty("--my", `${y}px`);
    if (tilt) {
      el.style.setProperty("--rx", `${(0.5 - y / box.height) * 6}deg`);
      el.style.setProperty("--ry", `${(x / box.width - 0.5) * 6}deg`);
    }
  };
  const leave = (event: PointerEvent<HTMLDivElement>) => {
    delete event.currentTarget.dataset.glow;
    event.currentTarget.style.removeProperty("--rx");
    event.currentTarget.style.removeProperty("--ry");
  };
  return (
    <div
      onPointerMove={move}
      onPointerLeave={leave}
      className={`pointer-glow ${tilt ? "pointer-tilt" : ""} ${className}`}
    >
      {children}
    </div>
  );
}
