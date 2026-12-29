import React, { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Eye, EyeOff, Lock, Mail, User, Phone, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getLandingUrl } from '../utils/urls';
import { useReducedMotion } from '../hooks/useReducedMotion';
import Button from '../components/ui/Button';
import AuthSplitCard from '../components/auth/AuthSplitCard';

const OtpCard = ({ email, otpCode, setOtpCode, error, resendSuccess, loading, onSubmit, onResend }) => (
  <div className="bg-white p-8 md:p-10 rounded-3xl shadow-xl shadow-slate-200/50 border border-slate-100">
    <div className="text-center mb-8">
      <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">Verify your email</h2>
      <p className="mt-2 text-slate-600 text-sm">Enter the 6-digit OTP code sent to <span className="font-semibold text-teal-600">{email}</span></p>
    </div>
    <form onSubmit={onSubmit} className="space-y-6">
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-100 text-rose-600 text-sm font-bold rounded-xl text-center animate-shake">
          {error}
        </div>
      )}
      {resendSuccess && (
        <div className="p-4 bg-emerald-50 border border-emerald-100 text-emerald-600 text-sm font-bold rounded-xl text-center animate-shake">
          {resendSuccess}
        </div>
      )}
      <div className="space-y-2">
        <label className="text-sm font-semibold text-slate-700 ml-1">OTP Verification Code</label>
        <input
          type="text"
          maxLength={6}
          required
          value={otpCode}
          onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
          placeholder="123456"
          className="input-field text-center font-bold tracking-[8px] text-2xl w-full"
        />
      </div>
      <Button
        type="submit"
        variant="primary"
        size="lg"
        loading={loading}
        disabled={otpCode.length !== 6}
        className="w-full py-4 text-base rounded-2xl"
      >
        {loading ? 'Verifying...' : 'Verify & Continue'}
      </Button>
    </form>
    <div className="mt-8 pt-8 border-t border-slate-100 text-center">
      <p className="text-slate-600 text-sm">
        Didn't receive the code?{' '}
        <button onClick={onResend} className="text-teal-600 font-bold hover:underline cursor-pointer">
          Resend OTP
        </button>
      </p>
    </div>
  </div>
);

