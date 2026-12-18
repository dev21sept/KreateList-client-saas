import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Lenis from 'lenis';
import PlatformLogo from '../components/PlatformLogo';
import { useReducedMotion } from '../hooks/useReducedMotion';
import {
  Rocket, Shield, Layers, RefreshCw, Sparkles, Sliders, Laptop,
  AlertTriangle, CheckCircle2, Quote, ChevronDown, ChevronRight,
  Globe, ShieldCheck, Clock, Mail, ArrowRight, Check
} from 'lucide-react';
import './Home1.filmScroll.css';

// Film chapters: start time (seconds) in film.mp4, and how much scroll each chapter gets
// (chapter "Snap it" gets the most per second of footage). Ported 1:1 from the scroll-journey
// prototype so the choreography (text timing, video scrub speed) stays identical.
const DUR = 52;
const START = [0, 3.63, 6.1, 15.1, 21.1, 29.1, 39.6, 46.5, DUR];
const VH = [150, 300, 240, 180, 220, 250, 190, 130];
const NAMES = ['Find it', 'Snap it', 'AI listing', 'Review', 'Cross-list', 'Dashboard', 'The sale', 'eLister AI'];
// "Find it" (chapter 0) plays once automatically on load; the scrollable track only covers
// chapters 2-8 so scroll never replays or rewinds into the auto-played intro.
const MSTART = START.slice(1);
const MVH = VH.slice(1);
const MNAMES = NAMES.slice(1);
const MTOT = MVH.reduce((a, b) => a + b, 0);
const MCUM = MVH.reduce((acc, v) => { acc.push(acc[acc.length - 1] + v / MTOT); return acc; }, [0]);

const clampN = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const P = (t, a, b) => clampN((t - a) / (b - a));
const fadeP = (t, a, b, c, d) => Math.min(P(t, a, b), 1 - P(t, c, d));
const easeOut = (p) => 1 - Math.pow(1 - p, 3);
const lerp = (a, b, p) => a + (b - a) * p;
const timeAt = (p) => {
  let i = 0;
  while (i < MVH.length - 1 && p > MCUM[i + 1]) i++;
  return lerp(MSTART[i], MSTART[i + 1], P(p, MCUM[i], MCUM[i + 1]));
};

const PLATFORMS = [
  { name: 'eBay', logo: '/ebay.png', live: true, desc: 'Full 2-way sync, automated inventory import, live listing publishing & real-time sold tracking.', features: ['Auto-import inventory', '1-Click cross-publish', 'Instant sold detection', 'Smart fee calculation'] },
  { name: 'Poshmark', logo: '/poshmark.png', live: true, desc: 'High-speed closet share, automated cross-listing, and smart price drop automation.', features: ['Closet auto-sync', 'Offer to likers sync', 'Real-time delist guard', 'Brand auto-mapping'] },
  { name: 'Mercari', logo: '/mercari.png', live: true, desc: 'Instant 1-click import, automatic listing promoter, and zero-delay sold item removal.', features: ['Direct store sync', 'Promote & drop engine', 'Double-sale prevention', 'Category mapping'] },
  { name: 'Etsy', logo: '/etsy.png', live: true, desc: 'Seamless multi-shop integration for vintage, handmade, and unique marketplace listings.', features: ['Multi-shop connection', 'Tag & keyword AI', 'Inventory deduplication', 'Stock level matching'] },
  { name: 'Amazon', logo: '/amazon.png', live: false, desc: 'ASIN catalog matching, automated FBA/FBM inventory balance, and high-velocity order tracking.', features: ['ASIN match lookup', 'FBM stock guard', 'Price markup formulas', 'Multi-channel balance'] },
  { name: 'Depop', logo: '/depop.png', live: false, desc: 'Gen-Z streetwear and fashion listing synchronization with auto-refresh and bundle features.', features: ['Streetwear tagger', 'Fast image optimizer', 'Instant cross-delist', 'Mobile push alerts'] }
];

const FAQS = [
  { q: 'Which marketplaces does eLister support?', a: 'eBay is fully live today with 2-way sync, listing publishing, and real-time sold tracking. Poshmark, Mercari, and Etsy are live and active as well. Amazon and Depop are coming soon.' },
  { q: 'Is there a free trial, and do I need a credit card?', a: 'Yes - you get 10 free AI listings with full auto-delist protection, no credit card required to sign up.' },
  { q: 'How fast is auto-delisting when an item sells?', a: "eLister's background Sold Tracker detects a sale and removes the item from your other connected stores in under 60 seconds, so you don't risk a double-sale or order cancellation." },
  { q: 'What does Vision AI actually do?', a: 'Upload photos of your item and Vision AI analyzes them to suggest a title, brand, category, condition, and item specifics - turning a multi-step manual listing into a single click.' },
  { q: 'Can I edit a listing once and push it everywhere?', a: "Yes. eLister's Master Cross-Listing hub keeps one catalog record per item - update the title, price, photos, or description once and it syncs out to every connected marketplace." },
  { q: 'Is my marketplace data secure?', a: "Connections to eBay, Poshmark, Mercari, and Etsy use each platform's own official authorization flow. Your login credentials for those stores are never stored by eLister." },
  { q: 'Can I cancel anytime?', a: 'Yes, there is no long-term contract - you can cancel your subscription at any time from your account settings.' }
];

const TESTIMONIALS = [
  { initials: 'MG', name: 'Maria Gonzalez', role: 'Poshmark & eBay Reseller', quote: "I used to spend my whole Sunday relisting the same items on three apps. With eLister I list once and it's live everywhere in minutes. Got my weekends back." },
  { initials: 'JP', name: 'Jordan Pierce', role: 'Full-Time eBay Seller', quote: "The auto-delist alone paid for itself in the first week - no more cancelling orders because something sold on Mercari first. Huge relief." },
  { initials: 'AT', name: 'Aisha Thompson', role: 'Vintage & Thrift Reseller', quote: 'Vision AI writing my titles and specifics from a single photo is genuinely wild. What took me 10 minutes per listing now takes under a minute.' },
  { initials: 'DK', name: 'Daniel Kim', role: 'Multi-Platform Seller', quote: 'Support actually responds fast and the dashboard just makes sense. Switched from juggling spreadsheets to one clean master inventory view.' }
];

