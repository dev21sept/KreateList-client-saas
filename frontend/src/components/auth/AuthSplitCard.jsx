import React, { useRef } from 'react';
import { motion, AnimatePresence, useMotionValue, useTransform } from 'framer-motion';

// Liquid wave edge: both path strings use the exact same command sequence (M, L, C, L, Z with
// the same number of numeric tokens), only the numbers differ - so framer-motion tweens each
// token in place between them, which is what makes the curve "flow" smoothly from one side of
// the card to the other instead of just cross-fading.
const WAVE = {
  // Teal panel fills the RIGHT side; its left boundary bulges into the white side (login mode).
  login: 'M100,0 L45,0 C25,25 65,75 55,100 L100,100 Z',
  // Teal panel fills the LEFT side; its right boundary bulges into the white side (signup mode).
  signup: 'M0,0 L55,0 C75,25 35,75 45,100 L0,100 Z',
};

const WAVE_TRANSITION = { duration: 1.1, ease: [0.65, 0, 0.35, 1] };

const Sphere = ({ className, mx, my, factor, reduceMotion }) => {
  const x = useTransform(mx, (v) => v * factor);
  const y = useTransform(my, (v) => v * factor);
  return (
    <motion.div
      className={`absolute rounded-full bg-teal-500/10 backdrop-blur-sm ${className}`}
      style={reduceMotion ? undefined : { x, y }}
      animate={reduceMotion ? undefined : { y: ['-6%', '6%', '-6%'] }}
      transition={reduceMotion ? undefined : { duration: 6 + factor, repeat: Infinity, ease: 'easeInOut' }}
    />
  );
};

// Brand panel now lives on the plain white side (form fields moved to the colored side), so it
// uses the colored icon/dark text instead of the white-on-teal treatment it used to need.
const BrandPanel = ({ mode, onToggle, reduceMotion, mx, my }) => (
  <div className="relative h-full w-full overflow-hidden flex flex-col items-center justify-center text-center px-8 py-10">
    <Sphere className="w-28 h-28 -top-8 -left-6" mx={mx} my={my} factor={10} reduceMotion={reduceMotion} />
    <Sphere className="w-20 h-20 bottom-10 right-2" mx={mx} my={my} factor={-14} reduceMotion={reduceMotion} />
    <Sphere className="w-14 h-14 top-1/2 left-1/3" mx={mx} my={my} factor={18} reduceMotion={reduceMotion} />

    <img src="/icon.png" alt="" className="h-16 w-auto mb-6" />
    <h3 className="text-2xl font-extrabold text-slate-900 tracking-tight">
      {mode === 'login' ? 'New here?' : 'Already with us?'}
    </h3>
    <p className="mt-3 text-sm text-slate-600 max-w-[26ch]">
      {mode === 'login'
        ? 'Create a free account and start cross-listing in minutes.'
        : 'Sign in to pick up right where you left off.'}
    </p>
    <button
      type="button"
      onClick={onToggle}
      className="mt-7 px-7 py-3 rounded-2xl border-2 border-teal-600 text-teal-700 font-bold text-sm hover:bg-teal-50 transition-colors cursor-pointer"
    >
      {mode === 'login' ? 'Create account' : 'Sign in'}
    </button>
  </div>
);

const AuthSplitCard = ({ mode, onToggle, loginContent, signupContent, reduceMotion }) => {
  const cardRef = useRef(null);
  const mx = useMotionValue(0);
  const my = useMotionValue(0);

  const handlePointerMove = (e) => {
    if (reduceMotion || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    mx.set(((e.clientX - rect.left) / rect.width - 0.5) * 2);
    my.set(((e.clientY - rect.top) / rect.height - 0.5) * 2);
  };

  const brandOnRight = mode === 'login';

  return (
    <div
      ref={cardRef}
      onPointerMove={handlePointerMove}
      className="relative w-full min-h-screen bg-white overflow-hidden"
    >
      {/* Mobile: simple stacked layout, no wave - the split/liquid treatment is a desktop flourish */}
      <div className="md:hidden flex flex-col min-h-screen">
        <div className="bg-gradient-to-br from-teal-700 to-[#062c30] px-8 py-10">
          <BrandPanel mode={mode} onToggle={onToggle} reduceMotion={reduceMotion} mx={mx} my={my} />
        </div>
        <div className="flex-1 p-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={mode}
              initial={reduceMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0, y: -12 }}
              transition={{ duration: 0.25 }}
            >
              {mode === 'login' ? loginContent : signupContent}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Desktop: the liquid split card, full viewport */}
      <div className="hidden md:block relative min-h-screen">
        <svg
          className="absolute inset-0 w-full h-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="authBrandGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#0b6b6e" />
              <stop offset="100%" stopColor="#062c30" />
            </linearGradient>
          </defs>
          <motion.path
            fill="url(#authBrandGrad)"
            initial={false}
            animate={{ d: WAVE[mode] }}
            transition={reduceMotion ? { duration: 0 } : WAVE_TRANSITION}
          />
        </svg>

        {/* Colored (wave-painted) side now holds the form fields */}
        <div className={`absolute top-0 bottom-0 w-1/2 flex items-center ${brandOnRight ? 'right-0' : 'left-0'}`}>
          <AnimatePresence mode="wait">
            <motion.div
              key={mode}
              className="w-full max-w-md mx-auto px-6 sm:px-10 py-10 max-h-full overflow-y-auto"
              initial={reduceMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reduceMotion ? undefined : { opacity: 0 }}
              transition={{ duration: 0.4, delay: reduceMotion ? 0 : 0.35 }}
            >
              {mode === 'login' ? loginContent : signupContent}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Plain white side now holds the brand/logo panel */}
        <div className={`absolute top-0 bottom-0 w-1/2 ${brandOnRight ? 'left-0' : 'right-0'}`}>
          <AnimatePresence mode="wait">
            <motion.div
              key={mode}
              className="h-full"
              initial={reduceMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reduceMotion ? undefined : { opacity: 0 }}
              transition={{ duration: 0.35, delay: reduceMotion ? 0 : 0.15 }}
            >
              <BrandPanel mode={mode} onToggle={onToggle} reduceMotion={reduceMotion} mx={mx} my={my} />
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};

export default AuthSplitCard;
