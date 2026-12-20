'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useHeroCinematic } from '../../lib/motion/useCinematicMotion';

/**
 * The hero at the top of the shop.
 *
 * It holds its own slide number. The slide used to live in the home page,
 * so every five seconds the whole page — the bag, the lookbook, the
 * reviews — re-rendered just to change one photograph. Now only the hero
 * does.
 *
 * On a computer the hero also has depth: the photograph leans away from
 * the pointer, the headline floats in front of it and a soft light
 * follows the mouse. All of it is written to CSS variables from one
 * animation frame, so it costs no React renders.
 */
const SLIDES = [
  {
    title: 'Elegance Redefined',
    subtitle: 'MERY ROSE COLLECTION',
    description:
      'Where timeless sophistication meets modern femininity. Discover pieces that celebrate your unique beauty.',
    buttonText: 'SHOP THE COLLECTION',
    image: '/images/hero-closet.webp',
  },
  {
    title: 'Bloom with Confidence',
    subtitle: 'SUSTAINABLE LUXURY',
    description:
      'Curated pre-loved designer pieces that make you feel extraordinary. Fashion with purpose.',
    buttonText: 'DISCOVER MORE',
    image: '/images/hero-rack.jpg',
  },
  {
    title: 'Your Style Story',
    subtitle: 'HANDPICKED FOR YOU',
    description:
      'Every piece tells a story of elegance, grace, and timeless beauty. What will yours be?',
    buttonText: 'EXPLORE NOW',
    image: '/images/Hero-Large-f20c429c.webp',
  },
];

const SLIDE_MS = 5000;