const Reveal = ({ children, className = '', as: Tag = 'div', style: styleProp, ...rest }) => {
  const ref = useRef(null);
  const [shown, setShown] = useState(false);
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    if (reduceMotion) { setShown(true); return; }
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) { setShown(true); io.disconnect(); }
    }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, [reduceMotion]);
  return (
    <Tag
      ref={ref}
      className={className}
      style={{
        ...styleProp,
        opacity: shown ? 1 : 0,
        transform: shown ? 'none' : 'translateY(60px) rotateX(18deg)',
        transformOrigin: '50% 100%',
        transition: reduceMotion ? 'none' : 'opacity .9s cubic-bezier(.22,.9,.32,1), transform .9s cubic-bezier(.22,.9,.32,1)'
      }}
      {...rest}
    >
      {children}
    </Tag>
  );
};

const Home = () => {
  const reduceMotion = useReducedMotion();

  const rootRef = useRef(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const trackRef = useRef(null);
  const barRef = useRef(null);
  const veilRef = useRef(null);
  const loadRef = useRef(null);
  const cueRef = useRef(null);
  const endRef = useRef(null);
  const railWrapRef = useRef(null);
  const introRefs = useRef([null, null, null]);
  const expRefs = useRef([null, null, null, null, null]);
  const chipRefs = useRef([null, null, null, null]);
  const colSpanRefs = useRef({});

  const [activeChapterIdx, setActiveChapterIdx] = useState(-1);
  const [faqOpen, setFaqOpen] = useState(null);
  const [billingYearly, setBillingYearly] = useState(false);
  const [personaIdx, setPersonaIdx] = useState(null);
  const [platIdx, setPlatIdx] = useState(0);
  const [loadPct, setLoadPct] = useState(0);
  const [loadDone, setLoadDone] = useState(false);

  // Body-level background: the film stage is position:fixed, so the dark theme belongs on
  // <body> while this page is mounted, and must be removed again on unmount so every other
  // page in the app keeps its normal white background.
  useEffect(() => {
    document.body.classList.add('sj-page');
    return () => document.body.classList.remove('sj-page');
  }, []);

  useEffect(() => {
    const resize = () => {
      const portrait = window.innerWidth / window.innerHeight < 1.05;
      rootRef.current?.classList.toggle('sj-portrait', portrait);
    };
    window.addEventListener('resize', resize);
    resize();
    return () => window.removeEventListener('resize', resize);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return undefined;
    const bx = canvas.getContext('2d');
    const stillMode = reduceMotion;
    // Dedicated 4K masters, downscaled per-orientation for the web: a 9:16 clip for phones so
    // mobile playback isn't a landscape video letterboxed/cropped into a portrait frame.
    const isPortrait = window.innerWidth / window.innerHeight < 1.05;
    const FILM_SRC = isPortrait ? '/film-mobile.mp4' : '/film-desktop.mp4';
    const POSTER_SRC = isPortrait ? '/poster-mobile.jpg' : '/poster-desktop.jpg';
    video.poster = POSTER_SRC;

    let lenis = null;
    if (!stillMode) lenis = new Lenis({ lerp: 0.08, smoothWheel: true });

    const trackLen = () => (trackRef.current?.offsetHeight || 0) - window.innerHeight;
    const go = (y) => (lenis ? lenis.scrollTo(y, { duration: 1.5 }) : window.scrollTo({ top: y, behavior: 'smooth' }));

    let ready = false;
    let introPlaying = true;
    let head = 0;
    let lastCh = -1;
    let rafId = null;
    let destroyed = false;

    function endIntro() {
      if (!introPlaying) return;
      introPlaying = false;
      video.pause();
      const L = trackLen();
      const target = timeAt(clampN(window.scrollY / Math.max(1, L))) * (DUR - 0.05) / DUR;
      head = target;
      if (ready) video.currentTime = target;
      rootRef.current?.classList.add('sj-loaded');
    }

    // Load the film with the browser's own progressive/range-request streaming (reliable and
    // starts rendering frames as soon as enough is buffered) instead of fetching the whole
    // 18MB file through JS first - that approach blocked the very first frame behind a full
    // download and could look "stuck" on the poster image on anything but a fast connection.
    const handleProgress = () => {
      if (destroyed || !video.duration) return;
      const buf = video.buffered;
      if (buf.length) setLoadPct(Math.min(99, Math.round((buf.end(buf.length - 1) / video.duration) * 100)));
    };
    video.addEventListener('progress', handleProgress);
    video.src = FILM_SRC;
    video.addEventListener('loadeddata', function onLoaded() {
      ready = true;
      if (!destroyed) setLoadDone(true);
      video.currentTime = 0;
      if (stillMode) {
        endIntro();
      } else {
        video.play().catch(() => endIntro());
        video.addEventListener('timeupdate', function introWatch() {
          if (video.currentTime >= START[1]) {
            video.removeEventListener('timeupdate', introWatch);
            endIntro();
          }
        });
        setTimeout(endIntro, (START[1] + 1.5) * 1000);
      }
    }, { once: true });
    video.load();

    // In parallel, fully download the film as a blob and swap to it once ready - this is what
    // guarantees smooth scrubbing in either direction afterwards, since every frame is then
    // available locally instead of needing a network range-request mid-scroll (which is what
    // caused stutter when scrubbing into not-yet-buffered parts of the streamed native src,
    // especially scrolling back up into earlier chapters).
    (async () => {
      try {
        const r = await fetch(FILM_SRC);
        const rd = r.body.getReader();
        const parts = [];
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          parts.push(value);
        }
        if (destroyed) return;
        const blobUrl = URL.createObjectURL(new Blob(parts, { type: 'video/mp4' }));
        const resumeAt = video.currentTime;
        const wasPlaying = !video.paused;
        video.addEventListener('loadeddata', function onSwap() {
          video.currentTime = resumeAt;
          if (wasPlaying) video.play().catch(() => {});
        }, { once: true });
        video.src = blobUrl;
        video.load();
      } catch (e) {
        // Network hiccup - keep using the streamed native src, no harm done.
      }
    })();

    function overlays(t, past) {
      const ch = START.slice(0, 8).reduce((c, s, i) => (t >= s - 0.05 ? i : c), 0);
      if (ch !== lastCh) { lastCh = ch; if (!destroyed) setActiveChapterIdx(ch - 1); }
      const gone = P(past, 0.05, 0.5);

      Object.keys(colSpanRefs.current).forEach((key) => {
        const [aStr, right, kStr] = key.split('|');
        const a = +aStr, k = +kStr, isRight = right === 'r';
        const s = START[a], e = START[a + 1];
        const d = s + (a ? 0.12 : 0.5) + (isRight ? 0.3 : 0.55) * (isRight ? 1 : 0) + k * (a ? 0.07 : 0.16);
        const o = Math.min(P(t, d, d + (a ? 0.18 : 0.35)), 1 - P(t, e - (a ? 0.3 : 0.55), e - (a ? 0.1 : 0.2)));
        const el = colSpanRefs.current[key];
        if (el) { el.style.opacity = o; el.style.transform = `translateY(${(1 - easeOut(P(t, d, d + 0.45))) * 40}px)`; }
      });

      const IW = [[-1, -1, 0.55, 0.9], [1.1, 1.5, START[1] - 0.6, START[1] - 0.25], [START[1] + 0.12, START[1] + 0.3, START[2] - 0.35, START[2] - 0.12]];
      introRefs.current.forEach((el, i) => {
        if (!el) return;
        const w = IW[i];
        const o = i === 0 ? 1 - P(t, w[2], w[3]) : fadeP(t, w[0], w[1], w[2], w[3]);
        el.style.opacity = o;
        el.style.visibility = o > 0.01 ? 'visible' : 'hidden';
        // Taken out of layout flow when invisible - on mobile these are stacked in normal flow
        // (not independently absolute-positioned bands), so an invisible caption must not keep
        // reserving space or it pushes/overlaps whichever caption is actually showing.
        el.style.display = o > 0.01 ? '' : 'none';
        el.style.transform = `translateY(${(1 - o) * 18}px)`;
      });

      chipRefs.current.forEach((el, k) => {
        if (!el) return;
        const d = START[1] + 0.45 + k * 0.42;
        const o = Math.min(P(t, d, d + 0.14), 1 - P(t, START[2] - 0.35, START[2] - 0.12));
        el.style.opacity = o;
        el.style.display = o > 0.01 ? '' : 'none';
        el.style.transform = `translateY(${(1 - easeOut(P(t, d, d + 0.2))) * 14}px)`;
      });

      if (cueRef.current) cueRef.current.style.opacity = 1 - P(t, 0.1, 0.5);

      expRefs.current.forEach((el, idx) => {
        if (!el) return;
        const i = idx + 2;
        const o = fadeP(t, START[i] + 0.25, START[i] + 0.7, START[i + 1] - 0.6, START[i + 1] - 0.2);
        el.style.opacity = o;
        el.style.visibility = o > 0.01 ? 'visible' : 'hidden';
        el.style.display = o > 0.01 ? '' : 'none';
        el.style.transform = `translateX(-50%) translateY(${(1 - o) * 16}px)`;
      });

      const eop = P(t, DUR - 2.6, DUR - 1.4) * (1 - gone);
      if (endRef.current) {
        endRef.current.style.opacity = eop;
        endRef.current.style.visibility = eop > 0.01 ? 'visible' : 'hidden';
        endRef.current.style.transform = `translateY(${(1 - eop) * 18}px)`;
      }
      if (railWrapRef.current) {
        railWrapRef.current.style.opacity = 1 - gone;
        railWrapRef.current.style.pointerEvents = gone > 0.5 ? 'none' : 'auto';
      }
      if (veilRef.current) veilRef.current.style.opacity = P(past, 0.05, 0.75) * 0.86;
      video.style.filter = past > 0.05 ? `blur(${P(past, 0.05, 0.75) * 10}px)` : '';
      if (barRef.current) {
        const docH = document.documentElement.scrollHeight - window.innerHeight;
        barRef.current.style.transform = `scaleX(${clampN(window.scrollY / Math.max(1, docH))})`;
      }
      rootRef.current?.classList.toggle('sj-scrolled', past > 0.001);
    }

    let prev = performance.now();
    function tick(now) {
      if (destroyed) return;
      const dt = Math.min((now - prev) / 1000, 0.05);
      prev = now;
      if (lenis) lenis.raf(now);
      const L = trackLen();
      const target = timeAt(clampN(window.scrollY / Math.max(1, L))) * (DUR - 0.05) / DUR;
      const past = Math.max(0, (window.scrollY - L) / window.innerHeight);
      if (!introPlaying) {
        head += (target - head) * (stillMode ? 1 : 1 - Math.exp(-dt * 9));
        if (Math.abs(target - head) < 0.004) head = target;
        if (ready && !video.seeking && Math.abs(video.currentTime - head) > 0.02) video.currentTime = head;
      }
      if (ready) { try { bx.drawImage(video, 0, 0, 64, 36); } catch (e) { /* not enough data yet */ } }
      overlays(introPlaying ? (ready ? video.currentTime : 0) : head, past);
      rafId = requestAnimationFrame(tick);
    }
    rafId = requestAnimationFrame(tick);

    // Rail/anchor smooth-scroll handlers
    const railButtons = railWrapRef.current ? [...railWrapRef.current.querySelectorAll('button[data-rail]')] : [];
    const railHandlers = railButtons.map((b, i) => {
      const handler = () => go((i === MNAMES.length - 1 ? 0.995 : MCUM[i] + (i ? 0.012 : 0)) * trackLen());
      b.addEventListener('click', handler);
      return { b, handler };
    });
    const navLinks = [...document.querySelectorAll('[data-sj-nav]')];
    const navHandlers = navLinks.map((a) => {
      const handler = (e) => {
        e.preventDefault();
        const id = a.getAttribute('href');
        const targetEl = id === '#sj-story' ? null : document.querySelector(id);
        go(id === '#sj-story' ? 0 : (targetEl ? targetEl.getBoundingClientRect().top + window.scrollY - 40 : 0));
      };
      a.addEventListener('click', handler);
      return { a, handler };
    });

    return () => {
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (lenis) lenis.destroy();
      video.removeEventListener('progress', handleProgress);
      railHandlers.forEach(({ b, handler }) => b.removeEventListener('click', handler));
      navHandlers.forEach(({ a, handler }) => a.removeEventListener('click', handler));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduceMotion]);

  const colSpanRef = (a, side, k) => (el) => {
    const key = `${a}|${side}|${k}`;
    if (el) colSpanRefs.current[key] = el;
  };

  return (
    <div ref={rootRef} className="sj-root">
      {/* ============ FILM STAGE ============ */}
      <div id="sj-stage" aria-hidden="true">
        <canvas ref={canvasRef} width="64" height="36" />
        <video ref={videoRef} id="sj-film" muted playsInline preload="auto" />
      </div>
      <div className="sj-shade" />
      <div ref={veilRef} id="sj-veil" />

      {/* ============ PROGRESS BAR + TOP NAV ============ */}
      <div ref={barRef} className="sj-bar" />
      <header className="sj-top">
        <Link className="sj-brand" to="/" aria-label="eLister AI">
          <img src="/logo.png" alt="elister.ai" />
        </Link>
        <nav aria-label="Sections">
          <a href="#sj-story" data-sj-nav>How it works</a>
          <a href="#sj-markets" data-sj-nav>Marketplaces</a>
          <a href="#sj-capabilities" data-sj-nav>What you get</a>
          <a href="#sj-pricing" data-sj-nav>Pricing</a>
        </nav>
        <Link className="sj-go" to="/register">Get started free</Link>
      </header>

      {/* ============ THE FILM: seven explained steps ============ */}
      <section id="sj-story" aria-label="How eLister works, in seven steps">
        <div id="sj-copy">
          <div className="sj-col sj-l">
            {['F', 'I', 'N', 'D'].map((ch, k) => <span key={k} ref={colSpanRef(0, 'l', k)}>{ch}</span>)}
          </div>
          <div className="sj-col sj-r">
            {['I', 'T'].map((ch, k) => <span key={k} ref={colSpanRef(0, 'r', k)}>{ch}</span>)}
          </div>
          <div className="sj-col sj-l">
            {['S', 'N', 'A', 'P'].map((ch, k) => <span key={k} ref={colSpanRef(1, 'l', k)}>{ch}</span>)}
          </div>
          <div className="sj-col sj-r">
            {['I', 'T'].map((ch, k) => <span key={k} ref={colSpanRef(1, 'r', k)}>{ch}</span>)}
          </div>

          <div className="sj-intro" ref={(el) => (introRefs.current[0] = el)}>
            <h1>You find it. Snap it. <b>Let AI sell it.</b></h1>
            <p>eLister is an AI-powered reselling assistant. Scroll to follow one jacket from the rack to the sale.</p>
          </div>
          <div className="sj-intro" ref={(el) => (introRefs.current[1] = el)}>
            <h1>Step 1. <b>Find something worth selling.</b></h1>
            <p>A Levi's Sherpa Trucker on a thrift store rack. That's the only part eLister can't do for you.</p>
          </div>
          <div className="sj-intro" ref={(el) => (introRefs.current[2] = el)}>
            <h1>Step 2. <b>Take a few photos on your phone.</b></h1>
            <p>No studio and no typing. eLister's Vision AI works from the pictures.</p>
          </div>

          <div className="sj-chips">
            {['Front', 'Collar', 'Label', 'Details'].map((label, i) => (
              <i key={label} ref={(el) => (chipRefs.current[i] = el)}>{label}</i>
            ))}
          </div>

          <div className="sj-cue" ref={cueRef}><i /> Scroll</div>

          {[
            { n: 'STEP 3 OF 7', b: 'AI writes the listing', s: 'Vision AI reads your photos and writes an SEO-optimized title, description, category, item specifics and a suggested price.' },
            { n: 'STEP 4 OF 7', b: 'You review and approve', s: 'Edit anything, save a draft or publish. Nothing goes live until you say so.' },
            { n: 'STEP 5 OF 7', b: 'Listed on every marketplace', s: "One click cross-lists the item to each store you've connected, formatted for that marketplace." },
            { n: 'STEP 6 OF 7', b: 'One dashboard for your shop', s: 'Listings, per-channel inventory, drafts, scheduled and failed items, and AI credits in one place.' },
            { n: 'STEP 7 OF 7', b: 'Sold, and delisted everywhere else', s: 'The 24/7 Sold Tracker spots the sale and removes the item from your other stores, so you never sell it twice.' }
          ].map((exp, i) => (
            <div key={exp.n} className="sj-exp" ref={(el) => (expRefs.current[i] = el)}>
              <span className="sj-n">{exp.n}</span>
              <b>{exp.b}</b>
              <span>{exp.s}</span>
            </div>
          ))}

          <div id="sj-end" ref={endRef}>
            <Link className="sj-btn" style={{ pointerEvents: 'auto', fontSize: 15, letterSpacing: '.14em', padding: '20px 36px' }} to="/register">GET STARTED FREE</Link>
            <small>Keep scrolling for features and pricing &darr;</small>
          </div>
        </div>

        <nav ref={railWrapRef} className="sj-rail" aria-label="Film chapters">
          {MNAMES.map((n, i) => (
            <button
              key={n}
              type="button"
              data-rail
              className={i === activeChapterIdx ? 'sj-on' : ''}
              aria-label={`Go to step ${i + 1}: ${n}`}
            >
              <span>{String(i + 1).padStart(2, '0')} {n}</span>
              <i />
            </button>
          ))}
        </nav>
        <div ref={trackRef} id="sj-track" style={{ height: `${MTOT + 100}vh` }} />
      </section>
      {!loadDone && (
        <div id="sj-load" ref={loadRef}>Loading film {loadPct}%</div>
      )}

      {/* ============ DETAILS: elister.ai's own site, below the film ============ */}
      <main id="sj-more">

        {/* 1. WHY CHOOSE ELISTER */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-20 pb-4" id="sj-what">
          <Reveal className="text-center max-w-3xl mx-auto space-y-3 mb-10">
            <span className="sj-eb">Why Choose eLister</span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">Built to Replace Your Entire Reselling Workflow</h2>
            <p className="text-slate-600 text-base sm:text-lg">List once, sell everywhere. eLister keeps your inventory, pricing, and sales in sync across every store you run.</p>
          </Reveal>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-10">
            {[
              { Icon: Rocket, title: '10x Faster Listing', desc: 'Vision AI writes titles, specifics & descriptions from photos in seconds.' },
              { Icon: Shield, title: 'Zero Double-Selling', desc: 'Auto-delist across every store in under 60 seconds once an item sells.' },
              { Icon: Layers, title: 'One Master Catalog', desc: 'Edit once, push updates everywhere instead of juggling separate apps.' },
              { Icon: RefreshCw, title: 'Always In Sync', desc: 'Background workers reconcile stock & status every 30 minutes, hands-free.' }
            ].map(({ Icon, title, desc }) => (
              <Reveal key={title} className="relative bg-white p-6 rounded-2xl border border-slate-100 shadow-sm hover:shadow-xl hover:shadow-[#8DB9F0]/15 hover:-translate-y-1 transition-all duration-300 overflow-hidden">
                <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-[#4a73c2] to-[#8DB9F0]" />
                <div className="w-12 h-12 rounded-2xl flex items-center justify-center mb-4 text-white shadow-md" style={{ background: 'linear-gradient(135deg,#4a73c2,#8DB9F0)' }}><Icon className="w-5 h-5" /></div>
                <h3 className="text-base font-bold text-slate-900 mb-1.5">{title}</h3>
                <p className="text-sm text-slate-500 leading-relaxed">{desc}</p>
              </Reveal>
            ))}
          </div>
          <Reveal className="flex flex-wrap items-center justify-center gap-x-10 gap-y-4">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">List once, sell on</span>
            {PLATFORMS.map((p) => (
              <div key={p.name} className="flex items-center gap-2 opacity-80 hover:opacity-100 transition-opacity">
                <div className="w-7 h-7 rounded-lg bg-slate-50 p-1 flex items-center justify-center border border-slate-200/70">
                  <PlatformLogo src={p.logo} alt={p.name} className="w-full h-full" />
                </div>
                <span className="text-sm font-semibold text-slate-600">{p.name}</span>
              </div>
            ))}
          </Reveal>
        </section>

        <div className="w-full overflow-hidden leading-[0]" aria-hidden="true">
          <svg viewBox="0 0 1440 90" preserveAspectRatio="none" className="w-full h-[50px] sm:h-[70px]">
            <path d="M0,40 C240,90 480,0 720,30 C960,60 1200,10 1440,45 L1440,90 L0,90 Z" fill="url(#sjWaveGradient)" />
            <defs>
              <linearGradient id="sjWaveGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#8DB9F0" />
                <stop offset="50%" stopColor="#BFD9F7" />
                <stop offset="100%" stopColor="#E9E8F8" />
              </linearGradient>
            </defs>
          </svg>
        </div>

        {/* 2. PLATFORM SHOWCASE */}
        <section className="py-14 -mt-1" style={{ background: 'linear-gradient(180deg,#E9E8F8 0%,#F5F7FD 100%)' }} id="sj-markets">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <Reveal className="text-center max-w-3xl mx-auto space-y-3">
              <span className="sj-eb" style={{ background: '#fff' }}>Omnichannel Marketplace Hub</span>
              <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">Connect Every Major Marketplace</h2>
              <p className="text-slate-600 text-base sm:text-lg">Manage your entire reselling empire from a unified master hub. eBay is fully live with 2-way sync, with 5 major channels unlocking soon.</p>
            </Reveal>
            <Reveal className="grid grid-cols-1 lg:grid-cols-12 gap-0 bg-white rounded-3xl shadow-xl shadow-[#8DB9F0]/10 border border-white overflow-hidden">
              <div className="lg:col-span-4 bg-slate-50/70 border-b lg:border-b-0 lg:border-r border-slate-100 p-3 sm:p-4">
                {PLATFORMS.map((p, i) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => setPlatIdx(i)}
                    className={`w-full flex items-center gap-3 p-3.5 rounded-2xl text-left transition-all mb-1.5 last:mb-0 ${i === platIdx ? 'bg-white shadow-md shadow-[#8DB9F0]/15 border border-[#8DB9F0]/30' : 'hover:bg-white/70 border border-transparent'}`}
                  >
                    <div className="w-10 h-10 rounded-xl bg-white p-1.5 flex items-center justify-center border border-slate-200/70 shrink-0">
                      <PlatformLogo src={p.logo} alt={p.name} className="w-full h-full" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm font-bold truncate ${i === platIdx ? 'text-slate-900' : 'text-slate-600'}`}>{p.name}</p>
                      <p className={`text-[11px] flex items-center gap-1 ${p.live ? 'text-emerald-600' : 'text-amber-600'}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${p.live ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
                        {p.live ? 'Live & Active' : 'Coming Soon'}
                      </p>
                    </div>
                    <ChevronRight className={`w-4 h-4 shrink-0 ${i === platIdx ? 'text-[#4a73c2]' : 'text-slate-300'}`} />
                  </button>
                ))}
              </div>
              <div className="lg:col-span-8 p-7 sm:p-10">
                {(() => {
                  const p = PLATFORMS[platIdx];
                  return (
                    <div className="h-full flex flex-col justify-between">
                      <div className="space-y-4">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-xl bg-slate-100 p-2 flex items-center justify-center border border-slate-200/60">
                              <PlatformLogo src={p.logo} alt={p.name} className="w-full h-full" />
                            </div>
                            <h3 className="text-2xl font-bold text-slate-900">{p.name}</h3>
                          </div>
                          {p.live ? (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />Live &amp; Active
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                              <Clock className="w-3 h-3 text-amber-600" />Coming Soon
                            </span>
                          )}
                        </div>
                        <p className="text-slate-600 leading-relaxed">{p.desc}</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                          {p.features.map((f) => (
                            <div key={f} className="flex items-center text-sm text-slate-600 gap-2 bg-slate-50 rounded-xl px-3 py-2">
                              <Check className={`w-4 h-4 shrink-0 ${p.live ? 'text-emerald-600' : 'text-slate-400'}`} />
                              <span>{f}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="pt-6 mt-6 border-t border-slate-100 flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-500">{p.live ? 'Full API & Delist Active' : 'Joining ecosystem soon'}</span>
                        {p.live ? (
                          <Link to="/register" className="text-sm font-bold text-[#4a73c2] hover:text-[#3d5fa3] flex items-center gap-1">
                            <span>Connect Now</span><ChevronRight className="w-4 h-4" />
                          </Link>
                        ) : (
                          <span className="text-xs font-semibold text-slate-400">In Development</span>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>
            </Reveal>
          </div>
        </section>

        {/* 3. UNDER THE HOOD */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 space-y-10" id="sj-capabilities">
          <Reveal className="text-center max-w-3xl mx-auto space-y-3">
            <span className="sj-eb">Under The Hood</span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">Everything Happening Inside Elister.ai</h2>
            <p className="text-slate-600 text-base sm:text-lg">A comprehensive, autonomous operating system built specifically to eliminate tedious reseller manual labor.</p>
          </Reveal>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {[
              { Icon: Layers, iconBg: 'bg-[#E9E8F8] text-[#4a73c2]', title: 'Master Cross-Listing Hub', desc: 'Maintain one single master catalog. Edit title, photos, price, or description once, and push updates to multiple linked stores instantly.', items: ['Unified Master SKU management', 'Multi-marketplace status tracking', '1-Click bulk publishing'] },
              { Icon: Shield, iconBg: 'bg-emerald-50 text-emerald-600', title: 'Instant Auto-Delisting', desc: 'Never cancel an order or get penalized for out-of-stock items again. The second an item sells anywhere, it is automatically removed elsewhere.', items: ['Sub-60 second sold detection', 'Zero double-selling guarantee', 'Audit logs & auto-delist history'] },
              { Icon: Sparkles, iconBg: 'bg-violet-50 text-violet-600', title: 'Vision AI Generator', desc: 'Upload photos and let AI analyze the product visually. Automatically fills brand, model, specifics, item condition, and SEO-friendly titles.', items: ['Multimodal vision analysis', 'Marketplace category auto-matcher', 'Competitive market pricing estimate'] },
              { Icon: RefreshCw, iconBg: 'bg-blue-50 text-blue-600', title: '30-Min Automated Sync', desc: 'Hands-free background cron workers run every 30 minutes, keeping your master inventory perfectly balanced across all connected accounts.', items: ['Automated scheduled syncs', 'Smart duplicate detection & merge', 'Real-time status re-verification'] },
              { Icon: Sliders, iconBg: 'bg-amber-50 text-amber-600', title: 'Smart Rules & Fee Adjuster', desc: 'Set automated business formulas: automatically add +15% on high-fee platforms, round up prices to .99, or auto-apply shipping policies.', items: ['Channel-specific pricing markups', 'Automated shipping & return rules', 'Smart inventory thresholds'] },
              { Icon: Laptop, iconBg: 'bg-pink-50 text-pink-600', title: 'Browser Extension Importer', desc: 'Import active listings directly from your browser with our companion extension. Scrapes photos, specs, and details in one click.', items: ['1-Click web listing scraper', 'Instant import to Master Catalog', 'Fast draft creation'] }
            ].map(({ Icon, iconBg, title, desc, items }) => (
              <Reveal key={title} className="bg-white p-7 rounded-2xl border border-slate-200/90 shadow-sm hover:shadow-md transition-all">
                <div className={`w-12 h-12 rounded-xl flex items-center justify-center mb-5 ${iconBg}`}><Icon className="w-6 h-6" /></div>
                <h3 className="text-xl font-bold text-slate-900 mb-2">{title}</h3>
                <p className="text-sm text-slate-600 leading-relaxed mb-4">{desc}</p>
                <ul className="text-xs text-slate-500 space-y-2">{items.map((it) => <li key={it}>&#10003; {it}</li>)}</ul>
              </Reveal>
            ))}
          </div>
        </section>

        {/* 4. COMPARISON */}
        <section className="py-16 rounded-3xl max-w-7xl mx-auto px-6 sm:px-10 lg:px-12 border border-[#8DB9F0]/15" style={{ background: 'linear-gradient(135deg,#F0F4FC 0%,#E9E8F8 100%)' }}>
          <Reveal className="text-center max-w-3xl mx-auto space-y-3 mb-12">
            <span className="sj-eb" style={{ background: '#fff' }}>Why Resellers Switch</span>
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900">Stop Wasting 20+ Hours Every Week</h2>
            <p className="text-slate-600 text-base sm:text-lg">See how Elister transforms the chaotic manual reselling grind into a streamlined autopilot machine.</p>
          </Reveal>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <Reveal className="bg-white p-6 sm:p-8 rounded-2xl border border-rose-200 space-y-4 shadow-sm">
              <div className="flex items-center space-x-2 text-rose-500 font-bold text-lg"><AlertTriangle className="w-5 h-5" /><span>The Old Manual Way</span></div>
              <ul className="space-y-3 text-sm text-slate-600">
                {[
                  'Copy-pasting titles, images, and descriptions into 4 different apps manually.',
                  "Constant fear of double-selling when an item sells while you're asleep or away.",
                  'Account penalties and defects due to out-of-stock order cancellations.',
                  'Writing item descriptions and looking up category codes for 15 minutes per item.'
                ].map((t) => (
                  <li key={t} className="flex items-start gap-2.5"><span className="text-rose-500 font-bold">&#10005;</span><span>{t}</span></li>
                ))}
              </ul>
            </Reveal>
            <Reveal className="bg-white p-6 sm:p-8 rounded-2xl border border-[#8DB9F0]/40 space-y-4 shadow-lg shadow-[#8DB9F0]/15">
              <div className="flex items-center space-x-2 text-emerald-600 font-bold text-lg"><CheckCircle2 className="w-5 h-5" /><span>The Elister.ai Autopilot Way</span></div>
              <ul className="space-y-3 text-sm text-slate-700">
                {[
                  'Create once in Master Catalog and cross-list to all 6 marketplaces with 1 click.',
                  '24/7 background Sold Tracker auto-delists across all stores in under 60 seconds.',
                  'Protect seller metrics and maintain 100% Top-Rated status effortlessly.',
                  'Vision AI creates professional, keyword-stuffed listings from photos in 1.2s.'
                ].map((t) => (
                  <li key={t} className="flex items-start gap-2.5"><span className="text-emerald-600 font-bold">&#10003;</span><span>{t}</span></li>
                ))}
              </ul>
            </Reveal>
          </div>
        </section>

        {/* 5. STATS */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 text-center">
            <Reveal className="p-7 rounded-2xl text-white shadow-lg shadow-[#8DB9F0]/20" style={{ background: 'linear-gradient(145deg,#4a73c2,#6f94d4)' }}>
              <div className="text-3xl sm:text-4xl font-extrabold mb-1">100k+</div><div className="text-xs sm:text-sm font-semibold text-white/80">Listings Synced</div>
            </Reveal>
            <Reveal className="p-7 rounded-2xl bg-white border border-slate-100 shadow-sm">
              <div className="text-3xl sm:text-4xl font-extrabold text-[#4a73c2] mb-1">&lt;60s</div><div className="text-xs sm:text-sm font-semibold text-slate-600">Auto-Delist Speed</div>
            </Reveal>
            <Reveal className="p-7 rounded-2xl bg-white border border-slate-100 shadow-sm">
              <div className="text-3xl sm:text-4xl font-extrabold text-[#4a73c2] mb-1">99.9%</div><div className="text-xs sm:text-sm font-semibold text-slate-600">Double-Sale Prevention</div>
            </Reveal>
            <Reveal className="p-7 rounded-2xl text-white shadow-lg shadow-[#8DB9F0]/20" style={{ background: 'linear-gradient(145deg,#4a73c2,#6f94d4)' }}>
              <div className="text-3xl sm:text-4xl font-extrabold mb-1">10x</div><div className="text-xs sm:text-sm font-semibold text-white/80">Faster Listing Workflow</div>
            </Reveal>
          </div>
        </section>

        {/* 6. HOW IT WORKS */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12 pb-16" id="sj-tools">
          <Reveal className="text-center max-w-2xl mx-auto space-y-3">
            <span className="sj-eb">Quick Setup</span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">How Elister Works in 3 Steps</h2>
            <p className="text-slate-600 text-base">Get your stores connected and automated in less than two minutes.</p>
          </Reveal>
          <div className="relative grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="hidden md:block absolute top-[2.1rem] left-[16.6%] right-[16.6%] h-px bg-gradient-to-r from-[#4a73c2] via-[#8DB9F0] to-[#4a73c2] opacity-40 -z-0" />
            {[
              { n: '01', title: 'Connect Your Accounts', desc: 'Authorize your eBay store and connect your reselling accounts in one secure click via official OAuth.' },
              { n: '02', title: 'Import & Generate with AI', desc: 'Import existing listings or snap new photos. Vision AI formats titles, item specifics, and descriptions automatically.' },
              { n: '03', title: 'Sit Back & Sell', desc: 'Elister synchronizes stock every 30 minutes and auto-delists items across all other platforms the instant they sell.' }
            ].map((s) => (
              <Reveal key={s.n} className="bg-white p-7 rounded-2xl border border-slate-200/90 shadow-sm relative z-10">
                <div className="w-12 h-12 rounded-2xl text-white text-base font-extrabold flex items-center justify-center mb-4 shadow-md" style={{ background: 'linear-gradient(135deg,#4a73c2,#8DB9F0)' }}>{s.n}</div>
                <h3 className="text-lg font-bold text-slate-900 mb-2">{s.title}</h3>
                <p className="text-sm text-slate-600 leading-relaxed">{s.desc}</p>
              </Reveal>
            ))}
          </div>
        </section>

        {/* PRICING */}
        <section className="sj-wrap" id="sj-pricing">
          <div className="sj-hd">
            <span className="sj-eb">Pricing</span>
            <h2>Pick the plan that fits <span className="sj-gt">your volume.</span></h2>
            <p className="sj-lead">Every plan includes AI listing creation, cross-listing and delisting. Start with a free trial of 10 AI listings, no credit card required.</p>
            <div>
              <div className="sj-sw" role="group" aria-label="Billing period">
                <button type="button" aria-pressed={!billingYearly} onClick={() => setBillingYearly(false)}>Monthly</button>
                <button type="button" aria-pressed={billingYearly} onClick={() => setBillingYearly(true)}>Yearly<em>SAVE 5%</em></button>
              </div>
            </div>
            <div className="sj-who" role="group" aria-label="Find your plan">
              <span>Select your profile to find your plan</span>
              {['Small reseller / side hustler', 'Growing store / full-time reseller', 'Agency / high-volume business'].map((label, i) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={personaIdx === i}
                  onClick={() => setPersonaIdx((prev) => (prev === i ? null : i))}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="sj-plans">
            {[
              { name: 'BASIC', m: 79, y: 75, rec: false, forTags: ['Small resellers', 'Beginners', 'Side hustlers'], credits: '500 AI listing credits/month', features: ['AI-powered listing creation', 'Image-based product recognition', 'SEO-optimized titles and descriptions', 'Smart category and item specifics', 'Cross-listing and delisting', 'Listing dashboard and management', 'Basic inventory tracking', 'eBay integration', 'Standard support'] },
              { name: 'PRO', m: 149, y: 141, rec: true, forTags: ['Growing stores', 'Full-time resellers', 'Multi-account sellers'], credits: '3,000 AI listing credits/month', features: ['Everything in Basic', 'Advanced AI listing optimization', 'Bulk listing creation', 'Multi-marketplace management', 'Cross-listing and delisting', 'Inventory synchronization', 'Smart pricing recommendations', 'Automated listing workflows', 'Advanced inventory management', 'Priority support'] },
              { name: 'ENTERPRISE', m: 349, y: 331, rec: false, forTags: ['Agencies', 'Large teams', 'High-volume businesses'], credits: '10,000 AI listing credits/month', features: ['Everything in Pro', 'Advanced multi-store management', 'Bulk cross-listing and delisting', 'Advanced inventory synchronization', 'Custom automation workflows', 'Advanced pricing intelligence', 'Business performance insights', 'AI-powered business assistance', 'Dedicated account support'] }
            ].map((plan, i) => (
              <Reveal
                key={plan.name}
                className={`sj-card sj-plan ${plan.rec ? 'sj-rec' : ''} ${personaIdx === i ? 'sj-pick' : ''}`}
              >
                {plan.rec && <div className="sj-badge">RECOMMENDED</div>}
                <h3>{plan.name}</h3>
                <div className="sj-price">$<b>{billingYearly ? plan.y : plan.m}</b><small>/mo</small></div>
                <div className="sj-for">{plan.forTags.map((t) => <span key={t}>{t}</span>)}</div>
                <div className="sj-lab">KEY FEATURES</div>
                <ul>
                  <li><b>{plan.credits}</b></li>
                  {plan.features.map((f) => <li key={f}>{f}</li>)}
                </ul>
                <Link className="sj-btn" to="/register">Get started &rarr;</Link>
              </Reveal>
            ))}
          </div>
          <p className="sj-note">Prices in US dollars, as listed on elister.ai. The free trial includes 10 AI listings and full auto-delist protection.</p>
        </section>

        {/* 7. TESTIMONIALS */}
        <section className="relative py-20" style={{ background: 'linear-gradient(180deg,#FFFFFF 0%,#F0F4FC 45%,#E9E8F8 100%)' }} id="sj-reviews">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <Reveal className="text-center max-w-2xl mx-auto space-y-3">
              <span className="sj-eb" style={{ background: '#fff' }}>Loved By Resellers</span>
              <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">Sellers Are Getting Hours Back Every Week</h2>
            </Reveal>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {TESTIMONIALS.map((t) => (
                <Reveal key={t.initials} className="bg-white rounded-2xl p-6 shadow-sm border border-[#8DB9F0]/15 flex flex-col gap-4">
                  <div className="flex items-center justify-between"><div className="flex gap-0.5">&#9733;&#9733;&#9733;&#9733;&#9733;</div><Quote className="w-5 h-5 text-[#E9E8F8]" /></div>
                  <p className="text-sm text-slate-600 leading-relaxed flex-1">&quot;{t.quote}&quot;</p>
                  <div className="flex items-center gap-3 pt-3 border-t border-slate-100">
                    <div className="w-9 h-9 rounded-full bg-[#E9E8F8] text-[#4a73c2] flex items-center justify-center text-xs font-bold shrink-0">{t.initials}</div>
                    <div><p className="text-sm font-bold text-slate-900 truncate">{t.name}</p><p className="text-xs text-slate-400 truncate">{t.role}</p></div>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* 8. FAQ */}
        <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16" id="sj-faq">
          <Reveal className="text-center max-w-2xl mx-auto space-y-3 mb-10">
            <span className="sj-eb">FAQ</span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">Frequently Asked Questions</h2>
          </Reveal>
          <div className="space-y-3">
            {FAQS.map((f, i) => (
              <Reveal key={f.q} className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
                <button
                  type="button"
                  className="w-full flex items-center justify-between gap-4 text-left px-5 sm:px-6 py-4 sm:py-5"
                  onClick={() => setFaqOpen((prev) => (prev === i ? null : i))}
                >
                  <span className="text-sm sm:text-base font-bold text-slate-900">{f.q}</span>
                  <ChevronDown className="w-5 h-5 text-[#4a73c2] shrink-0 transition-transform" style={{ transform: faqOpen === i ? 'rotate(180deg)' : 'none' }} />
                </button>
                <div className="sj-faq2-a" style={{ maxHeight: faqOpen === i ? '400px' : '0px' }}>
                  <p className="px-5 sm:px-6 pb-4 sm:pb-5 text-sm text-slate-600 leading-relaxed">{f.a}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        {/* 9. PRE-FOOTER CTA */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-12" id="sj-fin">
          <Reveal className="relative rounded-3xl overflow-hidden bg-gradient-to-br from-[#1e3a6e] via-[#16284f] to-slate-950 text-white p-8 sm:p-12 lg:p-16 shadow-2xl border border-[#4a73c2]/30 text-center space-y-6">
            <div className="max-w-3xl mx-auto space-y-4">
              <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight">Ready to Scale Your Reselling Business on Autopilot?</h2>
              <p className="text-base sm:text-lg text-[#BFD9F7] max-w-2xl mx-auto">Join hundreds of high-volume sellers saving 20+ hours a week. Start your 14-day free trial today.</p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-2">
              <Link to="/register" className="w-full sm:w-auto inline-flex items-center justify-center px-8 py-4 rounded-xl text-base font-bold text-[#1e3a6e] bg-white hover:bg-[#E9E8F8] shadow-lg hover:shadow-white/20 transform hover:-translate-y-0.5 transition-all duration-200">
                <span>Get Started Free</span><ArrowRight className="w-5 h-5 ml-2 text-[#1e3a6e]" />
              </Link>
              <Link to="/login" className="w-full sm:w-auto inline-flex items-center justify-center px-8 py-4 rounded-xl text-base font-semibold text-white bg-white/10 hover:bg-white/20 border border-[#8DB9F0]/30 transition-all duration-200">
                <span>Sign In to Dashboard</span>
              </Link>
            </div>
            <p className="text-xs text-[#BFD9F7]/80 pt-2">Free trial includes 10 AI listings &amp; full auto-delist protection. No credit card required.</p>
          </Reveal>
        </section>

      </main>

      <footer className="bg-white border-t border-slate-100 pt-16 pb-8 relative z-[5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-12 mb-12">
            <div className="col-span-1 space-y-6">
              <Link to="/" className="flex items-center"><img src="/logo.png" alt="elister.ai" className="h-8 w-auto object-contain" /></Link>
              <p className="text-slate-500 text-sm leading-relaxed">Automating eBay listings for modern sellers. Scale your business with our AI-powered platform.</p>
              <div className="flex space-x-3">
                <span className="w-9 h-9 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-center text-slate-400"><Globe className="w-4 h-4" /></span>
                <span className="w-9 h-9 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-center text-slate-400"><ShieldCheck className="w-4 h-4" /></span>
                <span className="w-9 h-9 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-center text-slate-400"><Clock className="w-4 h-4" /></span>
              </div>
            </div>
            <div>
              <h4 className="font-bold text-slate-900 mb-6 text-sm tracking-tight">Product</h4>
              <ul className="space-y-3.5 text-sm text-slate-500 font-medium">
                <li><a href="#sj-what" data-sj-nav className="hover:text-indigo-600 transition-colors">Features</a></li>
                <li><a href="#sj-pricing" data-sj-nav className="hover:text-indigo-600 transition-colors">Pricing</a></li>
                <li><a href="#sj-capabilities" data-sj-nav className="hover:text-indigo-600 transition-colors">Rule Engine</a></li>
                <li><Link to="/register" className="hover:text-indigo-600 transition-colors">Free Trial</Link></li>
              </ul>
            </div>
            <div>
              <h4 className="font-bold text-slate-900 mb-6 text-sm tracking-tight">Company</h4>
              <ul className="space-y-3.5 text-sm text-slate-500 font-medium">
                <li><Link to="/privacy-policy" className="hover:text-indigo-600 transition-colors">Privacy Policy</Link></li>
                <li><Link to="/terms-conditions" className="hover:text-indigo-600 transition-colors">Terms of Service</Link></li>
                <li><Link to="/refund-policy" className="hover:text-indigo-600 transition-colors">Refund Policy</Link></li>
                <li><Link to="/shipping-policy" className="hover:text-indigo-600 transition-colors">Shipping &amp; Delivery Policy</Link></li>
              </ul>
            </div>
            <div>
              <h4 className="font-bold text-slate-900 mb-6 text-sm tracking-tight">Contact</h4>
              <ul className="space-y-3.5 text-sm text-slate-500 font-medium">
                <li><a href="mailto:support@elister.ai" className="flex items-center gap-2 hover:text-indigo-600 transition-colors"><Mail className="w-3.5 h-3.5 text-slate-400" /> support@elister.ai</a></li>
                <li className="text-xs text-slate-400 italic">Response within 24 hours</li>
              </ul>
            </div>
          </div>
          <div className="pt-8 border-t border-slate-100 flex flex-col md:flex-row justify-between items-center text-xs text-slate-400 gap-4">
            <p>&copy; 2026 <Link to="/" className="hover:text-indigo-600 transition-colors">Elister.ai</Link> By Kreatelist Infotech Private Limited. All rights reserved.</p>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default Home;
