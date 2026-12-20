'use client';

import { CSSProperties, ReactNode, useEffect, useRef } from 'react';

/**
 * A card that leans towards the pointer in 3D.
 *
 * The tilt is written straight onto the element's style from a single
 * animation frame, so moving the mouse never re-renders React. Children
 * marked with `data-depth="<px>"` float that far off the card's surface,
 * which is what makes the lean read as depth rather than a flat skew.
 *
 * It only switches on for a real mouse: on touch screens and for
 * visitors who asked for reduced motion the card stays flat.
 */
interface Tilt3DProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** Largest lean, in degrees. */
  max?: number;
  /** How much the card grows while it is held. */
  scale?: number;
  /** A soft highlight that follows the pointer. */
  glare?: boolean;
}

export default function Tilt3D({
  children,
  className = '',
  style,
  max = 10,
  scale = 1.03,
  glare = true,
}: Tilt3DProps) {
  const ref = useRef<HTMLDivElement>(null);
  const glareRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!finePointer || reduced) return;

    let frame = 0;
    let target = { x: 0, y: 0 };
    let active = false;

    const render = () => {
      frame = 0;
      const rx = (-target.y * max).toFixed(2);
      const ry = (target.x * max).toFixed(2);
      const s = active ? scale : 1;
      el.style.transform = `perspective(900px) rotateX(${rx}deg) rotateY(${ry}deg) scale3d(${s}, ${s}, ${s})`;
      if (glareRef.current) {
        glareRef.current.style.opacity = active ? '1' : '0';
        glareRef.current.style.background = `radial-gradient(circle at ${(target.x + 0.5) * 100}% ${(target.y + 0.5) * 100}%, rgba(255,255,255,0.55), rgba(255,255,255,0) 60%)`;
      }
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(render);
    };

    const onMove = (event: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      target = {
        x: (event.clientX - rect.left) / rect.width - 0.5,
        y: (event.clientY - rect.top) / rect.height - 0.5,
      };
      active = true;
      schedule();
    };

    const onLeave = () => {
      target = { x: 0, y: 0 };
      active = false;
      schedule();
    };

    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    return () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [max, scale]);

  return (
    <div ref={ref} className={`tilt-3d ${className}`} style={style}>
      {children}
      {glare && <span ref={glareRef} aria-hidden="true" className="tilt-3d-glare" />}
    </div>
  );
}
