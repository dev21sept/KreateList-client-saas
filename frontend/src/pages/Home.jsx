import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Lenis from 'lenis';
import { useReducedMotion } from '../hooks/useReducedMotion';
import './Home.filmScroll.css';

// ============ Film chapters: ported 1:1 from the "eLister AI immersive site" build ============
const DUR = 52;
const START = [0, 3.63, 6.1, 15.1, 21.1, 29.1, 39.6, 46.5, DUR];
const VH = [150, 300, 240, 180, 220, 250, 190, 130];
const NAMES = ['Find it', 'Snap it', 'AI listing', 'Review', 'Cross-list', 'Dashboard', 'The sale', 'eLister AI'];
const TOT = VH.reduce((a, b) => a + b, 0);
const CUM = VH.reduce((acc, v) => { acc.push(acc[acc.length - 1] + v / TOT); return acc; }, [0]);

const clampN = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const P = (t, a, b) => clampN((t - a) / (b - a));
const fadeP = (t, a, b, c, d) => Math.min(P(t, a, b), 1 - P(t, c, d));
const timeAt = (p) => {
  let i = 0;
  while (i < 7 && p > CUM[i + 1]) i++;
  return START[i] + (START[i + 1] - START[i]) * P(p, CUM[i], CUM[i + 1]);
};

// Three films, one timeline: 16:9 full HD (with a small preview first) for wide desktop
// windows, a lighter 16:9 for phones held sideways, and the 9:16 film whenever the window is
// portrait. Turning the phone swaps films on the same frame.
const FILE = { p: '/film_p.mp4', hd: '/film.mp4', m: '/film_m.mp4', v: '/film_v.mp4' };
const EST = { p: 4.2e6, hd: 28.3e6, m: 10e6, v: 8e6 };

const Reveal = ({ children, className = '', style: styleProp, as: Tag = 'div', ...rest }) => {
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

const RevealHead = ({ children, className = '' }) => {
  const ref = useRef(null);
  const [shown, setShown] = useState(false);
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    if (reduceMotion) { setShown(true); return; }
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) { setShown(true); io.disconnect(); }
    }, { threshold: 0.1 });
    io.observe(el);
    return () => io.disconnect();
  }, [reduceMotion]);
  return (
    <div
      ref={ref}
      className={className}
      style={{
        opacity: shown ? 1 : 0,
        transform: shown ? 'none' : 'translateY(34px)',
        transition: reduceMotion ? 'none' : 'opacity .8s ease, transform .8s ease'
      }}
    >
      {children}
    </div>
  );
};

