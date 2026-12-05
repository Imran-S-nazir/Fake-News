import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { SUPPORTED_LANGUAGES } from '../data/knowledgeBase';
import {
  Lock,
  Mail,
  User as UserIcon,
  ShieldCheck,
  CheckCircle2,
  ArrowRight,
  Eye,
  EyeOff,
  AlertCircle,
  KeyRound,
  Building2,
  Check,
  Sun,
  Moon,
  Search,
  Globe2,
  ScanEye,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';

interface AuthLandingPageProps {
  isDark: boolean;
  setIsDark: (dark: boolean) => void;
}

export const AuthLandingPage: React.FC<AuthLandingPageProps> = ({ isDark, setIsDark }) => {
  const { login, register } = useAuth();

  // Tab State: 'login' | 'register'
  const [tab, setTab] = useState<'login' | 'register'>('login');

  // Form State
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('Fact-Checking Analyst');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  React.useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDark]);

  // Switch tabs cleanly
  const handleSwitchTab = (newTab: 'login' | 'register') => {
    setTab(newTab);
    setError(null);
    setSuccessMessage(null);
  };

  // Password strength calculation
  const getPasswordStrength = (pwd: string) => {
    if (!pwd) return { score: 0, label: 'None', color: 'bg-slate-200 dark:bg-slate-700' };
    let score = 0;
    if (pwd.length >= 6) score += 1;
    if (pwd.length >= 10) score += 1;
    if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1;
    if (/[0-9]/.test(pwd) || /[^A-Za-z0-9]/.test(pwd)) score += 1;

    if (score === 1) return { score: 25, label: 'Weak', color: 'bg-amber-500' };
    if (score === 2) return { score: 50, label: 'Fair', color: 'bg-amber-400' };
    if (score === 3) return { score: 75, label: 'Good', color: 'bg-teal-500' };
    return { score: 100, label: 'Strong', color: 'bg-[#0F766E]' };
  };

  const strength = getPasswordStrength(password);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      if (tab === 'login') {
        if (!email.trim() || !password) {
          throw new Error('Please enter both your email address and password.');
        }
        await login({ email: email.trim(), password });
      } else {
        if (!name.trim() || !email.trim() || !password) {
          throw new Error('Please fill in all required registration fields.');
        }
        if (password.length < 6) {
          throw new Error('Password must be at least 6 characters long.');
        }
        await register({
          name: name.trim(),
          email: email.trim(),
          password,
          role,
        });
      }
    } catch (err: any) {
      setError(err.message || 'An error occurred during authentication.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className={`min-h-screen ${
        isDark ? 'dark bg-[#0F172A] text-[#F8F7F3]' : 'bg-[#F4F6F8] text-[#172033]'
      } transition-colors duration-200 flex flex-col font-sans relative selection:bg-[#0F766E] selection:text-white`}
    >
      {/* Top Floating Mini-Nav */}
      <header className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex items-center justify-between z-10">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#0F766E] text-white flex items-center justify-center font-bold shadow-md shadow-teal-900/20">
            <CheckCircle2 className="w-6 h-6 stroke-[2.5]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-2xl tracking-tight text-[#172033] dark:text-white font-serif">
                TruthCheck
              </span>
              <span className="text-[10px] uppercase font-bold tracking-widest bg-[#0F766E]/15 text-[#0F766E] dark:text-teal-300 px-2 py-0.5 rounded-md">
                Verified Portal
              </span>
            </div>
            <p className="text-xs text-[#64748B] dark:text-slate-400 font-medium">
              Multi-Modal Evidence-Based Fact-Checking Network
            </p>
          </div>
        </div>

        {/* Theme Toggle Button */}
        <button
          id="auth-theme-toggle"
          onClick={() => setIsDark(!isDark)}
          title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          className="p-2.5 rounded-xl border border-[#E2E5E9] dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 backdrop-blur-sm text-[#64748B] hover:text-[#172033] dark:hover:text-white hover:bg-white dark:hover:bg-slate-800 transition cursor-pointer shadow-xs"
        >
          {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
        </button>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 flex items-center justify-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left Column: Product Value & Highlights */}
          <div className="lg:col-span-7 space-y-6 text-left">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800/60 text-[#0F766E] dark:text-teal-300 text-xs font-semibold">
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI-assisted fact-checking with linked evidence</span>
            </div>

            <div className="space-y-3">
              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight font-serif text-[#172033] dark:text-white leading-[1.15]">
                Check Claims Against <span className="text-[#0F766E] dark:text-teal-400">Linked</span> Evidence.
              </h1>
              <p className="text-sm sm:text-base text-[#475569] dark:text-slate-300 max-w-2xl leading-relaxed">
                Welcome to TruthCheck. Sign in or create an account to check claims with AI and live web search, and to inspect images and videos with AI visual review plus pixel checks for images.
              </p>
            </div>

            {/* Feature Highlights Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2">
              <div className="p-4 rounded-xl bg-white dark:bg-slate-800/90 border border-[#E2E5E9] dark:border-slate-700/80 shadow-xs space-y-1.5 transition hover:border-[#0F766E]/50">
                <div className="flex items-center gap-2 text-[#0F766E] dark:text-teal-400 font-bold text-xs">
                  <Search className="w-4 h-4 shrink-0" />
                  <span>Claim Checking with Live Search</span>
                </div>
                <p className="text-xs text-[#64748B] dark:text-slate-400">
                  Searches published fact-checks and the live web for each claim. Every evidence item links to a page retrieved during that check.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-white dark:bg-slate-800/90 border border-[#E2E5E9] dark:border-slate-700/80 shadow-xs space-y-1.5 transition hover:border-[#0F766E]/50">
                <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-bold text-xs">
                  <ScanEye className="w-4 h-4 shrink-0" />
                  <span>Image & Video Inspection</span>
                </div>
                <p className="text-xs text-[#64748B] dark:text-slate-400">
                  AI visual review for signs of editing or AI generation, plus EXIF metadata (JPEG), Error Level Analysis and noise checks for images. Indicators, not proof.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-white dark:bg-slate-800/90 border border-[#E2E5E9] dark:border-slate-700/80 shadow-xs space-y-1.5 transition hover:border-[#0F766E]/50">
                <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold text-xs">
                  <Globe2 className="w-4 h-4 shrink-0" />
                  <span>{SUPPORTED_LANGUAGES.length} Languages</span>
                </div>
                <p className="text-xs text-[#64748B] dark:text-slate-400">
                  Submit claims in {SUPPORTED_LANGUAGES.map((l) => l.name).join(', ')}. Results are written in the same language.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-white dark:bg-slate-800/90 border border-[#E2E5E9] dark:border-slate-700/80 shadow-xs space-y-1.5 transition hover:border-[#0F766E]/50">
                <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-xs">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>Transparent Confidence Scoring</span>
                </div>
                <p className="text-xs text-[#64748B] dark:text-slate-400">
                  Every result shows its reasoning, limitations and linked sources. Confidence is the AI's estimate and drops to LOW when no retrieved source backs the verdict.
                </p>
              </div>
            </div>
          </div>

          {/* Right Column: Dedicated Auth Card (Login & Registration) */}
          <div className="lg:col-span-5 w-full">
            <div
              id="auth-card-container"
              className="bg-white dark:bg-[#1E293B] rounded-3xl shadow-xl border border-[#E2E5E9] dark:border-slate-700/80 overflow-hidden transition-all duration-200"
            >
              {/* Card Banner */}
              <div className="bg-gradient-to-r from-[#0F766E] to-[#115E59] px-6 py-5 text-white">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-teal-200" />
                    <span className="text-xs uppercase font-bold tracking-wider text-teal-100">
                      TruthCheck Security Gate
                    </span>
                  </div>
                  <span className="text-[11px] font-semibold bg-white/20 px-2 py-0.5 rounded-full">
                    {tab === 'login' ? 'Existing Member' : 'New Account'}
                  </span>
                </div>
                <h2 className="text-xl font-bold font-serif text-white mt-1">
                  {tab === 'login' ? 'Sign In to TruthCheck' : 'Create Your Account'}
                </h2>
                <p className="text-xs text-teal-100 mt-1">
                  {tab === 'login'
                    ? 'Authenticate to access the verification tools and forensic history.'
                    : 'Register to begin auditing claims and analyzing media forensics.'}
                </p>
              </div>

              {/* Tab Selector */}
              <div className="flex border-b border-[#E2E5E9] dark:border-slate-800 bg-[#F8F7F3] dark:bg-slate-900/60">
                <button
                  type="button"
                  id="tab-select-login"
                  onClick={() => handleSwitchTab('login')}
                  className={`flex-1 py-3.5 text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border-b-2 ${
                    tab === 'login'
                      ? 'border-[#0F766E] text-[#0F766E] dark:text-teal-400 bg-white dark:bg-[#1E293B]'
                      : 'border-transparent text-[#64748B] hover:text-[#172033] dark:hover:text-slate-200'
                  }`}
                >
                  <KeyRound className="w-4 h-4" />
                  <span>Sign In</span>
                </button>
                <button
                  type="button"
                  id="tab-select-register"
                  onClick={() => handleSwitchTab('register')}
                  className={`flex-1 py-3.5 text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border-b-2 ${
                    tab === 'register'
                      ? 'border-[#0F766E] text-[#0F766E] dark:text-teal-400 bg-white dark:bg-[#1E293B]'
                      : 'border-transparent text-[#64748B] hover:text-[#172033] dark:hover:text-slate-200'
                  }`}
                >
                  <UserIcon className="w-4 h-4" />
                  <span>Register</span>
                </button>
              </div>

              {/* Form Body */}
              <div className="p-6 space-y-4">
                {/* Error Banner */}
                {error && (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300 animate-fadeIn">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                {/* Success Banner */}
                {successMessage && (
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-start gap-2 text-xs text-emerald-700 dark:text-emerald-300 animate-fadeIn">
                    <Check className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{successMessage}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  {/* Name Input (Register Only) */}
                  {tab === 'register' && (
                    <div className="space-y-1.5 text-left">
                      <label className="block text-xs font-semibold text-[#334155] dark:text-slate-300">
                        Full Name <span className="text-rose-500">*</span>
                      </label>
                      <div className="relative">
                        <UserIcon className="w-4 h-4 text-[#64748B] absolute left-3.5 top-3" />
                        <input
                          id="landing-name-input"
                          type="text"
                          required
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          className="w-full pl-10 pr-3.5 py-2.5 text-xs rounded-xl border border-[#E2E5E9] dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[#172033] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 focus:border-[#0F766E] transition"
                        />
                      </div>
                    </div>
                  )}

                  {/* Email Input */}
                  <div className="space-y-1.5 text-left">
                    <label className="block text-xs font-semibold text-[#334155] dark:text-slate-300">
                      Email Address <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#64748B] absolute left-3.5 top-3" />
                      <input
                        id="landing-email-input"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full pl-10 pr-3.5 py-2.5 text-xs rounded-xl border border-[#E2E5E9] dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[#172033] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 focus:border-[#0F766E] transition"
                      />
                    </div>
                  </div>

                  {/* Role Selector (Register Only) */}
                  {tab === 'register' && (
                    <div className="space-y-1.5 text-left">
                      <label className="block text-xs font-semibold text-[#334155] dark:text-slate-300">
                        Primary Role & Focus <span className="text-rose-500">*</span>
                      </label>
                      <div className="relative">
                        <Building2 className="w-4 h-4 text-[#64748B] absolute left-3.5 top-3" />
                        <select
                          id="landing-role-select"
                          value={role}
                          onChange={(e) => setRole(e.target.value)}
                          className="w-full pl-10 pr-3.5 py-2.5 text-xs rounded-xl border border-[#E2E5E9] dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[#172033] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 focus:border-[#0F766E] transition cursor-pointer"
                        >
                          <option value="Fact-Checking Analyst">Fact-Checking Analyst</option>
                          <option value="Investigative Journalist">Investigative Journalist</option>
                          <option value="Academic / OSINT Researcher">Academic / OSINT Researcher</option>
                          <option value="Civic Verifier">Civic Verifier</option>
                          <option value="General Reader">General Reader</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {/* Password Input */}
                  <div className="space-y-1.5 text-left">
                    <label className="block text-xs font-semibold text-[#334155] dark:text-slate-300">
                      Password <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#64748B] absolute left-3.5 top-3" />
                      <input
                        id="landing-password-input"
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full pl-10 pr-10 py-2.5 text-xs rounded-xl border border-[#E2E5E9] dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[#172033] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 focus:border-[#0F766E] transition"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-3 text-[#64748B] hover:text-[#172033] dark:hover:text-white transition cursor-pointer"
                        title={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>

                    {/* Password Strength Indicator (Register) */}
                    {tab === 'register' && password && (
                      <div className="pt-1.5 space-y-1 animate-fadeIn">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#64748B] dark:text-slate-400">Password Strength:</span>
                          <span className="font-bold text-[#172033] dark:text-slate-200">{strength.label}</span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full ${strength.color} transition-all duration-300`}
                            style={{ width: `${strength.score}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Remember Me */}
                  <div className="flex items-center justify-between text-xs pt-1">
                    <label className="flex items-center gap-2 cursor-pointer text-[#64748B] dark:text-slate-400 select-none">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="rounded border-[#CBD5E1] text-[#0F766E] focus:ring-[#0F766E] cursor-pointer"
                      />
                      <span>Keep me signed in on this device</span>
                    </label>
                  </div>

                  {/* Submit Button */}
                  <button
                    type="submit"
                    id="landing-submit-btn"
                    disabled={isSubmitting}
                    className="w-full py-3 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-bold text-xs transition shadow-md shadow-teal-900/10 flex items-center justify-center gap-2 active:scale-98 cursor-pointer disabled:opacity-50"
                  >
                    {isSubmitting ? (
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <>
                        <span>{tab === 'login' ? 'Sign In & Open TruthCheck' : 'Complete Registration & Open App'}</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>

                {/* Footer toggle prompt */}
                <div className="pt-3 text-center border-t border-[#E2E5E9] dark:border-slate-800 text-xs text-[#64748B] dark:text-slate-400">
                  {tab === 'login' ? (
                    <span>
                      Don't have a TruthCheck account?{' '}
                      <button
                        type="button"
                        id="switch-to-register-btn"
                        onClick={() => handleSwitchTab('register')}
                        className="text-[#0F766E] dark:text-teal-400 font-bold hover:underline cursor-pointer"
                      >
                        Register here
                      </button>
                    </span>
                  ) : (
                    <span>
                      Already registered?{' '}
                      <button
                        type="button"
                        id="switch-to-login-btn"
                        onClick={() => handleSwitchTab('login')}
                        className="text-[#0F766E] dark:text-teal-400 font-bold hover:underline cursor-pointer"
                      >
                        Sign in here
                      </button>
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