export default function HeroCarousel() {
  const [slide, setSlide] = useState(0);
  const sectionRef = useRef<HTMLElement>(null);
  const current = SLIDES[slide];

  useHeroCinematic(slide);

  // Advance the slides, but not while the tab is in the background or the
  // hero has been scrolled out of sight — nobody is looking at it then.
  useEffect(() => {
    let visible = true;
    const section = sectionRef.current;
    const observer =
      section && 'IntersectionObserver' in window
        ? new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
          })
        : null;
    if (section && observer) observer.observe(section);

    const interval = window.setInterval(() => {
      if (visible && document.visibilityState === 'visible') {
        setSlide((prev) => (prev + 1) % SLIDES.length);
      }
    }, SLIDE_MS);

    return () => {
      window.clearInterval(interval);
      observer?.disconnect();
    };
  }, []);

  // Fetch the next photograph ahead of time so the swap never flashes.
  useEffect(() => {
    const next = new Image();
    next.decoding = 'async';
    next.src = SLIDES[(slide + 1) % SLIDES.length].image;
  }, [slide]);

  // Pointer-driven depth.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!finePointer || reduced) return;

    let frame = 0;
    const target = { x: 0, y: 0 };
    const eased = { x: 0, y: 0 };

    const tick = () => {
      eased.x += (target.x - eased.x) * 0.08;
      eased.y += (target.y - eased.y) * 0.08;
      section.style.setProperty('--hx', eased.x.toFixed(4));
      section.style.setProperty('--hy', eased.y.toFixed(4));
      const settled = Math.abs(target.x - eased.x) < 0.001 && Math.abs(target.y - eased.y) < 0.001;
      frame = settled ? 0 : requestAnimationFrame(tick);
    };

    const start = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };

    const onMove = (event: PointerEvent) => {
      const rect = section.getBoundingClientRect();
      target.x = (event.clientX - rect.left) / rect.width - 0.5;
      target.y = (event.clientY - rect.top) / rect.height - 0.5;
      section.style.setProperty('--glare-x', `${(target.x + 0.5) * 100}%`);
      section.style.setProperty('--glare-y', `${(target.y + 0.5) * 100}%`);
      section.dataset.pointer = 'on';
      start();
    };

    const onLeave = () => {
      target.x = 0;
      target.y = 0;
      section.dataset.pointer = 'off';
      start();
    };

    section.addEventListener('pointermove', onMove);
    section.addEventListener('pointerleave', onLeave);
    return () => {
      section.removeEventListener('pointermove', onMove);
      section.removeEventListener('pointerleave', onLeave);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <section ref={sectionRef} data-cinematic="hero" className="hero-3d relative bg-white overflow-hidden">
      <div className="relative h-[250px] sm:h-[400px] md:h-[600px]">
        {/* The media wrapper persists across slides so the scroll
            parallax has a stable target to measure against. */}
        <div data-cinematic="hero-media-wrap" className="absolute inset-0 overflow-hidden">
          <div className="hero-3d-media absolute inset-0">
            <img
              key={slide}
              data-cinematic="hero-media"
              src={current.image}
              alt={current.title}
              className="w-full h-full object-cover"
              fetchPriority={slide === 0 ? 'high' : 'auto'}
              decoding="async"
            />
          </div>
        </div>
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/30 to-transparent" />
        <div className="hero-3d-glare absolute inset-0 pointer-events-none" aria-hidden="true" />

        <div className="relative z-10 h-full flex items-end pb-6 sm:pb-16">
          {/* The layer persists across slides so the scroll parallax has
              a stable target; the copy itself is swapped every 5s. */}
          <div data-cinematic="hero-copy-layer" className="max-w-7xl mx-auto px-4 sm:px-6 w-full">
            <div className="hero-3d-copy relative min-h-[132px] sm:min-h-[200px] md:min-h-[270px] lg:min-h-[290px]">
              <div key={slide} data-cinematic="hero-copy" className="absolute inset-x-0 bottom-0 max-w-xl">
                <p
                  data-hero-part
                  className="text-white/80 text-[9px] sm:text-xs md:text-sm font-medium mb-1 sm:mb-3 tracking-[0.1em] sm:tracking-[0.2em] uppercase"
                >
                  {current.subtitle}
                </p>
                <h1
                  data-cinematic="hero-title"
                  className="text-xl sm:text-3xl md:text-5xl lg:text-6xl font-light text-white mb-2 sm:mb-5 leading-tight tracking-tight [text-shadow:0_2px_24px_rgba(0,0,0,0.25)]"
                >
                  {current.title}
                </h1>
                <p
                  data-hero-part
                  className="text-white/85 text-[10px] sm:text-sm md:text-base mb-3 sm:mb-8 leading-relaxed font-light hidden sm:block"
                >
                  {current.description}
                </p>
                <Link
                  href="/products"
                  data-hero-part
                  className="inline-block px-4 sm:px-10 py-3.5 text-white font-medium text-[9px] sm:text-xs tracking-[0.1em] sm:tracking-[0.15em] uppercase border border-white/80 backdrop-blur-[2px] hover:bg-white hover:text-gray-900 transition-colors duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black/40"
                >
                  {current.buttonText}
                </Link>
              </div>
            </div>
          </div>
        </div>

        {/* Slide dots — the visitor can pick a slide instead of waiting. */}
        <div className="absolute bottom-3 sm:bottom-6 left-1/2 -translate-x-1/2 z-20 flex gap-2">
          {SLIDES.map((s, i) => (
            <button
              key={s.title}
              type="button"
              onClick={() => setSlide(i)}
              aria-label={`Show slide ${i + 1}: ${s.title}`}
              aria-current={i === slide}
              className={`h-1.5 rounded-full transition-all duration-500 ${i === slide ? 'w-6 bg-white' : 'w-1.5 bg-white/50 hover:bg-white/80'}`}
            />
          ))}
        </div>

        {/* Scroll cue */}
        <div
          data-cinematic="hero-cue"
          aria-hidden="true"
          className="hidden sm:flex absolute bottom-6 right-6 sm:right-10 z-20 flex-col items-center gap-2"
        >
          <span className="text-[9px] tracking-[0.25em] uppercase text-white/60">Scroll</span>
          <span className="block w-px h-10 bg-white/60 origin-top animate-pulse" />
        </div>
      </div>
    </section>
  );
}