const Home = () => {
  const reduceMotion = useReducedMotion();

  const rootRef = useRef(null);
  const stageRef = useRef(null);
  const trackRef = useRef(null);
  const barRef = useRef(null);
  const loadRef = useRef(null);
  const railWrapRef = useRef(null);
  const nextRef = useRef(null);
  const tapRef = useRef(null);
  const turnRef = useRef(null);
  const plogoRef = useRef(null);
  const introRefs = useRef([null, null, null]);
  const expRefs = useRef([null, null, null, null, null]);
  const chipRefs = useRef([null, null, null, null]);
  const colSpanRefs = useRef({});
  const cueRef = useRef(null);
  const scrimRef = useRef(null);
  const veilRef = useRef(null);

  const [billingYearly, setBillingYearly] = useState(false);
  const [personaIdx, setPersonaIdx] = useState(null);
  const [vol, setVol] = useState(200);
  const [liteSnapCount, setLiteSnapCount] = useState(0); // 0 = not in lite mode

  useEffect(() => {
    document.body.classList.add('sj-page');
    return () => document.body.classList.remove('sj-page');
  }, []);

  const colSpanRef = (a, side, k) => (el) => {
    if (el) colSpanRefs.current[`${a}|${side}|${k}`] = el;
  };

  useEffect(() => {
    const root = rootRef.current;
    const stage = stageRef.current;
    if (!root || !stage) return undefined;

    const coarse = matchMedia('(pointer:coarse)').matches;
    const lite = coarse || window.innerWidth <= 860;
    root.classList.toggle('sj-lite', lite);
    root.classList.toggle('sj-coarse', coarse);
    if (lite) setLiteSnapCount(8);

    const still = reduceMotion;

    // The video stage is managed entirely outside React (videos get created/swapped/removed by
    // the adaptive loader below), so it must never be part of React's own virtual DOM - if it
    // were, any unrelated re-render elsewhere on the page (FAQ, pricing, platform switch) would
    // make React's reconciler wipe out whatever video element this code had appended.
    stage.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.id = 'sj-bg';
    canvas.width = 64;
    canvas.height = 36;
    stage.appendChild(canvas);
    let video = document.createElement('video');
    video.className = 'sj-film';
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.preload = 'auto';
    stage.appendChild(video);

    const bx = canvas.getContext('2d');
    let ready = false;
    let portrait = false;
    let PL = { hh: 0, Hs: window.innerHeight, fh: window.innerWidth * 16 / 9, bt: 60, sf: 1, logo: false };

    let lenis = null;
    if (!still && !lite) lenis = new Lenis({ lerp: 0.08, smoothWheel: true });

    let lastW = 0;
    let VHPX = window.innerHeight / 100;
    const setVh = () => {
      if (window.innerWidth === lastW) return;
      lastW = window.innerWidth;
      VHPX = window.innerHeight / 100;
      root.style.setProperty('--vh', VHPX + 'px');
      const tr = trackRef.current;
      if (!tr) return;
      if (lite) {
        tr.style.height = '';
      } else {
        tr.style.height = (TOT + 100) * VHPX + 'px';
      }
    };
    setVh();
    window.addEventListener('resize', setVh);

    const blobs = {};
    let curKey = '';
    let loadSeq = 0;
    const fetchBlob = async (src, est, onp) => {
      const r = await fetch(src);
      if (!r.ok) throw new Error('film fetch failed');
      const len = +r.headers.get('content-length') || est;
      const rd = r.body.getReader();
      const parts = [];
      let got = 0;
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        onp(Math.min(99, Math.round((got / len) * 100)));
      }
      return URL.createObjectURL(new Blob(parts, { type: 'video/mp4' }));
    };
    const getBlob = (k, label) => blobs[k] || (blobs[k] = fetchBlob(FILE[k], EST[k], (p) => {
      if (loadRef.current) loadRef.current.textContent = `${label} ${p}%`;
    }).catch(() => { blobs[k] = null; return FILE[k]; }));

    const showFilm = (k) => getBlob(k, 'Loading film').then((url) => new Promise((resolve) => {
      const nv = document.createElement('video');
      nv.muted = true;
      nv.playsInline = true;
      nv.setAttribute('playsinline', '');
      nv.setAttribute('muted', '');
      nv.preload = 'auto';
      nv.className = 'sj-film';
      nv.style.visibility = 'hidden';
      video.after(nv);
      nv.src = url;
      nv.addEventListener('loadeddata', () => {
        nv.addEventListener('seeked', () => {
          nv.style.cssText = video.style.cssText;
          nv.style.visibility = 'visible';
          const old = video;
          video = nv;
          curKey = k;
          ready = true;
          cur = -1;
          setTimeout(() => old.remove(), 120);
          resolve();
        }, { once: true });
        nv.currentTime = Math.max(0.02, head);
      }, { once: true });
      nv.load();
    }));

    async function loadFilm() {
      const k = portrait ? 'v' : (lite ? 'm' : 'hd');
      if (k === curKey && !loadSeq) return;
      const seq = ++loadSeq;
      if (loadRef.current) loadRef.current.style.opacity = 1;
      if (k === 'hd' && !blobs.hd) {
        if (curKey !== 'p') { await showFilm('p'); if (seq !== loadSeq) return; }
        if (loadRef.current) { loadRef.current.style.opacity = 0.6; loadRef.current.textContent = 'Sharpening to HD'; }
        await getBlob('hd', 'Sharpening to HD');
        if (seq !== loadSeq) return;
      }
      if (k !== curKey) await showFilm(k);
      if (seq === loadSeq) { if (loadRef.current) loadRef.current.style.opacity = 0; loadSeq = 0; }
    }

    const trackLen = () => (trackRef.current?.offsetHeight || 0) - VHPX * 100;
    const go = (y) => (lenis ? lenis.scrollTo(y, { duration: 1.5 }) : window.scrollTo({ top: y, behavior: 'smooth' }));

    let blocked = false;
    const play = () => {
      const p = video.play();
      if (p && p.catch) p.then(() => { blocked = false; tapRef.current?.classList.remove('sj-on'); }).catch(() => { blocked = true; tapRef.current?.classList.add('sj-on'); });
    };
    const touchUnlock = () => {
      if (lite) { if (blocked) play(); return; }
      const p = video.play();
      if (p && p.then) p.then(() => video.pause()).catch(() => {});
    };
    window.addEventListener('touchstart', touchUnlock, { once: true, passive: true });

    const railButtons = railWrapRef.current ? [...railWrapRef.current.querySelectorAll('button[data-rail]')] : [];
    railButtons.forEach((b, i) => {
      b.addEventListener('click', () => go((lite ? i * VHPX * 100 : (i === 7 ? 0.995 : CUM[i] + (i ? 0.012 : 0)) * trackLen())));
    });

    const navLinks = [...root.querySelectorAll('[data-sj-nav]')];
    const navHandlers = navLinks.map((a) => {
      const handler = (e) => {
        e.preventDefault();
        const id = a.getAttribute('href');
        if (id === '#sj-story') { go(0); return; }
        const targetEl = document.querySelector(id);
        go(targetEl ? targetEl.getBoundingClientRect().top + window.scrollY - 40 : 0);
      };
      a.addEventListener('click', handler);
      return { a, handler };
    });

    const secIds = ['sj-story', 'sj-what', 'sj-markets', 'sj-pricing', 'sj-faq'];
    const sectionEls = secIds.map((id) => document.getElementById(id));
    const markNav = () => {
      let k = 0;
      sectionEls.forEach((s, i) => { if (s && s.getBoundingClientRect().top < window.innerHeight * 0.4) k = i; });
      navLinks.forEach((a, i) => (i === k ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
    };
    window.addEventListener('scroll', markNav, { passive: true });
    markNav();

    const colEls = Object.keys(colSpanRefs.current)
      .map((key) => ({ key, el: colSpanRefs.current[key] }))
      .filter((x) => x.el);
    colEls.forEach(({ key, el }) => {
      const [a, side, k] = key.split('|');
      el.style.setProperty('--k', +k + (side === 'r' ? 3 : 0));
    });

    let mx = 0, my = 0, tx = 0, ty = 0;
    const pointerMove = (e) => { tx = (e.clientX / window.innerWidth) * 2 - 1; ty = (e.clientY / window.innerHeight) * 2 - 1; };
    if (!coarse && !still) window.addEventListener('pointermove', pointerMove, { passive: true });

    let lastCh = -1;
    const on = (el, v) => { if (!el) return; if (el._on !== v) { el._on = v; el.classList.toggle('sj-on', v); } };
    const inside = (t, a, b) => t >= a && t < b;

    function resize() {
      const was = portrait;
      portrait = window.innerWidth / window.innerHeight < 1;
      root.classList.toggle('sj-portrait', portrait);
      const hh = root.querySelector('.sj-top')?.offsetHeight || 0;
      const W = window.innerWidth, Hs = window.innerHeight - hh, fh = W * 16 / 9, bh = fh * 0.3219;
      const av = Hs - bh;
      const bt = Math.round(av < 280 ? Math.max(10, av * 0.12) : Math.min(av * 0.34, 170));
      PL = { hh, Hs, fh, bt, sf: Math.max(1, Hs / fh), logo: bt >= 76 };
      root.style.setProperty('--vt', hh + bt + 'px');
      root.style.setProperty('--vb', hh + bt + bh + 'px');
      if (plogoRef.current) {
        plogoRef.current.style.top = hh + 'px';
        plogoRef.current.style.height = bt + 'px';
        if (plogoRef.current.firstChild) plogoRef.current.firstChild.style.height = Math.max(40, Math.min(bt - 22, 96)) + 'px';
      }
      if (was !== portrait || !curKey) loadFilm();
    }
    window.addEventListener('resize', resize);
    resize();

    let head = 0, prev = performance.now(), cur = -1, bgN = 0;

    function overlays(t, past) {
      const ch = START.slice(0, 8).reduce((c, s, i) => (t >= s - 0.05 ? i : c), 0);
      const gone = past > 0.12;
      if (ch !== lastCh) { lastCh = ch; railButtons.forEach((b, i) => b.classList.toggle('sj-on', i === ch)); }

      colEls.forEach(({ key, el }) => {
        const [aStr] = key.split('|');
        const a = +aStr;
        on(el.closest('.sj-col') || el.parentElement, inside(t, START[a] + (a ? 0.18 : 1.0), START[a + 1] - 0.3));
      });

      on(introRefs.current[0], t < 0.75);
      on(introRefs.current[1], inside(t, 1.0, START[1] - 0.3));
      on(introRefs.current[2], inside(t, START[1] + 0.18, START[2] - 0.3));
      chipRefs.current.forEach((c, k) => on(c, inside(t, START[1] + 0.5 + k * 0.42, START[2] - 0.3)));
      on(cueRef.current, t < 0.25);
      on(scrimRef.current, t < START[2] - (portrait ? 0.03 : 0.2));
      expRefs.current.forEach((c, idx) => { const i = idx + 2; on(c, inside(t, START[i] + 0.3, START[i + 1] - 0.3)); });
      on(document.getElementById('sj-end'), t > DUR - 2.4 && !gone);
      if (plogoRef.current) plogoRef.current.classList.toggle('sj-on', portrait && PL.logo && !gone && t >= START[2] - 0.02 && t < START[7]);
      root.classList.toggle('sj-infilm', !gone);
      if (turnRef.current) turnRef.current.style.opacity = gone ? 0 : 1;
      if (railWrapRef.current) railWrapRef.current.classList.toggle('sj-hide', gone);

      const f = portrait ? 0 : Math.min(P(t, START[2] - 0.35, START[2] + 0.35), 1 - P(t, START[7] - 0.4, START[7] + 0.5));
      const ui = t >= START[2] - 0.02;
      video.style.clipPath = portrait && ui ? 'inset(28.98% 0 38.83% 0)' : 'none';
      if (portrait) {
        video.style.transform = ui
          ? `translate3d(0,${(PL.bt - PL.fh * 0.2898).toFixed(1)}px,0)`
          : `translate3d(0,${((PL.Hs - PL.fh * PL.sf) / 2).toFixed(1)}px,0) scale(${PL.sf.toFixed(4)})`;
      } else {
        video.style.transform = `perspective(1800px) translate3d(0,${(-4.2 * f).toFixed(2)}%,0) rotateY(${(mx * 2.4 * f).toFixed(3)}deg) rotateX(${(-my * 1.6 * f).toFixed(3)}deg) scale(${(1 - 0.13 * f).toFixed(4)})`;
      }
      video.style.borderRadius = 22 * f + 'px';
      if (!portrait) video.style.boxShadow = f > 0.02 ? `0 0 0 1.5px rgba(160,150,255,${0.55 * f}),0 40px 120px rgba(60,40,255,${0.5 * f})` : 'none';
      if (veilRef.current) veilRef.current.style.opacity = P(past, 0.05, 0.75) * (coarse ? 0.93 : 0.86);
      if (!coarse) video.style.filter = past > 0.05 ? `blur(${P(past, 0.05, 0.75) * 10}px)` : '';
      if (barRef.current) {
        const docH = document.documentElement.scrollHeight - window.innerHeight;
        barRef.current.style.transform = `scaleX(${clampN(window.scrollY / Math.max(1, docH))})`;
      }
    }

    let rafId = null;
    let destroyed = false;
    function tick(now) {
      if (destroyed) return;
      const dt = Math.min((now - prev) / 1000, 0.05);
      prev = now;
      if (lenis) lenis.raf(now);

      if (lite) {
        const H = VHPX * 100;
        const ch = clampN(Math.round(window.scrollY / H), 0, 7);
        const past = Math.max(0, (window.scrollY - 7 * H) / H);
        const endT = (ch === 7 ? DUR : START[ch + 1]) - 0.07;
        if (ready) {
          if (ch !== cur) { cur = ch; video.currentTime = START[ch] + 0.03; if (past < 0.5) play(); }
          if (!video.paused && (video.currentTime >= endT || past > 0.5)) video.pause();
          bgN += 1;
          if (bgN % 10 === 0) { try { bx.drawImage(video, 0, 0, 64, 36); } catch (e) { /* not enough data yet */ } }
        }
        const vt = ready ? video.currentTime : START[ch];
        head = clampN(vt, START[ch] + 0.03, (ch === 7 ? DUR : START[ch + 1]) - 0.36);
        overlays(head, past);
        if (nextRef.current) {
          nextRef.current.classList.toggle('sj-on', past < 0.15);
          const label = nextRef.current.querySelector('span');
          if (label) label.textContent = ch < 7 ? 'Next step' : 'Features & pricing';
          nextRef.current.dataset.to = ch + 1;
        }
        rafId = requestAnimationFrame(tick);
        return;
      }

      mx += (tx - mx) * 0.06;
      my += (ty - my) * 0.06;
      const L = trackLen();
      const target = timeAt(clampN(window.scrollY / Math.max(1, L))) * (DUR - 0.05) / DUR;
      const past = Math.max(0, (window.scrollY - L) / window.innerHeight);
      head += (target - head) * (still ? 1 : 1 - Math.exp(-dt * 9));
      if (Math.abs(target - head) < 0.004) head = target;
      if (ready && !video.seeking && Math.abs(video.currentTime - head) > 0.02) video.currentTime = head;
      if (ready) { try { bx.drawImage(video, 0, 0, 64, 36); } catch (e) { /* not enough data yet */ } }
      overlays(head, past);
      rafId = requestAnimationFrame(tick);
    }

    video.addEventListener('loadeddata', function onFirstLoad() {
      ready = true;
    }, { once: true });
    loadFilm();
    rafId = requestAnimationFrame(tick);

    if (nextRef.current) nextRef.current.onclick = () => go((+(nextRef.current.dataset.to) || 1) * VHPX * 100);
    if (tapRef.current) tapRef.current.onclick = play;

    return () => {
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (lenis) lenis.destroy();
      window.removeEventListener('resize', setVh);
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', markNav);
      window.removeEventListener('touchstart', touchUnlock);
      if (!coarse && !still) window.removeEventListener('pointermove', pointerMove);
      navHandlers.forEach(({ a, handler }) => a.removeEventListener('click', handler));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduceMotion]);

  // Volume calculator: items/month -> hours by hand, and the plan with enough AI credits.
  const PLAN_TIERS = [['Basic', 500], ['Pro', 3000], ['Enterprise', 10000]];
  const calcHours = (vol * 15) / 60;
  const calcPlanIdx = vol <= 500 ? 0 : vol <= 3000 ? 1 : 2;

  return (
    <div ref={rootRef} className="sj-root">
      <div id="sj-stage" ref={stageRef} aria-hidden="true" />
      <div className="sj-shade" />
      <div id="sj-scrim" ref={scrimRef} />
      <div id="sj-veil" ref={veilRef} />

      <div className="sj-bar" ref={barRef} />
      <header className="sj-top">
        <Link className="sj-brand" to="/" aria-label="eLister AI">
          <img src="/mark_light.png" alt="" />
          <img src="/word_light.png" alt="elister.ai" />
        </Link>
        <nav aria-label="Sections">
          <a href="#sj-story" data-sj-nav>How it works</a>
          <a href="#sj-what" data-sj-nav>What you get</a>
          <a href="#sj-markets" data-sj-nav>Marketplaces</a>
          <a href="#sj-pricing" data-sj-nav>Pricing</a>
          <a href="#sj-faq" data-sj-nav>FAQ</a>
        </nav>
        <a className="sj-mlink" href="#sj-pricing" data-sj-nav>Pricing</a>
        <a className="sj-login" href="https://app.elister.ai/login" target="_blank" rel="noopener">Log in</a>
        <a className="sj-go" href="https://app.elister.ai/signup" target="_blank" rel="noopener">Get started free</a>
      </header>

      {/* ============ THE FILM: seven explained steps ============ */}
      <section id="sj-story" aria-label="How eLister works, in seven steps">
        <div id="sj-copy">
          <div className="sj-col sj-l" data-a="0">
            {['F', 'I', 'N', 'D'].map((ch, k) => <span key={k} ref={colSpanRef(0, 'l', k)}>{ch}</span>)}
          </div>
          <div className="sj-col sj-r" data-a="0">
            {['I', 'T'].map((ch, k) => <span key={k} ref={colSpanRef(0, 'r', k)}>{ch}</span>)}
          </div>
          <div className="sj-col sj-l" data-a="1">
            {['S', 'N', 'A', 'P'].map((ch, k) => <span key={k} ref={colSpanRef(1, 'l', k)}>{ch}</span>)}
          </div>
          <div className="sj-col sj-r" data-a="1">
            {['I', 'T'].map((ch, k) => <span key={k} ref={colSpanRef(1, 'r', k)}>{ch}</span>)}
          </div>

          <div className="sj-intro sj-fx sj-on" data-i="0" ref={(el) => (introRefs.current[0] = el)}>
            <h1>You find it. Snap it. <b>Let AI sell it.</b></h1>
            <p>eLister lists your finds for you. Scroll to follow one jacket from the thrift rack to the sale.</p>
          </div>
          <div className="sj-intro sj-fx" data-i="1" ref={(el) => (introRefs.current[1] = el)}>
            <h1>Step 1. <b>Source it.</b></h1>
            <p>A Levi&apos;s Sherpa Trucker on the thrift rack. Sourcing is the one job eLister leaves to you.</p>
          </div>
          <div className="sj-intro sj-fx" data-i="2" ref={(el) => (introRefs.current[2] = el)}>
            <h1>Step 2. <b>Snap a few photos.</b></h1>
            <p>Front, collar, label. No typing: eLister&apos;s Vision AI works from the pictures.</p>
          </div>

          <div className="sj-chips" id="sj-chips">
            {['Front', 'Collar', 'Label', 'Details'].map((label, i) => (
              <i key={label} className="sj-fx" ref={(el) => (chipRefs.current[i] = el)}>{label}</i>
            ))}
          </div>

          <div className="sj-cue sj-fx sj-on" id="sj-cue" ref={cueRef}><i /><span>{liteSnapCount ? 'Swipe up' : 'Scroll'}</span></div>

          {[
            { c: 2, n: 'STEP 3 OF 7', b: 'AI writes the listing', s: 'Title, description, category, item specifics and a suggested price, written from your photos in seconds.' },
            { c: 3, n: 'STEP 4 OF 7', b: 'You stay in control', s: 'Fix anything, save it as a draft or publish. Nothing goes live until you approve it.' },
            { c: 4, n: 'STEP 5 OF 7', b: 'Cross-listed in one click', s: "The same item goes to every store you've connected, formatted for each marketplace." },
            { c: 5, n: 'STEP 6 OF 7', b: 'Your whole inventory in one place', s: 'Active listings per marketplace, drafts, scheduled and failed items, and your AI credits.' },
            { c: 6, n: 'STEP 7 OF 7', b: 'Sold once, delisted everywhere', s: 'The 24/7 Sold Tracker pulls the item from your other stores in under 60 seconds, so you never double-sell.' }
          ].map((exp, i) => (
            <div key={exp.n} className="sj-exp sj-fx" data-c={exp.c} ref={(el) => (expRefs.current[i] = el)}>
              <span className="sj-n">{exp.n}</span>
              <b>{exp.b}</b>
              <span>{exp.s}</span>
            </div>
          ))}

          <div id="sj-end" className="sj-fx">
            <a className="sj-btn" style={{ pointerEvents: 'auto', fontSize: 15, letterSpacing: '.14em', padding: '20px 36px' }} href="https://app.elister.ai/signup" target="_blank" rel="noopener">GET STARTED FREE</a>
            <small>Keep scrolling for features and pricing &darr;</small>
          </div>
        </div>
        <button type="button" id="sj-tap" className="sj-fx" ref={tapRef}>&#9654; Play this step</button>
        <button type="button" id="sj-next" className="sj-fx sj-on" data-to="1" ref={nextRef}><span>Next step</span> &darr;</button>
        <nav className="sj-rail" ref={railWrapRef} aria-label="Film chapters">
          {NAMES.map((n, i) => (
            <button key={n} type="button" data-rail aria-label={`Go to step ${i + 1}: ${n}`}>
              <span>{String(i + 1).padStart(2, '0')} {n}</span>
              <i />
            </button>
          ))}
        </nav>
        <div id="sj-track" ref={trackRef}>
          {liteSnapCount > 0 && Array.from({ length: liteSnapCount }).map((_, i) => <div key={i} className="sj-snap" />)}
        </div>
      </section>
      <div id="sj-load" ref={loadRef}>Loading film</div>
      <div id="sj-plogo" ref={plogoRef}><img src="/logo_dark.png" alt="" /></div>
      <a id="sj-vcta" href="#sj-pricing" data-sj-nav aria-label="Get started free" />
      <div id="sj-turn" ref={turnRef}>Turn your phone sideways for full screen</div>

      {/* ============ DETAILS: what eLister is, what you get, pricing ============ */}
      <main id="sj-more">
        <section className="sj-wrap" id="sj-what">
          <div className="sj-eb">Built for resellers</div>
          <h2>Less time listing. <span className="sj-gt">More time sourcing.</span></h2>
          <p className="sj-lead">eLister is your AI-powered reselling assistant. Its Adaptive AI learns how you list and writes new listings the way you would, in seconds with Vision AI. Cross-list across platforms, manage inventory from one dashboard, and auto-delist items the instant they sell.</p>
          <div className="sj-facts">
            <span>Free trial with 10 AI listings</span><span>No credit card required</span><span>24/7 sold protection</span><span>Set up in about 2 minutes</span>
          </div>
          <div className="sj-g5">
            <Reveal className="sj-card sj-tool sj-main">
              <div className="sj-ic"><svg viewBox="0 0 24 24"><path d="M12 3a4 4 0 00-4 4v1a4 4 0 00-3 6.500A3.500 3.500 0 008.500 21H12V3zM12 3a4 4 0 014 4v1a4 4 0 013 6.500A3.500 3.500 0 0115.500 21H12" /></svg></div>
              <h3>Adaptive AI that lists like you</h3>
              <p>eLister learns your listing pattern from the listings you write and edit, then creates every new listing the way you would yourself. Your buyers see your style, not a generic AI one.</p>
              <ul>
                <li>Picks up your title structure and keywords.</li>
                <li>Matches your tone and description layout.</li>
                <li>Gets closer to your style with every edit you make.</li>
              </ul>
            </Reveal>
            <Reveal className="sj-card">
              <div className="sj-ic"><svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="14" rx="3" /><circle cx="12" cy="13" r="3.5" /><path d="M8 6l1.5-2.5h5L16 6" /></svg></div>
              <h3>Vision AI listings</h3>
              <p>Upload photos and get a professional, keyword-rich listing: title, description, category and item specifics.</p>
            </Reveal>
            <Reveal className="sj-card">
              <div className="sj-ic"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="2.5" /><circle cx="4.5" cy="6" r="2" /><circle cx="19.5" cy="6" r="2" /><circle cx="4.5" cy="18" r="2" /><circle cx="19.5" cy="18" r="2" /><path d="M10 10.5L6 7.3M14 10.5l4-3.2M10 13.5l-4 3.2M14 13.5l4 3.2" /></svg></div>
              <h3>Cross-listing from one catalog</h3>
              <p>Create an item once in your Master Catalog, then cross-list it to your connected marketplaces with one click.</p>
            </Reveal>
            <Reveal className="sj-card">
              <div className="sj-ic"><svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" /><path d="M9 12l2 2 4-4" /></svg></div>
              <h3>Zero double-selling</h3>
              <p>When an item sells on any marketplace, the Sold Tracker detects it and delists it on all your other stores in under 60 seconds.</p>
            </Reveal>
            <Reveal className="sj-card">
              <div className="sj-ic"><svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 0114-5.3L20 9M20 4v5h-5M20 12a8 8 0 01-14 5.3L4 15M4 20v-5h5" /></svg></div>
              <h3>Continuous background sync</h3>
              <p>Inventory stays in step across your stores around the clock, including while you&apos;re asleep or out sourcing.</p>
            </Reveal>
            <Reveal className="sj-card">
              <div className="sj-ic"><svg viewBox="0 0 24 24"><path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-7" /></svg></div>
              <h3>Smart pricing rules</h3>
              <p>Pricing recommendations and rules help you price each item to sell, with smart fee calculation built in.</p>
            </Reveal>
          </div>
        </section>

        <section className="sj-wrap" id="sj-markets">
          <div className="sj-eb">Omnichannel marketplace hub</div>
          <h2>Connect every major <span className="sj-gt">marketplace.</span></h2>
          <p className="sj-lead">Manage your whole reselling business from one hub. eBay has full 2-way sync: automated inventory import, live listing publishing and real-time sold tracking.</p>
          <div className="sj-mk">
            <Reveal>eBay<small>Live &amp; active</small></Reveal>
            <Reveal>Poshmark<small>Live &amp; active</small></Reveal>
            <Reveal>Mercari<small>Live &amp; active</small></Reveal>
            <Reveal>Etsy<small>Live &amp; active</small></Reveal>
            <Reveal className="sj-soon">Amazon<small>Coming soon</small></Reveal>
            <Reveal className="sj-soon">Depop<small>Coming soon</small></Reveal>
          </div>
          <div className="sj-two">
            <Reveal className="sj-card sj-old">
              <h3 style={{ marginTop: 0 }}>The old manual way</h3>
              <ul>
                <li>Copy-pasting titles, images and descriptions into four different apps.</li>
                <li>Constant fear of double-selling when an item sells while you&apos;re asleep or away.</li>
                <li>Account penalties and defects from out-of-stock order cancellations.</li>
                <li>About 15 minutes per item writing descriptions and looking up category codes.</li>
              </ul>
            </Reveal>
            <Reveal className="sj-card sj-new">
              <h3 style={{ marginTop: 0 }}>The eLister way</h3>
              <ul>
                <li>Create once in the Master Catalog and cross-list with one click.</li>
                <li>The 24/7 Sold Tracker auto-delists across all stores in under 60 seconds.</li>
                <li>Protect your seller metrics and keep your Top-Rated status.</li>
                <li>Vision AI creates a professional listing from your photos in seconds.</li>
              </ul>
            </Reveal>
          </div>
        </section>

        <section className="sj-wrap" id="sj-tools">
          <div className="sj-eb">Built for growing eBay sellers</div>
          <h2>The tools that remove the <span className="sj-gt">manual work.</span></h2>
          <div className="sj-g4">
            <Reveal className="sj-card sj-tool">
              <h3 style={{ marginTop: 0 }}>Smart Rule Engine &amp; templates</h3>
              <p>Reusable templates set your title syntax, condition notes and shipping settings once.</p>
              <ul><li>Drag-and-drop title structure with dynamic attributes and keywords.</li><li>Saved package weight and dimension presets.</li></ul>
            </Reveal>
            <Reveal className="sj-card sj-tool">
              <h3 style={{ marginTop: 0 }}>eBay category lookup</h3>
              <p>Always match eBay&apos;s official categories and item aspects, without searching for them.</p>
              <ul><li>Category autocomplete straight from eBay.</li><li>Required and optional item aspects fetched automatically.</li></ul>
            </Reveal>
            <Reveal className="sj-card sj-tool">
              <h3 style={{ marginTop: 0 }}>AI Listing Optimizer</h3>
              <p>Optimize titles and descriptions from your product images and prompt presets.</p>
              <ul><li>Descriptions written for your audience in seconds.</li><li>Copy checked against SEO standards to rank higher in search.</li></ul>
            </Reveal>
            <Reveal className="sj-card sj-tool">
              <h3 style={{ marginTop: 0 }}>Bulk publishing &amp; drafts</h3>
              <p>Create drafts, run a final check, then publish in batches through secure eBay sign-in.</p>
              <ul><li>Edit SKU, category and specifics before going live.</li><li>Track Draft, Scheduled, Published and Failed on the dashboard.</li></ul>
            </Reveal>
          </div>
          <RevealHead className="sj-hd" style={{ marginTop: '11vh' }}>
            <div className="sj-eb">Quick setup</div><h2>Up and running in <span className="sj-gt">three steps.</span></h2>
          </RevealHead>
          <div className="sj-steps3">
            <Reveal className="sj-card"><span className="sj-num">1</span><h3>Connect your stores</h3><p>Link eBay and your other marketplaces. eLister imports your existing inventory.</p></Reveal>
            <Reveal className="sj-card"><span className="sj-num">2</span><h3>Snap and approve</h3><p>Upload photos, let Vision AI write the listing, then review it and publish everywhere.</p></Reveal>
            <Reveal className="sj-card"><span className="sj-num">3</span><h3>Sell without double-selling</h3><p>When it sells, eLister delists it from your other stores and updates your inventory.</p></Reveal>
          </div>
        </section>

        <section className="sj-wrap" id="sj-calc">
          <div className="sj-eb">Do the maths for your shop</div>
          <h2>How much do you <span className="sj-gt">list a month?</span></h2>
          <Reveal className="sj-card sj-calc">
            <label htmlFor="sj-vol">Items you list each month: <b>{vol.toLocaleString('en-US')}</b></label>
            <input
              type="range" id="sj-vol" min="20" max="10000" step="10" value={vol}
              onChange={(e) => setVol(+e.target.value)}
            />
            <div className="sj-outs">
              <div>
                <small>LISTING BY HAND</small>
                <b>{calcHours < 10 ? calcHours.toFixed(1) : Math.round(calcHours).toLocaleString('en-US')} hours</b>
                <span>a month, at about 15 minutes an item to write the description and look up the category.</span>
              </div>
              <div>
                <small>PLAN WITH ENOUGH AI CREDITS</small>
                <b>{PLAN_TIERS[calcPlanIdx][0]}</b>
                <span>{PLAN_TIERS[calcPlanIdx][1].toLocaleString('en-US')} AI listing credits a month, if each listing uses one credit.</span>
                <button
                  type="button" className="sj-btn" style={{ marginTop: 14, padding: '13px 20px' }}
                  onClick={() => {
                    setPersonaIdx(calcPlanIdx);
                    const el = document.getElementById('sj-pricing');
                    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 80, behavior: 'smooth' });
                  }}
                >
                  Show this plan
                </button>
              </div>
            </div>
          </Reveal>
        </section>

        <section className="sj-wrap" id="sj-pricing">
          <RevealHead className="sj-hd">
            <div className="sj-eb">Pricing</div>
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
                <button key={label} type="button" aria-pressed={personaIdx === i} onClick={() => setPersonaIdx((prev) => (prev === i ? null : i))}>{label}</button>
              ))}
            </div>
          </RevealHead>
          <div className="sj-plans">
            {[
              { name: 'BASIC', m: 79, y: 75, rec: false, forTags: ['Small resellers', 'Beginners', 'Side hustlers'], credits: '500 AI listing credits/month', features: ['AI-powered listing creation', 'Image-based product recognition', 'SEO-optimized titles and descriptions', 'Smart category and item specifics', 'Cross-listing and delisting', 'Listing dashboard and management', 'Basic inventory tracking', 'eBay integration', 'Standard support'] },
              { name: 'PRO', m: 149, y: 141, rec: true, forTags: ['Growing stores', 'Full-time resellers', 'Multi-account sellers'], credits: '3,000 AI listing credits/month', features: ['Everything in Basic', 'Advanced AI listing optimization', 'Bulk listing creation', 'Multi-marketplace management', 'Cross-listing and delisting', 'Inventory synchronization', 'Smart pricing recommendations', 'Automated listing workflows', 'Advanced inventory management', 'Priority support'] },
              { name: 'ENTERPRISE', m: 349, y: 331, rec: false, forTags: ['Agencies', 'Large teams', 'High-volume businesses'], credits: '10,000 AI listing credits/month', features: ['Everything in Pro', 'Advanced multi-store management', 'Bulk cross-listing and delisting', 'Advanced inventory synchronization', 'Custom automation workflows', 'Advanced pricing intelligence', 'Business performance insights', 'AI-powered business assistance', 'Dedicated account support'] }
            ].map((plan, i) => (
              <Reveal key={plan.name} className={`sj-card sj-plan ${plan.rec ? 'sj-rec' : ''} ${personaIdx === i ? 'sj-pick' : ''}`}>
                {plan.rec && <div className="sj-badge">RECOMMENDED</div>}
                <h3>{plan.name}</h3>
                <div className="sj-price">$<b>{billingYearly ? plan.y : plan.m}</b><small>/mo</small></div>
                <div className="sj-for">{plan.forTags.map((t) => <span key={t}>{t}</span>)}</div>
                <div className="sj-lab">KEY FEATURES</div>
                <ul><li><b>{plan.credits}</b></li>{plan.features.map((f) => <li key={f}>{f}</li>)}</ul>
                <a className="sj-btn" href="https://app.elister.ai/signup" target="_blank" rel="noopener">Get started &rarr;</a>
              </Reveal>
            ))}
          </div>
          <p className="sj-note">Prices in US dollars, as listed on elister.ai. The free trial includes 10 AI listings and full auto-delist protection.</p>
        </section>

        <section className="sj-wrap" id="sj-faq">
          <RevealHead className="sj-hd">
            <div className="sj-eb">Questions resellers ask</div>
            <h2>Before you <span className="sj-gt">sign up.</span></h2>
          </RevealHead>
          <div className="sj-faq-list">
            <Reveal as="div" className="sj-card"><details><summary>Do I need a credit card to try it?</summary><p>No. The free trial needs no credit card and includes 10 AI listings and full auto-delist protection.</p></details></Reveal>
            <Reveal className="sj-card"><details><summary>Which marketplaces does eLister work with?</summary><p>eBay, Poshmark, Mercari and Etsy are live. eBay has full 2-way sync, with inventory import, live publishing and real-time sold tracking. Amazon and Depop are listed as coming soon.</p></details></Reveal>
            <Reveal className="sj-card"><details><summary>What happens when an item sells?</summary><p>The 24/7 Sold Tracker detects the sale and delists the item from your other stores in under 60 seconds, so the same item can&apos;t sell twice.</p></details></Reveal>
            <Reveal className="sj-card"><details><summary>Can I check a listing before it goes live?</summary><p>Yes. Listings are saved as drafts first. You can edit the SKU, category and item specifics, then publish one at a time or in batches.</p></details></Reveal>
            <Reveal className="sj-card"><details><summary>I already have listings on eBay. Do I start over?</summary><p>No. Connecting eBay imports your existing inventory into eLister automatically.</p></details></Reveal>
          </div>
        </section>

        <section id="sj-fin">
          <Reveal as="img" src="/logo_dark.png" alt="eLister AI" />
          <RevealHead><h2>You Find It. Snap It. <span className="sj-gt">Let AI Sell It.</span></h2></RevealHead>
          <Reveal style={{ maxWidth: 520 }}><p>Create your free account in under a minute. No credit card required, cancel anytime.</p></Reveal>
          <Reveal>
            <a className="sj-btn" href="https://app.elister.ai/signup" target="_blank" rel="noopener" style={{ fontSize: 15, letterSpacing: '.14em', padding: '21px 38px' }}>GET STARTED FREE</a>
          </Reveal>
          <Reveal style={{ fontSize: 15 }}><p>Already have an account? <a href="https://app.elister.ai/login" target="_blank" rel="noopener" style={{ color: '#fff' }}>Log in</a></p></Reveal>
        </section>
      </main>

      <footer className="sj-footer">
        <span>&copy; 2026 Elister.ai by Kreatelist Infotech Private Limited.</span>
        <span>Support: <a href="mailto:support@elister.ai">support@elister.ai</a> &middot; response within 24 hours</span>
        <nav className="sj-legal" aria-label="Account and policies">
          <a href="https://app.elister.ai/login" target="_blank" rel="noopener">Log in</a>
          <a href="https://app.elister.ai/signup" target="_blank" rel="noopener">Sign up</a>
          <Link to="/privacy-policy">Privacy policy</Link>
          <Link to="/terms-conditions">Terms &amp; conditions</Link>
          <Link to="/refund-policy">Refund policy</Link>
          <Link to="/shipping-policy">Shipping policy</Link>
        </nav>
      </footer>
    </div>
  );
};

export default Home;