const AuthPage = () => {
  const { login, signup, verifyOtp, resendOtp } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const reduceMotion = useReducedMotion();

  const mode = location.pathname.startsWith('/signup') ? 'signup' : 'login';
  const toggleMode = () => navigate(mode === 'login' ? '/signup' : '/login', { replace: true });

  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showOtp, setShowOtp] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [registeredEmail, setRegisteredEmail] = useState('');
  const [resendSuccess, setResendSuccess] = useState('');

  const [loginData, setLoginData] = useState({ email: '', password: '', rememberMe: false });
  const [signupData, setSignupData] = useState({
    firstName: '', lastName: '', email: '', phone: '', password: '', confirmPassword: '', referralCode: '', terms: false
  });

  React.useEffect(() => {
    try {
      const saved = localStorage.getItem('elister_affiliate_code');
      if (saved) setSignupData((prev) => ({ ...prev, referralCode: saved }));
    } catch (e) { /* ignore */ }
  }, []);

  // Pre-fills from the home page's hero lead-capture form (?firstName=&email=).
  React.useEffect(() => {
    const firstName = searchParams.get('firstName');
    const email = searchParams.get('email');
    if (firstName || email) {
      setSignupData((prev) => ({
        ...prev,
        ...(firstName ? { firstName } : {}),
        ...(email ? { email } : {}),
      }));
    }
  }, [searchParams]);

  const handleLoginChange = (e) => {
    const { name, value, type, checked } = e.target;
    setLoginData((prev) => ({ ...prev, [name]: type === 'checkbox' ? checked : value }));
  };
  const handleSignupChange = (e) => {
    const { name, value, type, checked } = e.target;
    setSignupData((prev) => ({ ...prev, [name]: type === 'checkbox' ? checked : value }));
  };

  const routeAfterAuth = (user) => {
    const queryParams = new URLSearchParams(window.location.search);
    const plan = queryParams.get('plan');
    const cycle = queryParams.get('cycle');
    if (user?.role === 'admin') navigate('/admin');
    else if (plan) navigate(`/checkout?plan=${plan}&cycle=${cycle || 'monthly'}`);
    else if (user?.subscription?.status !== 'active') navigate('/subscription');
    else navigate('/dashboard');
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const data = await login(loginData.email, loginData.password);
      if (data.verificationRequired) {
        setRegisteredEmail(loginData.email);
        setShowOtp(true);
      } else {
        routeAfterAuth(data.user);
      }
    } catch (err) {
      if (err.response?.data?.verificationRequired) {
        setRegisteredEmail(loginData.email);
        setShowOtp(true);
      } else {
        setError(err.response?.data?.message || 'Login failed. Please check your credentials.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSignupSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    if (signupData.password !== signupData.confirmPassword) {
      setError('Passwords do not match');
      setLoading(false);
      return;
    }
    try {
      const data = await signup({
        firstName: signupData.firstName,
        lastName: signupData.lastName,
        email: signupData.email,
        phone: signupData.phone,
        password: signupData.password,
        affiliateCode: signupData.referralCode.trim(),
      });
      if (data.verificationRequired) {
        setRegisteredEmail(signupData.email);
        setShowOtp(true);
      } else {
        routeAfterAuth(data.user);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Signup failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setResendSuccess('');
    try {
      const data = await verifyOtp(registeredEmail, otpCode);
      routeAfterAuth(data.user);
    } catch (err) {
      setError(err.response?.data?.message || 'OTP verification failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    setError('');
    setResendSuccess('');
    try {
      await resendOtp(registeredEmail);
      setResendSuccess('Verification OTP code resent successfully!');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to resend OTP.');
    }
  };

  if (showOtp) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 py-12 px-4 sm:px-6 lg:px-8 relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-full -z-10">
          <div className="absolute top-[-20%] left-[-10%] w-[50%] h-[50%] bg-teal-100/40 blur-[120px] rounded-full"></div>
          <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-teal-100/40 blur-[120px] rounded-full"></div>
        </div>
        <motion.div
          initial={reduceMotion ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: reduceMotion ? 0 : 0.4 }}
          className="max-w-md w-full"
        >
          <OtpCard
            email={registeredEmail}
            otpCode={otpCode}
            setOtpCode={setOtpCode}
            error={error}
            resendSuccess={resendSuccess}
            loading={loading}
            onSubmit={handleVerifyOtp}
            onResend={handleResendOtp}
          />
        </motion.div>
      </div>
    );
  }

  const loginContent = (
    <form onSubmit={handleLoginSubmit} className="space-y-5">
      <div>
        <a href={getLandingUrl('/')} className="inline-flex items-center mb-4">
          <img src="/logo_vertical.png" alt="Elister.ai" className="h-14 w-auto object-contain" />
        </a>
        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">Welcome back</h2>
        <p className="mt-1 text-slate-600 text-sm">Please enter your details to sign in.</p>
      </div>
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-100 text-rose-600 text-sm font-bold rounded-xl text-center animate-shake">
          {error}
        </div>
      )}
      <div className="space-y-2">
        <label className="text-sm font-semibold text-slate-700 ml-1">Email Address</label>
        <div className="relative">
          <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
          <input
            type="email" name="email" required value={loginData.email} onChange={handleLoginChange}
            placeholder="john@example.com" className="input-field pl-12"
          />
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between ml-1">
          <label className="text-sm font-semibold text-slate-700">Password</label>
          <Link to="/forgot-password" className="text-xs font-bold text-teal-600 hover:underline">Forgot password?</Link>
        </div>
        <div className="relative">
          <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
          <input
            type={showPassword ? 'text' : 'password'} name="password" required value={loginData.password}
            onChange={handleLoginChange} placeholder="••••••••" className="input-field pl-12"
          />
          <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
            {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
          </button>
        </div>
      </div>
      <div className="flex items-center">
        <input
          id="rememberMe" name="rememberMe" type="checkbox" checked={loginData.rememberMe}
          onChange={handleLoginChange} className="w-4 h-4 text-teal-600 border-slate-300 rounded focus:ring-teal-500"
        />
        <label htmlFor="rememberMe" className="ml-3 block text-sm text-slate-600">Remember me for 30 days</label>
      </div>
      <Button
        type="submit" variant="primary" size="lg" loading={loading}
        iconRight={!loading && <ArrowRight className="w-4 h-4" />} className="w-full py-4 text-base rounded-2xl"
      >
        {loading ? 'Signing in...' : 'Sign In'}
      </Button>
    </form>
  );

  const signupContent = (
    <form onSubmit={handleSignupSubmit} className="space-y-5">
      <div>
        <a href={getLandingUrl('/')} className="inline-flex items-center mb-4">
          <img src="/logo_vertical.png" alt="Elister.ai" className="h-14 w-auto object-contain" />
        </a>
        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">Create your account</h2>
        <p className="mt-1 text-slate-600 text-sm">Start your 14-day free trial. No credit card required.</p>
      </div>
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-100 text-rose-600 text-sm font-bold rounded-xl text-center">
          {error}
        </div>
      )}
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <label className="text-sm font-semibold text-slate-700 ml-1">First Name</label>
          <div className="relative">
            <User className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
            <input type="text" name="firstName" required value={signupData.firstName} onChange={handleSignupChange} placeholder="John" className="input-field pl-12" />
          </div>
        </div>
        <div className="space-y-2">
          <label className="text-sm font-semibold text-slate-700 ml-1">Last Name</label>
          <div className="relative">
            <User className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
            <input type="text" name="lastName" required value={signupData.lastName} onChange={handleSignupChange} placeholder="Doe" className="input-field pl-12" />
          </div>
        </div>
      </div>
      <div className="space-y-2">
        <label className="text-sm font-semibold text-slate-700 ml-1">Email Address</label>
        <div className="relative">
          <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
          <input type="email" name="email" required value={signupData.email} onChange={handleSignupChange} placeholder="john@example.com" className="input-field pl-12" />
        </div>
      </div>
      <div className="space-y-2">
        <label className="text-sm font-semibold text-slate-700 ml-1">Phone Number (Optional)</label>
        <div className="relative">
          <Phone className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
          <input type="tel" name="phone" value={signupData.phone} onChange={handleSignupChange} placeholder="+1 (555) 000-0000" className="input-field pl-12" />
        </div>
      </div>
      <div className="space-y-2">
        <label className="text-sm font-semibold text-slate-700 ml-1">Referral Code (Optional)</label>
        <input
          type="text" name="referralCode" value={signupData.referralCode} onChange={handleSignupChange}
          placeholder="e.g. RAMAYALI" className="input-field" style={{ textTransform: 'uppercase' }}
        />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <label className="text-sm font-semibold text-slate-700 ml-1">Password</label>
          <div className="relative">
            <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
            <input
              type={showPassword ? 'text' : 'password'} name="password" required value={signupData.password}
              onChange={handleSignupChange} placeholder="••••••••" className="input-field pl-12"
            />
            <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
              {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
            </button>
          </div>
        </div>
        <div className="space-y-2">
          <label className="text-sm font-semibold text-slate-700 ml-1">Confirm Password</label>
          <div className="relative">
            <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
            <input type="password" name="confirmPassword" required value={signupData.confirmPassword} onChange={handleSignupChange} placeholder="••••••••" className="input-field pl-12" />
          </div>
        </div>
      </div>
      <div className="flex items-start">
        <input
          id="terms" name="terms" type="checkbox" required checked={signupData.terms}
          onChange={handleSignupChange} className="w-4 h-4 mt-0.5 text-teal-600 border-slate-300 rounded focus:ring-teal-500"
        />
        <label htmlFor="terms" className="ml-3 block text-xs text-slate-600">
          I agree to the <Link to="/terms-conditions" className="text-teal-600 font-medium hover:underline">Terms of Service</Link>, <Link to="/privacy-policy" className="text-teal-600 font-medium hover:underline">Privacy Policy</Link>, <Link to="/refund-policy" className="text-teal-600 font-medium hover:underline">Refund Policy</Link>, and <Link to="/shipping-policy" className="text-teal-600 font-medium hover:underline">Shipping &amp; Delivery Policy</Link>
        </label>
      </div>
      <Button
        type="submit" variant="primary" size="lg" loading={loading}
        iconRight={!loading && <ArrowRight className="w-4 h-4" />} className="w-full py-4 text-base rounded-2xl"
      >
        {loading ? 'Creating account...' : 'Create Account'}
      </Button>
    </form>
  );

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 py-10 px-4 sm:px-6 lg:px-8 relative overflow-hidden">
      <div className="absolute top-0 left-0 w-full h-full -z-10">
        <div className="absolute top-[-20%] right-[-10%] w-[50%] h-[50%] bg-teal-100/40 blur-[120px] rounded-full"></div>
        <div className="absolute bottom-[-10%] left-[-10%] w-[40%] h-[40%] bg-teal-100/40 blur-[120px] rounded-full"></div>
      </div>
      <AuthSplitCard
        mode={mode}
        onToggle={toggleMode}
        loginContent={loginContent}
        signupContent={signupContent}
        reduceMotion={reduceMotion}
      />
    </div>
  );
};

export default AuthPage;
