import PlatformLogo from '../components/PlatformLogo';
import React, { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence, useScroll, useMotionValueEvent } from 'framer-motion';
import {
  Zap,
  Shield,
  BarChart3,
  Rocket,
  Check,
  ArrowRight,
  Sparkles,
  RefreshCw,
  Sliders,
  Layers,
  ShoppingBag,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  Cpu,
  Globe2,
  ExternalLink,
  Laptop,
  Star,
  Mail,
  User,
  ChevronDown,
  Quote
} from 'lucide-react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { useReducedMotion } from '../hooks/useReducedMotion';
import CountUp from '../components/CountUp';

// Scroll-driven product story: each scene's video is tied directly to scroll position inside
// this pinned section - scrolling down advances the clip frame-by-frame, scrolling up reverses
// it. More scenes get appended here as their clips are generated.
const productStoryScenes = [
  {
    id: 'discover',
    video: '/videos/scene1-discover.mp4',
    eyebrow: 'Step 1 - Discover',
    title: 'Find an item worth reselling',
    description: 'Source from thrift racks, garage sales or clearance bins - any item you can photograph, eLister can help you list.'
  }
];

const ProductStoryScroll = () => {
  const containerRef = useRef(null);
  const videoRefs = useRef([]);
  const [readyMask, setReadyMask] = useState(() => productStoryScenes.map(() => false));
  const [activeScene, setActiveScene] = useState(0);
  const [sceneProgress, setSceneProgress] = useState(0);
  const prefersReducedMotion = useReducedMotion();

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start start', 'end end']
  });

  useMotionValueEvent(scrollYProgress, 'change', (latest) => {
    const sceneCount = productStoryScenes.length;
    const raw = Math.min(sceneCount - 0.0001, Math.max(0, latest * sceneCount));
    const idx = Math.min(sceneCount - 1, Math.floor(raw));
    const progress = Math.min(1, Math.max(0, raw - idx));

    setActiveScene(idx);
    setSceneProgress(progress);

    const activeVideo = videoRefs.current[idx];
    // Only scrub once the browser has actually loaded this clip's metadata (duration) -
    // otherwise setting currentTime silently no-ops and the video looks frozen/invisible
    // on the very first scroll, which is exactly the bug this guards against.
    if (activeVideo && readyMask[idx] && activeVideo.duration && !prefersReducedMotion) {
      activeVideo.currentTime = Math.min(activeVideo.duration - 0.05, progress * activeVideo.duration);
    }
  });

  return (
    <section
      ref={containerRef}
      className="relative bg-slate-950"
      style={{ height: `${Math.max(1.3, productStoryScenes.length) * 85}vh` }}
    >
      <div className="sticky top-0 h-screen flex items-center overflow-hidden">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-2 gap-10 items-center w-full">
          <div className="relative rounded-[2rem] overflow-hidden border border-white/10 shadow-2xl bg-slate-900 aspect-video">
            {productStoryScenes.map((scene, idx) => (
              <video
                key={scene.id}
                ref={(el) => (videoRefs.current[idx] = el)}
                src={scene.video}
                muted
                playsInline
                preload="auto"
                onLoadedMetadata={() => {
                  setReadyMask((prev) => {
                    const next = [...prev];
                    next[idx] = true;
                    return next;
                  });
                }}
                className="absolute inset-0 w-full h-full object-cover transition-opacity duration-300"
                style={{ opacity: idx === activeScene ? 1 : 0 }}
              />
            ))}
            {!readyMask[activeScene] && (
              <div className="absolute inset-0 flex items-center justify-center text-white/60 text-sm">
                Loading...
              </div>
            )}
          </div>

          <div className="space-y-4">
            <AnimatePresence mode="wait">
              <motion.div
                key={productStoryScenes[activeScene].id}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.3 }}
              >
                <span className="text-xs font-bold text-[#BFD9F7] uppercase tracking-wider bg-white/10 px-3 py-1 rounded-full">
                  {productStoryScenes[activeScene].eyebrow}
                </span>
                <h3 className="mt-4 text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
                  {productStoryScenes[activeScene].title}
                </h3>
                <p className="mt-3 text-lg text-slate-300">
                  {productStoryScenes[activeScene].description}
                </p>
              </motion.div>
            </AnimatePresence>

            <p className="text-xs text-slate-400 pt-2">Keep scrolling to see the next step &darr;</p>

            <div className="flex gap-2 pt-4">
              {productStoryScenes.map((scene, idx) => (
                <div key={scene.id} className="h-1.5 flex-1 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#4a73c2] to-[#8DB9F0]"
                    style={{
                      width: idx < activeScene ? '100%' : idx === activeScene ? `${sceneProgress * 100}%` : '0%'
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

const Home = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();

  // Hero Slider Active Slide Index
  const [activeSlide, setActiveSlide] = useState(0);
  const [autoPlay, setAutoPlay] = useState(true);

  // Hero lead-capture form (hands off to /register pre-filled, not just decorative)
  const [heroName, setHeroName] = useState('');
  const [heroEmail, setHeroEmail] = useState('');
  const handleHeroFormSubmit = (e) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (heroName.trim()) params.set('firstName', heroName.trim());
    if (heroEmail.trim()) params.set('email', heroEmail.trim());
    navigate(`/register${params.toString() ? `?${params.toString()}` : ''}`);
  };

  // Platform showcase: selected platform for the left-list / right-panel layout
  const [selectedPlatformIdx, setSelectedPlatformIdx] = useState(0);

  // FAQ accordion
  const [openFaqIdx, setOpenFaqIdx] = useState(0);

  useEffect(() => {
    const code = searchParams.get('code');
    const error = searchParams.get('error');
    if (code || error) {
      console.log('Detected eBay callback params on Home page, forwarding to /ebay-callback...');
      navigate(`/ebay-callback${window.location.search}`, { replace: true });
    }
  }, [searchParams, navigate]);

  // Platforms definition
  const platforms = [
    {
      name: 'eBay',
      logo: '/ebay.png',
      status: 'Live & Active',
      isLive: true,
      desc: 'Full 2-way sync, automated inventory import, live listing publishing & real-time sold tracking.',
      features: ['Auto-import inventory', '1-Click cross-publish', 'Instant sold detection', 'Smart fee calculation'],
      accent: 'border-blue-200 bg-blue-50/50 hover:border-blue-400'
    },
    {
      name: 'Poshmark',
      logo: '/poshmark.png',
      status: 'Live & Active',
      isLive: true,
      desc: 'High-speed closet share, automated cross-listing, and smart price drop automation.',
      features: ['Closet auto-sync', 'Offer to likers sync', 'Real-time delist guard', 'Brand auto-mapping'],
      accent: 'border-rose-200 bg-rose-50/50 hover:border-rose-400'
    },
    {
      name: 'Mercari',
      logo: '/mercari.png',
      status: 'Live & Active',
      isLive: true,
      desc: 'Instant 1-click import, automatic listing promoter, and zero-delay sold item removal.',
      features: ['Direct store sync', 'Promote & drop engine', 'Double-sale prevention', 'Category mapping'],
      accent: 'border-red-200 bg-red-50/50 hover:border-red-400'
    },
    {
      name: 'Etsy',
      logo: '/etsy.png',
      status: 'Live & Active',
      isLive: true,
      desc: 'Seamless multi-shop integration for vintage, handmade, and unique marketplace listings.',
      features: ['Multi-shop connection', 'Tag & keyword AI', 'Inventory deduplication', 'Stock level matching'],
      accent: 'border-amber-200 bg-amber-50/50 hover:border-amber-400'
    },
    {
      name: 'Amazon',
      logo: '/amazon.png',
      status: 'Coming Soon',
      isLive: false,
      desc: 'ASIN catalog matching, automated FBA/FBM inventory balance, and high-velocity order tracking.',
      features: ['ASIN match lookup', 'FBM stock guard', 'Price markup formulas', 'Multi-channel balance'],
      accent: 'border-yellow-200 bg-yellow-50/50 hover:border-yellow-400'
    },
    {
      name: 'Depop',
      logo: '/depop.png',
      status: 'Coming Soon',
      isLive: false,
      desc: 'Gen-Z streetwear and fashion listing synchronization with auto-refresh and bundle features.',
      features: ['Streetwear tagger', 'Fast image optimizer', 'Instant cross-delist', 'Mobile push alerts'],
      accent: 'border-red-200 bg-red-50/50 hover:border-red-400'
    },
  ];

  // Hero interactive slides
  const heroSlides = [
    {
      id: 'matrix',
      tag: 'Omnichannel Matrix',
      title: '1-Click Master Cross-Listing Matrix',
      subtitle: 'Create a listing once. Publish to eBay, Poshmark, Mercari, Etsy, Amazon, and Depop simultaneously in seconds.',
      badge: 'Multi-Channel Engine',
      badgeColor: 'bg-[#E9E8F8] text-[#4a73c2] border-[#8DB9F0]/40',
      icon: Layers,
      previewComponent: (
        <div className="bg-white rounded-2xl p-5 md:p-7 text-slate-900 shadow-xl border border-[#8DB9F0]/20 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center space-x-2">
              <span className="w-3 h-3 rounded-full bg-rose-400 inline-block"></span>
              <span className="w-3 h-3 rounded-full bg-amber-400 inline-block"></span>
              <span className="w-3 h-3 rounded-full bg-emerald-400 inline-block"></span>
              <span className="text-xs font-mono text-slate-400 ml-2">Master Product #8942</span>
            </div>
            <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
              Synced to 6 Channels
            </span>
          </div>

          <div className="flex items-center space-x-4 bg-[#F0F4FC] p-3.5 rounded-xl border border-[#8DB9F0]/20">
            <div className="w-14 h-14 bg-white rounded-lg flex items-center justify-center font-bold text-slate-600 text-lg shadow-sm">
              👟
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-sm font-semibold text-slate-900 truncate">Nike Air Jordan 1 Retro High OG - Chicago</h4>
              <p className="text-xs text-slate-500">Master SKU: <span className="font-mono text-[#4a73c2]">NK-AJ1-002</span> | Qty: 1</p>
            </div>
            <div className="text-right">
              <div className="text-base font-bold text-emerald-600">$185.00</div>
              <div className="text-[10px] text-slate-400">Target Profit: +38%</div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/ebay.png" alt="eBay" className="w-5 h-5" />
                <span className="font-medium text-slate-700">eBay</span>
              </div>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 font-mono">LIVE</span>
            </div>

            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/poshmark.png" alt="Poshmark" className="w-5 h-5" />
                <span className="font-medium text-slate-700">Poshmark</span>
              </div>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-mono">READY</span>
            </div>

            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/mercari.png" alt="Mercari" className="w-5 h-5" />
                <span className="font-medium text-slate-700">Mercari</span>
              </div>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-mono">READY</span>
            </div>

            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/etsy.png" alt="Etsy" className="w-5 h-5" />
                <span className="font-medium text-slate-700">Etsy</span>
              </div>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-mono">READY</span>
            </div>

            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/amazon.png" alt="Amazon" className="w-5 h-5" />
                <span className="font-medium text-slate-700">Amazon</span>
              </div>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-mono">READY</span>
            </div>

            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/depop.png" alt="Depop" className="w-5 h-5" />
                <span className="font-medium text-slate-700">Depop</span>
              </div>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-mono">READY</span>
            </div>
          </div>
        </div>
      )
    },
    {
      id: 'delist',
      tag: 'Zero Double-Selling',
      title: '24/7 Sold Tracker & Auto-Delist Guard',
      subtitle: 'When an item sells on eBay or any marketplace, Elister instantly detects it and automatically delists it across all other stores in under 60 seconds.',
      badge: 'Zero Risk Protection',
      badgeColor: 'bg-[#E9E8F8] text-[#4a73c2] border-[#8DB9F0]/40',
      icon: Shield,
      previewComponent: (
        <div className="bg-white rounded-2xl p-5 md:p-7 text-slate-900 shadow-xl border border-[#8DB9F0]/20 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center space-x-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping inline-block"></span>
              <span className="text-xs font-mono text-emerald-600">Live Sold Event Triggered</span>
            </div>
            <span className="text-xs px-2.5 py-1 rounded-full bg-[#E9E8F8] text-[#4a73c2] border border-[#8DB9F0]/30">
              Auto-Delisting in Action
            </span>
          </div>

          <div className="bg-emerald-50 border border-emerald-200 p-3.5 rounded-xl flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600 font-bold">
                ✓
              </div>
              <div>
                <div className="text-xs font-medium text-emerald-700">ITEM SOLD ON EBAY</div>
                <div className="text-sm font-bold text-slate-900">Vintage Leather Bomber Jacket - L</div>
              </div>
            </div>
            <span className="text-xs font-mono font-bold text-emerald-600">$142.50</span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/poshmark.png" alt="Poshmark" className="w-5 h-5" />
                <span className="text-slate-700">Poshmark Listing #PM-4819</span>
              </div>
              <span className="text-emerald-600 font-medium flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Auto-Delisted (0.8s)
              </span>
            </div>

            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/mercari.png" alt="Mercari" className="w-5 h-5" />
                <span className="text-slate-700">Mercari Listing #MC-9021</span>
              </div>
              <span className="text-emerald-600 font-medium flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Auto-Delisted (1.1s)
              </span>
            </div>

            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/etsy.png" alt="Etsy" className="w-5 h-5" />
                <span className="text-slate-700">Etsy Listing #ET-3301</span>
              </div>
              <span className="text-emerald-600 font-medium flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Auto-Delisted (1.4s)
              </span>
            </div>
          </div>
        </div>
      )
    },
    {
      id: 'vision',
      tag: 'Vision AI Multimodal',
      title: 'Photo to Live Listing in 1.2 Seconds',
      subtitle: 'Upload product photos. Our custom Vision AI scans the item, extracts brand, condition, category, item specifics, and crafts SEO-optimized descriptions.',
      badge: 'Next-Gen AI',
      badgeColor: 'bg-[#E9E8F8] text-[#4a73c2] border-[#8DB9F0]/40',
      icon: Sparkles,
      previewComponent: (
        <div className="bg-white rounded-2xl p-5 md:p-7 text-slate-900 shadow-xl border border-[#8DB9F0]/20 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center space-x-2">
              <Sparkles className="w-4 h-4 text-[#4a73c2]" />
              <span className="text-xs font-mono text-[#4a73c2]">Vision AI Extraction Engine</span>
            </div>
            <span className="text-xs font-mono text-slate-400">Confidence: 99.4%</span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
              <div className="text-[10px] text-slate-400 uppercase font-mono mb-1">Generated SEO Title</div>
              <div className="text-xs font-semibold text-slate-700 line-clamp-2">
                Apple MacBook Pro 14" M3 Pro 18GB 512GB Space Black Pristine Condition
              </div>
            </div>
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
              <div className="text-[10px] text-slate-400 uppercase font-mono mb-1">Recommended Pricing</div>
              <div className="text-xs font-semibold text-emerald-600">
                $1,499.00 <span className="text-slate-400 text-[10px] font-normal">(Avg sold: $1,475)</span>
              </div>
            </div>
          </div>

          <div className="bg-[#F0F4FC] p-3 rounded-xl border border-[#8DB9F0]/20 space-y-2">
            <div className="text-[10px] text-slate-500 uppercase font-mono">Extracted Item Specifics</div>
            <div className="flex flex-wrap gap-1.5">
              <span className="text-[11px] px-2 py-0.5 rounded bg-white text-[#4a73c2] border border-[#8DB9F0]/40">Brand: Apple</span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-white text-[#4a73c2] border border-[#8DB9F0]/40">Model: M3 Pro</span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-white text-[#4a73c2] border border-[#8DB9F0]/40">RAM: 18GB</span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-white text-[#4a73c2] border border-[#8DB9F0]/40">SSD: 512GB</span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-white text-[#4a73c2] border border-[#8DB9F0]/40">Color: Space Black</span>
            </div>
          </div>
        </div>
      )
    },
    {
      id: 'sync',
      tag: 'Continuous Background Sync',
      title: '30-Minute Automated Inventory Sync',
      subtitle: 'Our intelligent server-side background worker polls your inventory every 30 minutes, fuzzy-deduplicates active items, and keeps stock balances accurate.',
      badge: 'Automated 24/7',
      badgeColor: 'bg-[#E9E8F8] text-[#4a73c2] border-[#8DB9F0]/40',
      icon: RefreshCw,
      previewComponent: (
        <div className="bg-white rounded-2xl p-5 md:p-7 text-slate-900 shadow-xl border border-[#8DB9F0]/20 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center space-x-2">
              <RefreshCw className="w-4 h-4 text-[#4a73c2] animate-spin" />
              <span className="text-xs font-mono text-[#4a73c2]">30-Min Background Poller</span>
            </div>
            <span className="text-xs px-2 py-0.5 rounded bg-[#E9E8F8] text-[#4a73c2] border border-[#8DB9F0]/30">
              Next Sync: 14m 20s
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="flex items-center space-x-3">
                <span className="text-lg">🔄</span>
                <div>
                  <div className="font-semibold text-slate-900">Full Inventory Re-Verification</div>
                  <div className="text-[10px] text-slate-500">Comparing active items across all linked marketplaces</div>
                </div>
              </div>
              <span className="text-emerald-600 font-mono font-bold">100% Synced</span>
            </div>

            <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="flex items-center space-x-3">
                <span className="text-lg">🧠</span>
                <div>
                  <div className="font-semibold text-slate-900">Fuzzy Match Deduplication</div>
                  <div className="text-[10px] text-slate-500">Merging multi-store duplicate products into unified Master Items</div>
                </div>
              </div>
              <span className="text-[#4a73c2] font-mono font-bold">Auto-Merged</span>
            </div>
          </div>
        </div>
      )
    },
    {
      id: 'rules',
      tag: 'Smart Pricing Rules',
      title: 'Automated Platform Pricing & Fee Compensation',
      subtitle: 'Apply dynamic markups per channel to offset commission fees (e.g. +12% on Poshmark, +5% on Mercari) so your profit margins stay protected.',
      badge: 'Margin Maximizer',
      badgeColor: 'bg-[#E9E8F8] text-[#4a73c2] border-[#8DB9F0]/40',
      icon: Sliders,
      previewComponent: (
        <div className="bg-white rounded-2xl p-5 md:p-7 text-slate-900 shadow-xl border border-[#8DB9F0]/20 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center space-x-2">
              <Sliders className="w-4 h-4 text-[#4a73c2]" />
              <span className="text-xs font-mono text-[#4a73c2]">Custom Business Rules Engine</span>
            </div>
            <span className="text-xs text-slate-400">Base Price: $100.00</span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/ebay.png" alt="eBay" className="w-5 h-5" />
                <span className="font-medium text-slate-700">eBay Rule (Standard)</span>
              </div>
              <span className="font-mono text-emerald-600 font-semibold">$100.00 (0% Markup)</span>
            </div>

            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/poshmark.png" alt="Poshmark" className="w-5 h-5" />
                <span className="font-medium text-slate-700">Poshmark Rule (20% Fee Offset)</span>
              </div>
              <span className="font-mono text-emerald-600 font-semibold">$120.00 (+20%)</span>
            </div>

            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center space-x-2">
                <PlatformLogo src="/mercari.png" alt="Mercari" className="w-5 h-5" />
                <span className="font-medium text-slate-700">Mercari Rule (10% Fee Offset)</span>
              </div>
              <span className="font-mono text-emerald-600 font-semibold">$110.00 (+10%)</span>
            </div>
          </div>
        </div>
      )
    }
  ];

  // Auto-play slider interval
  useEffect(() => {
    if (!autoPlay) return;
    const interval = setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % heroSlides.length);
    }, 5500);
    return () => clearInterval(interval);
  }, [autoPlay, heroSlides.length]);

  const currentSlideData = heroSlides[activeSlide];

  const fadeUp = (delay = 0) => ({
    initial: reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 24 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, margin: '-80px' },
    transition: { duration: reduceMotion ? 0 : 0.5, delay: reduceMotion ? 0 : delay },
  });

  // Decorative wave divider between sections, in the powder-blue/lavender palette.
  const WaveDivider = ({ flip = false }) => (
    <div className={`w-full overflow-hidden leading-[0] ${flip ? 'rotate-180' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 1440 90" preserveAspectRatio="none" className="w-full h-[50px] sm:h-[70px]">
        <path
          d="M0,40 C240,90 480,0 720,30 C960,60 1200,10 1440,45 L1440,90 L0,90 Z"
          fill="url(#waveGradient)"
        />
        <defs>
          <linearGradient id="waveGradient" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#8DB9F0" />
            <stop offset="50%" stopColor="#BFD9F7" />
            <stop offset="100%" stopColor="#E9E8F8" />
          </linearGradient>
        </defs>
      </svg>
    </div>
  );

  return (
    <div className="pt-20 space-y-24 bg-white text-slate-800 selection:bg-indigo-500 selection:text-white">
      
      {/* 1. HERO SECTION WITH INTERACTIVE SLIDER */}
      <section className="relative overflow-hidden pt-8 pb-16 lg:pt-14 lg:pb-24">
        {/* Ambient Gradient Backgrounds - premium palette: powder blue, light blue, lavender white */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full h-full -z-10 pointer-events-none">
          <div className="absolute top-[-8%] left-[-10%] w-[55%] h-[55%] bg-[#8DB9F0]/45 blur-[120px] rounded-full"></div>
          <div className="absolute top-[5%] right-[-14%] w-[48%] h-[48%] bg-[#BFD9F7]/60 blur-[120px] rounded-full"></div>
          <div className="absolute bottom-[-15%] left-[10%] w-[42%] h-[42%] bg-[#E9E8F8]/90 blur-[110px] rounded-full"></div>
          {/* Dot-grid texture for subtle depth instead of a flat empty white area */}
          <svg className="absolute inset-0 w-full h-full opacity-[0.35]" aria-hidden="true">
            <defs>
              <pattern id="heroDots" x="0" y="0" width="26" height="26" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="1.6" fill="#8DB9F0" />
              </pattern>
              <radialGradient id="heroDotsFade" cx="50%" cy="20%" r="75%">
                <stop offset="0%" stopColor="white" stopOpacity="0" />
                <stop offset="100%" stopColor="white" stopOpacity="1" />
              </radialGradient>
              <mask id="heroDotsMask">
                <rect width="100%" height="100%" fill="url(#heroDots)" />
                <rect width="100%" height="100%" fill="url(#heroDotsFade)" />
              </mask>
            </defs>
            <rect width="100%" height="100%" fill="#8DB9F0" mask="url(#heroDotsMask)" />
          </svg>

        </div>

        {/* Organic wavy band behind the hero content, like nifty.ai's hero background treatment -
            a solid filled shape (not a faint stroke) so it reads clearly against the white page. */}
        <svg
          className="hidden lg:block absolute top-[4%] left-[36%] w-[60%] h-[420px] -z-10 pointer-events-none"
          viewBox="0 0 700 420"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M0,90 C120,10 220,150 350,90 C480,30 580,110 700,50 L700,180 C580,240 480,160 350,220 C220,280 120,140 0,220 Z"
            fill="url(#heroWaveFill)"
          />
          <defs>
            <linearGradient id="heroWaveFill" x1="0" y1="0" x2="700" y2="0">
              <stop offset="0%" stopColor="#8DB9F0" />
              <stop offset="55%" stopColor="#BFD9F7" />
              <stop offset="100%" stopColor="#E9E8F8" />
            </linearGradient>
          </defs>
        </svg>

        {/* Leaf-like soft accent shapes */}
        <div className="hidden lg:block absolute top-[3%] left-[33%] w-28 h-28 rounded-[60%_40%_30%_70%/60%_30%_70%_40%] bg-[#8DB9F0]/60 rotate-12 -z-10 pointer-events-none"></div>
        <div className="hidden lg:block absolute bottom-[10%] left-[55%] w-20 h-20 rounded-[40%_60%_60%_40%/50%_60%_40%_50%] bg-[#4a73c2]/25 rotate-45 -z-10 pointer-events-none"></div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Hero Header - split: copy on the left, lead-capture form on the right */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-10 items-center">
            <div className="text-center lg:text-left space-y-5">
              <motion.div
                initial={reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.4 }}
                className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold bg-[#E9E8F8]/70 border border-[#8DB9F0]/40 text-[#3d4f7a] shadow-sm"
              >
                <Sparkles className="w-4 h-4 text-[#4a73c2] animate-pulse" />
                <span>One Platform. Multiple Marketplaces. Smarter Reselling.</span>
              </motion.div>

              <motion.h1
                initial={reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.5, delay: 0.1 }}
                className="text-4xl sm:text-5xl lg:text-[3.4rem] font-extrabold text-slate-900 tracking-tight leading-[1.1]"
              >
                Sell Smarter. Grow Faster.<br />
                <span className="bg-clip-text text-transparent bg-gradient-to-r from-[#4a73c2] to-[#8DB9F0]">
                  Let AI Handle the Busywork.
                </span>
              </motion.h1>

              <motion.p
                initial={reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.5, delay: 0.2 }}
                className="text-lg text-slate-600 max-w-xl mx-auto lg:mx-0 leading-relaxed"
              >
                eLister is your AI-powered reselling assistant. Create professional, SEO-optimized listings in seconds with Vision AI, cross-list across platforms, manage inventory from one dashboard, and auto-delist items the instant they sell.
              </motion.p>

              {/* Trust row: avatar stack + rating, like the reference sites' hero social proof */}
              <motion.div
                initial={reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.5, delay: 0.25 }}
                className="flex items-center justify-center lg:justify-start gap-3"
              >
                <div className="flex -space-x-2.5">
                  {['MG', 'JP', 'AT', 'DK'].map((initials, i) => (
                    <div
                      key={initials}
                      className="w-8 h-8 rounded-full border-2 border-white flex items-center justify-center text-[10px] font-bold text-white shadow-sm"
                      style={{ background: ['#4a73c2', '#8DB9F0', '#a78bc9', '#5a85d1'][i] }}
                    >
                      {initials}
                    </div>
                  ))}
                </div>
                <div>
                  <div className="flex gap-0.5">
                    {[...Array(5)].map((_, i) => (
                      <Star key={i} className="w-3.5 h-3.5 fill-[#4a73c2] text-[#4a73c2]" />
                    ))}
                  </div>
                  <p className="text-xs text-slate-500 font-medium">Trusted by resellers across eBay, Poshmark &amp; Mercari</p>
                </div>
              </motion.div>

              <motion.div
                initial={reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.5, delay: 0.3 }}
              >
                <Link
                  to="/pricing"
                  className="inline-flex items-center justify-center text-sm font-bold text-[#4a73c2] hover:text-[#3d5fa3] gap-1.5 group"
                >
                  <span>View Pricing Plans</span>
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                </Link>
              </motion.div>

              {/* Trust badge */}
              <div className="pt-2 flex flex-wrap items-center justify-center lg:justify-start gap-x-6 gap-y-2 text-xs sm:text-sm text-slate-500">
                <span className="flex items-center gap-1.5"><Check className="w-4 h-4 text-emerald-500" /> No credit card required</span>
                <span className="flex items-center gap-1.5"><Check className="w-4 h-4 text-emerald-500" /> Free 10 AI listings</span>
                <span className="flex items-center gap-1.5"><Check className="w-4 h-4 text-emerald-500" /> 24/7 Sold Protection</span>
              </div>
            </div>

            {/* Lead-capture card */}
            <motion.div
              initial={reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.5, delay: 0.2 }}
              className="relative"
            >
              <div className="absolute -inset-3 bg-gradient-to-br from-[#8DB9F0]/30 to-[#E9E8F8]/40 rounded-[2rem] blur-xl -z-10"></div>

              {/* Floating accent chip, like the layered-mockup feel on reference competitor sites */}
              <div className="hidden sm:flex absolute -top-4 -right-4 items-center gap-1.5 bg-white rounded-full pl-2 pr-3.5 py-1.5 shadow-lg shadow-[#8DB9F0]/25 border border-[#E9E8F8] z-10">
                <span className="w-5 h-5 rounded-full bg-emerald-100 flex items-center justify-center">
                  <Zap className="w-3 h-3 text-emerald-600" />
                </span>
                <span className="text-[11px] font-bold text-slate-700">2-min setup</span>
              </div>

              <form
                onSubmit={handleHeroFormSubmit}
                className="bg-white/90 backdrop-blur-xl border border-white shadow-2xl shadow-[#8DB9F0]/20 rounded-3xl p-7 sm:p-9 space-y-5 max-w-md mx-auto lg:mx-0 lg:ml-auto"
              >
                <div className="space-y-1">
                  <h3 className="text-xl font-bold text-slate-900">Start selling smarter today</h3>
                  <p className="text-sm text-slate-500">Create your free account in under a minute.</p>
                </div>

                <div className="space-y-3">
                  <div className="relative">
                    <User className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      type="text"
                      value={heroName}
                      onChange={(e) => setHeroName(e.target.value)}
                      placeholder="Full name"
                      className="w-full h-12 pl-11 pr-4 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#8DB9F0] focus:ring-4 focus:ring-[#8DB9F0]/15 transition-all"
                    />
                  </div>
                  <div className="relative">
                    <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      type="email"
                      required
                      value={heroEmail}
                      onChange={(e) => setHeroEmail(e.target.value)}
                      placeholder="Work email"
                      className="w-full h-12 pl-11 pr-4 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#8DB9F0] focus:ring-4 focus:ring-[#8DB9F0]/15 transition-all"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center h-12 rounded-xl text-sm font-bold text-white bg-gradient-to-r from-[#4a73c2] to-[#8DB9F0] hover:brightness-105 shadow-lg shadow-[#8DB9F0]/30 transform hover:-translate-y-0.5 transition-all duration-200 cursor-pointer"
                >
                  <span>Get Started Free</span>
                  <ArrowRight className="w-4 h-4 ml-2" />
                </button>

                <p className="text-[11px] text-center text-slate-400">No credit card required &middot; Cancel anytime</p>
              </form>
            </motion.div>
          </div>

          {/* INTERACTIVE HERO SLIDER - wrapped in its own gradient panel so it visually reads as a
              distinct block from the plain hero text above it, instead of blending into it. */}
          <div
            className="mt-14 rounded-[2.5rem] p-5 sm:p-8 lg:p-10 border border-[#8DB9F0]/15"
            style={{ background: 'linear-gradient(135deg, #EFF4FD 0%, #E9E8F8 55%, #DCE6F7 100%)' }}
          >
          <div
            className="max-w-5xl mx-auto"
            onMouseEnter={() => setAutoPlay(false)}
            onMouseLeave={() => setAutoPlay(true)}
          >
            {/* Slider Navigation Tabs */}
            <div className="flex flex-wrap items-center justify-center gap-2 mb-6">
              {heroSlides.map((slide, idx) => {
                const IconComponent = slide.icon;
                const isSelected = idx === activeSlide;
                return (
                  <button
                    key={slide.id}
                    onClick={() => setActiveSlide(idx)}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-200 ${
                      isSelected
                        ? 'bg-gradient-to-r from-[#1e3a6e] to-[#4a73c2] text-white shadow-md shadow-[#8DB9F0]/25 scale-105'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80 hover:text-slate-900'
                    }`}
                  >
                    <IconComponent className={`w-4 h-4 ${isSelected ? 'text-[#8DB9F0]' : 'text-slate-500'}`} />
                    <span>{slide.tag}</span>
                  </button>
                );
              })}
            </div>

            {/* Slide Body Card - light card; the preview mockups on the right already render as
                self-contained dark "device screenshot" widgets, so the page stays light overall. */}
            <div className="relative rounded-3xl p-6 sm:p-8 md:p-10 shadow-xl border border-[#8DB9F0]/20 bg-white overflow-hidden">
              <div className="absolute top-0 right-0 w-1/2 h-full bg-gradient-to-l from-[#E9E8F8]/60 to-transparent -z-0 pointer-events-none"></div>
              <div className="relative grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
                {/* Left: Info Text */}
                <div className="lg:col-span-6 space-y-4">
                  <div className="flex items-center gap-2">
                    <span className={`text-xs px-3 py-1 rounded-full font-bold border ${currentSlideData.badgeColor}`}>
                      {currentSlideData.badge}
                    </span>
                    <span className="text-xs text-slate-400 font-mono">Slide {activeSlide + 1} of {heroSlides.length}</span>
                  </div>

                  <h3 className="text-2xl sm:text-3xl font-extrabold text-slate-900 leading-tight">
                    {currentSlideData.title}
                  </h3>

                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                    {currentSlideData.subtitle}
                  </p>

                  <div className="pt-2 flex items-center gap-4">
                    <Link
                      to="/register"
                      className="inline-flex items-center gap-2 text-sm font-bold text-[#4a73c2] hover:text-[#3d5fa3] group"
                    >
                      <span>Explore this feature</span>
                      <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                    </Link>
                  </div>
                </div>

                {/* Right: Dynamic Interactive Preview */}
                <div className="lg:col-span-6">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={currentSlideData.id}
                      initial={{ opacity: 0, x: 20 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -20 }}
                      transition={{ duration: 0.35 }}
                    >
                      {currentSlideData.previewComponent}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>

              {/* Slider Controls Bottom */}
              <div className="relative flex items-center justify-between mt-6 pt-4 border-t border-slate-100 text-xs text-slate-500">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                  <span>Interactive Live Engine Demo</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setActiveSlide((prev) => (prev === 0 ? heroSlides.length - 1 : prev - 1))}
                    className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors"
                    aria-label="Previous Slide"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setActiveSlide((prev) => (prev + 1) % heroSlides.length)}
                    className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors"
                    aria-label="Next Slide"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
          </div>
        </div>
      </section>

      <ProductStoryScroll />

      {/* 1b. WHY CHOOSE ELISTER */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div {...fadeUp(0)} className="text-center max-w-3xl mx-auto space-y-3 mb-10">
          <span className="text-xs font-bold text-[#4a73c2] uppercase tracking-wider bg-[#E9E8F8] px-3 py-1 rounded-full">
            Why Choose eLister
          </span>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
            Built to Replace Your Entire Reselling Workflow
          </h2>
          <p className="text-slate-600 text-base sm:text-lg">
            List once, sell everywhere. eLister keeps your inventory, pricing, and sales in sync across every store you run.
          </p>
        </motion.div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-10">
          {[
            { icon: Rocket, title: '10x Faster Listing', desc: 'Vision AI writes titles, specifics & descriptions from photos in seconds.' },
            { icon: Shield, title: 'Zero Double-Selling', desc: 'Auto-delist across every store in under 60 seconds once an item sells.' },
            { icon: Layers, title: 'One Master Catalog', desc: 'Edit once, push updates everywhere instead of juggling separate apps.' },
            { icon: RefreshCw, title: 'Always In Sync', desc: 'Background workers reconcile stock & status every 30 minutes, hands-free.' }
          ].map((item, idx) => (
            <motion.div
              key={item.title}
              {...fadeUp(idx * 0.08)}
              className="relative bg-white p-6 rounded-2xl border border-slate-100 shadow-sm hover:shadow-xl hover:shadow-[#8DB9F0]/15 hover:-translate-y-1 transition-all duration-300 overflow-hidden"
            >
              <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-[#4a73c2] to-[#8DB9F0]"></div>
              <div
                className="w-12 h-12 rounded-2xl flex items-center justify-center mb-4 text-white shadow-md"
                style={{ background: 'linear-gradient(135deg, #4a73c2, #8DB9F0)' }}
              >
                <item.icon className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-900 mb-1.5">{item.title}</h3>
              <p className="text-sm text-slate-500 leading-relaxed">{item.desc}</p>
            </motion.div>
          ))}
        </div>

        <motion.div {...fadeUp(0.1)} className="flex flex-wrap items-center justify-center gap-x-10 gap-y-4">
          <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">List once, sell on</span>
          {platforms.map((p) => (
            <div key={p.name} className="flex items-center gap-2 opacity-80 hover:opacity-100 transition-opacity">
              <div className="w-7 h-7 rounded-lg bg-slate-50 p-1 flex items-center justify-center border border-slate-200/70">
                <PlatformLogo src={p.logo} alt={p.name} className="w-full h-full" />
              </div>
              <span className="text-sm font-semibold text-slate-600">{p.name}</span>
            </div>
          ))}
        </motion.div>
      </section>

      <WaveDivider />

      {/* 2. PLATFORM SHOWCASE - left list / right detail panel */}
      <section className="py-14 -mt-24" style={{ background: 'linear-gradient(180deg, #E9E8F8 0%, #F5F7FD 100%)' }}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          <div className="text-center max-w-3xl mx-auto space-y-3">
            <span className="text-xs font-bold text-[#4a73c2] uppercase tracking-wider bg-white px-3 py-1 rounded-full">
              Omnichannel Marketplace Hub
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
              Connect Every Major Marketplace
            </h2>
            <p className="text-slate-600 text-base sm:text-lg">
              Manage your entire reselling empire from a unified master hub. eBay is fully live with 2-way sync, with 5 major channels unlocking soon.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-0 bg-white rounded-3xl shadow-xl shadow-[#8DB9F0]/10 border border-white overflow-hidden">
            {/* Left: platform list */}
            <div className="lg:col-span-4 bg-slate-50/70 border-b lg:border-b-0 lg:border-r border-slate-100 p-3 sm:p-4">
              {platforms.map((p, idx) => {
                const isSelected = idx === selectedPlatformIdx;
                return (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => setSelectedPlatformIdx(idx)}
                    className={`w-full flex items-center gap-3 p-3.5 rounded-2xl text-left transition-all cursor-pointer mb-1.5 last:mb-0 ${
                      isSelected ? 'bg-white shadow-md shadow-[#8DB9F0]/15 border border-[#8DB9F0]/30' : 'hover:bg-white/70 border border-transparent'
                    }`}
                  >
                    <div className="w-10 h-10 rounded-xl bg-white p-1.5 flex items-center justify-center border border-slate-200/70 shrink-0">
                      <PlatformLogo src={p.logo} alt={p.name} className="w-full h-full" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm font-bold truncate ${isSelected ? 'text-slate-900' : 'text-slate-600'}`}>{p.name}</p>
                      <p className={`text-[11px] flex items-center gap-1 ${p.isLive ? 'text-emerald-600' : 'text-amber-600'}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${p.isLive ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`}></span>
                        {p.status}
                      </p>
                    </div>
                    <ChevronRight className={`w-4 h-4 shrink-0 transition-transform ${isSelected ? 'text-[#4a73c2] translate-x-0.5' : 'text-slate-300'}`} />
                  </button>
                );
              })}
            </div>

            {/* Right: detail panel for the selected platform */}
            <div className="lg:col-span-8 p-7 sm:p-10">
              {(() => {
                const p = platforms[selectedPlatformIdx];
                return (
                  <motion.div key={p.name} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.3 }} className="h-full flex flex-col justify-between">
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-12 rounded-xl bg-slate-100 p-2 flex items-center justify-center border border-slate-200/60">
                            <PlatformLogo src={p.logo} alt={p.name} className="w-full h-full" />
                          </div>
                          <h3 className="text-2xl font-bold text-slate-900">{p.name}</h3>
                        </div>
                        {p.isLive ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                            Live &amp; Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                            <Clock className="w-3 h-3 text-amber-600" />
                            Coming Soon
                          </span>
                        )}
                      </div>

                      <p className="text-slate-600 leading-relaxed">{p.desc}</p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                        {p.features.map((feat, fIdx) => (
                          <div key={fIdx} className="flex items-center text-sm text-slate-600 gap-2 bg-slate-50 rounded-xl px-3 py-2">
                            <Check className={`w-4 h-4 shrink-0 ${p.isLive ? 'text-emerald-600' : 'text-slate-400'}`} />
                            <span>{feat}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="pt-6 mt-6 border-t border-slate-100 flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-500">
                        {p.isLive ? 'Full API & Delist Active' : 'Joining ecosystem soon'}
                      </span>
                      {p.isLive ? (
                        <Link
                          to="/login"
                          className="text-sm font-bold text-[#4a73c2] hover:text-[#3d5fa3] flex items-center gap-1"
                        >
                          <span>Connect Now</span>
                          <ChevronRight className="w-4 h-4" />
                        </Link>
                      ) : (
                        <span className="text-xs font-semibold text-slate-400">In Development</span>
                      )}
                    </div>
                  </motion.div>
                );
              })()}
            </div>
          </div>
        </div>
      </section>

      {/* 3. CORE PLATFORM CAPABILITIES - WHAT'S HAPPENING IN ELISTER */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-16">
        <div className="text-center max-w-3xl mx-auto space-y-3">
          <span className="text-xs font-bold text-[#4a73c2] uppercase tracking-wider bg-[#E9E8F8] px-3 py-1 rounded-full">
            Under The Hood
          </span>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
            Everything Happening Inside Elister.ai
          </h2>
          <p className="text-slate-600 text-base sm:text-lg">
            A comprehensive, autonomous operating system built specifically to eliminate tedious reseller manual labor.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {/* Card 1 */}
          <motion.div {...fadeUp(0.1)} className="bg-white p-7 rounded-2xl border border-slate-200/90 shadow-sm hover:shadow-md transition-all">
            <div className="w-12 h-12 rounded-xl bg-[#E9E8F8] text-[#4a73c2] flex items-center justify-center mb-5 font-bold">
              <Layers className="w-6 h-6" />
            </div>
            <h3 className="text-xl font-bold text-slate-900 mb-2">Master Cross-Listing Hub</h3>
            <p className="text-sm text-slate-600 leading-relaxed mb-4">
              Maintain one single master catalog. Edit title, photos, price, or description once, and push updates to multiple linked stores instantly.
            </p>
            <ul className="text-xs text-slate-500 space-y-2">
              <li className="flex items-center gap-2">✓ Unified Master SKU management</li>
              <li className="flex items-center gap-2">✓ Multi-marketplace status tracking</li>
              <li className="flex items-center gap-2">✓ 1-Click bulk publishing</li>
            </ul>
          </motion.div>

          {/* Card 2 */}
          <motion.div {...fadeUp(0.2)} className="bg-white p-7 rounded-2xl border border-slate-200/90 shadow-sm hover:shadow-md transition-all">
            <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-5 font-bold">
              <Shield className="w-6 h-6" />
            </div>
            <h3 className="text-xl font-bold text-slate-900 mb-2">Instant Auto-Delisting</h3>
            <p className="text-sm text-slate-600 leading-relaxed mb-4">
              Never cancel an order or get penalized for out-of-stock items again. The second an item sells anywhere, it is automatically removed elsewhere.
            </p>
            <ul className="text-xs text-slate-500 space-y-2">
              <li className="flex items-center gap-2">✓ Sub-60 second sold detection</li>
              <li className="flex items-center gap-2">✓ Zero double-selling guarantee</li>
              <li className="flex items-center gap-2">✓ Audit logs & auto-delist history</li>
            </ul>
          </motion.div>

          {/* Card 3 */}
          <motion.div {...fadeUp(0.3)} className="bg-white p-7 rounded-2xl border border-slate-200/90 shadow-sm hover:shadow-md transition-all">
            <div className="w-12 h-12 rounded-xl bg-violet-50 text-violet-600 flex items-center justify-center mb-5 font-bold">
              <Sparkles className="w-6 h-6" />
            </div>
            <h3 className="text-xl font-bold text-slate-900 mb-2">Vision AI Generator</h3>
            <p className="text-sm text-slate-600 leading-relaxed mb-4">
              Upload photos and let AI analyze the product visually. Automatically fills brand, model, specifics, item condition, and SEO-friendly titles.
            </p>
            <ul className="text-xs text-slate-500 space-y-2">
              <li className="flex items-center gap-2">✓ Multimodal vision analysis</li>
              <li className="flex items-center gap-2">✓ Marketplace category auto-matcher</li>
              <li className="flex items-center gap-2">✓ Competitive market pricing estimate</li>
            </ul>
          </motion.div>

          {/* Card 4 */}
          <motion.div {...fadeUp(0.4)} className="bg-white p-7 rounded-2xl border border-slate-200/90 shadow-sm hover:shadow-md transition-all">
            <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mb-5 font-bold">
              <RefreshCw className="w-6 h-6" />
            </div>
            <h3 className="text-xl font-bold text-slate-900 mb-2">30-Min Automated Sync</h3>
            <p className="text-sm text-slate-600 leading-relaxed mb-4">
              Hands-free background cron workers run every 30 minutes, keeping your master inventory perfectly balanced across all connected accounts.
            </p>
            <ul className="text-xs text-slate-500 space-y-2">
              <li className="flex items-center gap-2">✓ Automated scheduled syncs</li>
              <li className="flex items-center gap-2">✓ Smart duplicate detection & merge</li>
              <li className="flex items-center gap-2">✓ Real-time status re-verification</li>
            </ul>
          </motion.div>

          {/* Card 5 */}
          <motion.div {...fadeUp(0.5)} className="bg-white p-7 rounded-2xl border border-slate-200/90 shadow-sm hover:shadow-md transition-all">
            <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center mb-5 font-bold">
              <Sliders className="w-6 h-6" />
            </div>
            <h3 className="text-xl font-bold text-slate-900 mb-2">Smart Rules & Fee Adjuster</h3>
            <p className="text-sm text-slate-600 leading-relaxed mb-4">
              Set automated business formulas: automatically add +15% on high-fee platforms, round up prices to .99, or auto-apply shipping policies.
            </p>
            <ul className="text-xs text-slate-500 space-y-2">
              <li className="flex items-center gap-2">✓ Channel-specific pricing markups</li>
              <li className="flex items-center gap-2">✓ Automated shipping & return rules</li>
              <li className="flex items-center gap-2">✓ Smart inventory thresholds</li>
            </ul>
          </motion.div>

          {/* Card 6 */}
          <motion.div {...fadeUp(0.6)} className="bg-white p-7 rounded-2xl border border-slate-200/90 shadow-sm hover:shadow-md transition-all">
            <div className="w-12 h-12 rounded-xl bg-pink-50 text-pink-600 flex items-center justify-center mb-5 font-bold">
              <Laptop className="w-6 h-6" />
            </div>
            <h3 className="text-xl font-bold text-slate-900 mb-2">Browser Extension Importer</h3>
            <p className="text-sm text-slate-600 leading-relaxed mb-4">
              Import active listings directly from your browser with our companion extension. Scrapes photos, specs, and details in one click.
            </p>
            <ul className="text-xs text-slate-500 space-y-2">
              <li className="flex items-center gap-2">✓ 1-Click web listing scraper</li>
              <li className="flex items-center gap-2">✓ Instant import to Master Catalog</li>
              <li className="flex items-center gap-2">✓ Fast draft creation</li>
            </ul>
          </motion.div>
        </div>
      </section>

      {/* 4. COMPARISON: THE OLD WAY VS ELISTER.AI */}
      <section className="py-16 rounded-3xl max-w-7xl mx-auto px-6 sm:px-10 lg:px-12 border border-[#8DB9F0]/15 bg-gradient-to-br from-[#F0F4FC] to-[#E9E8F8]">
        <div className="text-center max-w-3xl mx-auto space-y-3 mb-12">
          <span className="text-xs font-bold text-[#4a73c2] uppercase tracking-wider bg-white px-3 py-1 rounded-full border border-[#8DB9F0]/30">
            Why Resellers Switch
          </span>
          <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900">
            Stop Wasting 20+ Hours Every Week
          </h2>
          <p className="text-slate-600 text-base sm:text-lg">
            See how Elister transforms the chaotic manual reselling grind into a streamlined autopilot machine.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          {/* Old Way */}
          <div className="bg-white p-6 sm:p-8 rounded-2xl border border-rose-200 space-y-4 shadow-sm">
            <div className="flex items-center space-x-2 text-rose-500 font-bold text-lg">
              <AlertTriangle className="w-5 h-5" />
              <span>The Old Manual Way</span>
            </div>
            <ul className="space-y-3 text-sm text-slate-600">
              <li className="flex items-start gap-2.5">
                <span className="text-rose-500 font-bold">✕</span>
                <span>Copy-pasting titles, images, and descriptions into 4 different apps manually.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="text-rose-500 font-bold">✕</span>
                <span>Constant fear of double-selling when an item sells while you're asleep or away.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="text-rose-500 font-bold">✕</span>
                <span>Account penalties and defects due to out-of-stock order cancellations.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="text-rose-500 font-bold">✕</span>
                <span>Writing item descriptions and looking up category codes for 15 minutes per item.</span>
              </li>
            </ul>
          </div>

          {/* Elister Way */}
          <div className="bg-white p-6 sm:p-8 rounded-2xl border border-[#8DB9F0]/40 space-y-4 shadow-lg shadow-[#8DB9F0]/15">
            <div className="flex items-center space-x-2 text-emerald-600 font-bold text-lg">
              <CheckCircle2 className="w-5 h-5" />
              <span>The Elister.ai Autopilot Way</span>
            </div>
            <ul className="space-y-3 text-sm text-slate-700">
              <li className="flex items-start gap-2.5">
                <span className="text-emerald-600 font-bold">✓</span>
                <span>Create once in Master Catalog and cross-list to all 6 marketplaces with 1 click.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="text-emerald-600 font-bold">✓</span>
                <span>24/7 background Sold Tracker auto-delists across all stores in under 60 seconds.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="text-emerald-600 font-bold">✓</span>
                <span>Protect seller metrics and maintain 100% Top-Rated status effortlessly.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="text-emerald-600 font-bold">✓</span>
                <span>Vision AI creates professional, keyword-stuffed listings from photos in 1.2s.</span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* 5. STATS COUNTER */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 text-center">
          <motion.div {...fadeUp(0)} className="p-7 rounded-2xl text-white shadow-lg shadow-[#8DB9F0]/20" style={{ background: 'linear-gradient(145deg, #4a73c2, #6f94d4)' }}>
            <div className="text-3xl sm:text-4xl font-extrabold mb-1">
              <CountUp value={100} duration={1.5} />k+
            </div>
            <div className="text-xs sm:text-sm font-semibold text-white/80">Listings Synced</div>
          </motion.div>

          <motion.div {...fadeUp(0.08)} className="p-7 rounded-2xl bg-white border border-slate-100 shadow-sm">
            <div className="text-3xl sm:text-4xl font-extrabold text-[#4a73c2] mb-1">
              &lt;<CountUp value={60} duration={1.5} />s
            </div>
            <div className="text-xs sm:text-sm font-semibold text-slate-600">Auto-Delist Speed</div>
          </motion.div>

          <motion.div {...fadeUp(0.16)} className="p-7 rounded-2xl bg-white border border-slate-100 shadow-sm">
            <div className="text-3xl sm:text-4xl font-extrabold text-[#4a73c2] mb-1">
              <CountUp value={99} duration={1.5} />.9%
            </div>
            <div className="text-xs sm:text-sm font-semibold text-slate-600">Double-Sale Prevention</div>
          </motion.div>

          <motion.div {...fadeUp(0.24)} className="p-7 rounded-2xl text-white shadow-lg shadow-[#8DB9F0]/20" style={{ background: 'linear-gradient(145deg, #4a73c2, #6f94d4)' }}>
            <div className="text-3xl sm:text-4xl font-extrabold mb-1">
              <CountUp value={10} duration={1.5} />x
            </div>
            <div className="text-xs sm:text-sm font-semibold text-white/80">Faster Listing Workflow</div>
          </motion.div>
        </div>
      </section>

      {/* 6. HOW IT WORKS - 3 SIMPLE STEPS */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="text-center max-w-2xl mx-auto space-y-3">
          <span className="text-xs font-bold text-[#4a73c2] uppercase tracking-wider bg-[#E9E8F8] px-3 py-1 rounded-full">
            Quick Setup
          </span>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
            How Elister Works in 3 Steps
          </h2>
          <p className="text-slate-600 text-base">
            Get your stores connected and automated in less than two minutes.
          </p>
        </div>

        <div className="relative grid grid-cols-1 md:grid-cols-3 gap-8">
          {/* Connecting flow line between steps, desktop only */}
          <div className="hidden md:block absolute top-[2.1rem] left-[16.6%] right-[16.6%] h-px bg-gradient-to-r from-[#4a73c2] via-[#8DB9F0] to-[#4a73c2] opacity-40 -z-0"></div>

          <motion.div {...fadeUp(0)} className="bg-white p-7 rounded-2xl border border-slate-200/90 shadow-sm relative z-10">
            <div
              className="w-12 h-12 rounded-2xl text-white text-base font-extrabold flex items-center justify-center mb-4 shadow-md"
              style={{ background: 'linear-gradient(135deg, #4a73c2, #8DB9F0)' }}
            >
              01
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-2">Connect Your Accounts</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Authorize your eBay store and connect your reselling accounts in one secure click via official OAuth.
            </p>
          </motion.div>

          <motion.div {...fadeUp(0.1)} className="bg-white p-7 rounded-2xl border border-slate-200/90 shadow-sm relative z-10">
            <div
              className="w-12 h-12 rounded-2xl text-white text-base font-extrabold flex items-center justify-center mb-4 shadow-md"
              style={{ background: 'linear-gradient(135deg, #4a73c2, #8DB9F0)' }}
            >
              02
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-2">Import &amp; Generate with AI</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Import existing listings or snap new photos. Vision AI formats titles, item specifics, and descriptions automatically.
            </p>
          </motion.div>

          <motion.div {...fadeUp(0.2)} className="bg-white p-7 rounded-2xl border border-slate-200/90 shadow-sm relative z-10">
            <div
              className="w-12 h-12 rounded-2xl text-white text-base font-extrabold flex items-center justify-center mb-4 shadow-md"
              style={{ background: 'linear-gradient(135deg, #4a73c2, #8DB9F0)' }}
            >
              03
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-2">Sit Back &amp; Sell</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Elister synchronizes stock every 30 minutes and auto-delists items across all other platforms the instant they sell.
            </p>
          </motion.div>
        </div>
      </section>

      {/* 7. TESTIMONIALS */}
      <section className="relative py-20" style={{ background: 'linear-gradient(180deg, #FFFFFF 0%, #F0F4FC 45%, #E9E8F8 100%)' }}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          <motion.div {...fadeUp(0)} className="text-center max-w-2xl mx-auto space-y-3">
            <span className="text-xs font-bold text-[#4a73c2] uppercase tracking-wider bg-white px-3 py-1 rounded-full shadow-sm">
              Loved By Resellers
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
              Sellers Are Getting Hours Back Every Week
            </h2>
          </motion.div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              {
                name: 'Maria Gonzalez',
                role: 'Poshmark & eBay Reseller',
                text: "I used to spend my whole Sunday relisting the same items on three apps. With eLister I list once and it's live everywhere in minutes. Got my weekends back.",
              },
              {
                name: 'Jordan Pierce',
                role: 'Full-Time eBay Seller',
                text: "The auto-delist alone paid for itself in the first week - no more cancelling orders because something sold on Mercari first. Huge relief.",
              },
              {
                name: 'Aisha Thompson',
                role: 'Vintage & Thrift Reseller',
                text: "Vision AI writing my titles and specifics from a single photo is genuinely wild. What took me 10 minutes per listing now takes under a minute.",
              },
              {
                name: 'Daniel Kim',
                role: 'Multi-Platform Seller',
                text: "Support actually responds fast and the dashboard just makes sense. Switched from juggling spreadsheets to one clean master inventory view.",
              }
            ].map((t, idx) => (
              <motion.div key={t.name} {...fadeUp(idx * 0.08)} className="bg-white rounded-2xl p-6 shadow-sm border border-[#8DB9F0]/15 flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <div className="flex gap-0.5">
                    {[...Array(5)].map((_, i) => (
                      <Star key={i} className="w-4 h-4 fill-[#4a73c2] text-[#4a73c2]" />
                    ))}
                  </div>
                  <Quote className="w-5 h-5 text-[#E9E8F8]" />
                </div>
                <p className="text-sm text-slate-600 leading-relaxed flex-1">{t.text}</p>
                <div className="flex items-center gap-3 pt-3 border-t border-slate-100">
                  <div className="w-9 h-9 rounded-full bg-[#E9E8F8] text-[#4a73c2] flex items-center justify-center text-xs font-bold shrink-0">
                    {t.name.split(' ').map(w => w[0]).join('')}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">{t.name}</p>
                    <p className="text-xs text-slate-400 truncate">{t.role}</p>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* 8. FAQ */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div {...fadeUp(0)} className="text-center max-w-2xl mx-auto space-y-3 mb-10">
          <span className="text-xs font-bold text-[#4a73c2] uppercase tracking-wider bg-[#E9E8F8] px-3 py-1 rounded-full">
            FAQ
          </span>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
            Frequently Asked Questions
          </h2>
        </motion.div>

        <div className="space-y-3">
          {[
            {
              q: 'Which marketplaces does eLister support?',
              a: 'eBay is fully live today with 2-way sync, listing publishing, and real-time sold tracking. Poshmark, Mercari, and Etsy are live and active as well. Amazon and Depop are coming soon.'
            },
            {
              q: 'Is there a free trial, and do I need a credit card?',
              a: 'Yes - you get 10 free AI listings with full auto-delist protection, no credit card required to sign up.'
            },
            {
              q: 'How fast is auto-delisting when an item sells?',
              a: "eLister's background Sold Tracker detects a sale and removes the item from your other connected stores in under 60 seconds, so you don't risk a double-sale or order cancellation."
            },
            {
              q: 'What does Vision AI actually do?',
              a: 'Upload photos of your item and Vision AI analyzes them to suggest a title, brand, category, condition, and item specifics - turning a multi-step manual listing into a single click.'
            },
            {
              q: 'Can I edit a listing once and push it everywhere?',
              a: "Yes. eLister's Master Cross-Listing hub keeps one catalog record per item - update the title, price, photos, or description once and it syncs out to every connected marketplace."
            },
            {
              q: 'Is my marketplace data secure?',
              a: 'Connections to eBay, Poshmark, Mercari, and Etsy use each platform\'s own official authorization flow. Your login credentials for those stores are never stored by eLister.'
            },
            {
              q: 'Can I cancel anytime?',
              a: 'Yes, there is no long-term contract - you can cancel your subscription at any time from your account settings.'
            }
          ].map((item, idx) => {
            const isOpen = openFaqIdx === idx;
            return (
              <motion.div key={item.q} {...fadeUp(idx * 0.04)} className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setOpenFaqIdx(isOpen ? -1 : idx)}
                  className="w-full flex items-center justify-between gap-4 text-left px-5 sm:px-6 py-4 sm:py-5 cursor-pointer"
                >
                  <span className="text-sm sm:text-base font-bold text-slate-900">{item.q}</span>
                  <ChevronDown className={`w-5 h-5 text-[#4a73c2] shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="overflow-hidden"
                    >
                      <p className="px-5 sm:px-6 pb-4 sm:pb-5 text-sm text-slate-600 leading-relaxed">{item.a}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* 9. PRE-FOOTER FINAL CTA */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-12">
        <div className="relative rounded-3xl overflow-hidden bg-gradient-to-br from-[#1e3a6e] via-[#16284f] to-slate-950 text-white p-8 sm:p-12 lg:p-16 shadow-2xl border border-[#4a73c2]/30 text-center space-y-6">
          <div className="max-w-3xl mx-auto space-y-4">
            <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight">
              Ready to Scale Your Reselling Business on Autopilot?
            </h2>
            <p className="text-base sm:text-lg text-[#BFD9F7] max-w-2xl mx-auto">
              Join hundreds of high-volume sellers saving 20+ hours a week. Start your 14-day free trial today.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-2">
            <Link
              to="/register"
              className="w-full sm:w-auto inline-flex items-center justify-center px-8 py-4 rounded-xl text-base font-bold text-[#1e3a6e] bg-white hover:bg-[#E9E8F8] shadow-lg hover:shadow-white/20 transform hover:-translate-y-0.5 transition-all duration-200"
            >
              <span>Get Started Free</span>
              <ArrowRight className="w-5 h-5 ml-2 text-[#1e3a6e]" />
            </Link>

            <Link
              to="/login"
              className="w-full sm:w-auto inline-flex items-center justify-center px-8 py-4 rounded-xl text-base font-semibold text-white bg-white/10 hover:bg-white/20 border border-[#8DB9F0]/30 transition-all duration-200"
            >
              <span>Sign In to Dashboard</span>
            </Link>
          </div>

          <p className="text-xs text-[#BFD9F7]/80 pt-2">
            Free trial includes 10 AI listings & full auto-delist protection. No credit card required.
          </p>
        </div>
      </section>

    </div>
  );
};

export default Home;
