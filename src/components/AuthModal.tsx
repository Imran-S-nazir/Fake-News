import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  X,
  Lock,
  Mail,
  User,
  ShieldCheck,
  CheckCircle2,
  ArrowRight,
  Eye,
  EyeOff,
  Sparkles,
  AlertCircle,
  KeyRound,
  Building2,
  Check,
} from 'lucide-react';

export const AuthModal: React.FC = () => {
  const {
    isAuthModalOpen,
    authModalTab,
    closeAuthModal,
    openLoginModal,
    openRegisterModal,
    login,
    register,
  } = useAuth();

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

  // Reset errors and fields on modal tab switch or open
  useEffect(() => {
    setError(null);
    setSuccessMessage(null);
  }, [authModalTab, isAuthModalOpen]);

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isAuthModalOpen) {
        closeAuthModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAuthModalOpen]);

  if (!isAuthModalOpen) return null;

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
      if (authModalTab === 'login') {
        if (!email.trim() || !password) {
          throw new Error('Please fill in all required fields.');
        }
        await login({ email: email.trim(), password });
      } else {
        if (!name.trim() || !email.trim() || !password) {
          throw new Error('Please fill in all required fields.');
        }
        if (password.length < 6) {
          throw new Error('Password must be at least 6 characters.');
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
      id="auth-modal-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fadeIn"
      onClick={closeAuthModal}
    >
      <div
        id="auth-modal-content"
        className="relative w-full max-w-md bg-white dark:bg-[#1E293B] rounded-2xl shadow-2xl border border-[#E2E5E9] dark:border-slate-700/80 overflow-hidden transition-colors"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Top Header Banner */}
        <div className="bg-gradient-to-r from-[#0F766E] to-[#115E59] px-6 py-5 text-white relative">
          <button
            id="auth-modal-close-btn"
            onClick={closeAuthModal}
            className="absolute top-4 right-4 p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2.5 mb-1.5">
            <div className="w-8 h-8 rounded-lg bg-white/20 flex items-center justify-center">
              <CheckCircle2 className="w-5 h-5 text-white stroke-[2.5]" />
            </div>
            <span className="font-serif font-bold text-lg tracking-tight">TruthCheck</span>
            <span className="text-[10px] uppercase font-semibold bg-white/20 px-2 py-0.5 rounded tracking-wider">
              Secure Access
            </span>
          </div>
          <p className="text-xs text-teal-100 font-medium">
            {authModalTab === 'login'
              ? 'Sign in to sync your verified claims, forensics audit history, and bookmarks.'
              : 'Join the TruthCheck fact-checking and investigative network.'}
          </p>
        </div>

        {/* Tab Switcher */}
        <div className="flex border-b border-[#E2E5E9] dark:border-slate-800 bg-[#F8F7F3] dark:bg-slate-900/50">
          <button
            id="tab-btn-login"
            onClick={openLoginModal}
            className={`flex-1 py-3 text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border-b-2 ${
              authModalTab === 'login'
                ? 'border-[#0F766E] text-[#0F766E] dark:text-teal-400 bg-white dark:bg-[#1E293B]'
                : 'border-transparent text-[#64748B] hover:text-[#172033] dark:hover:text-slate-200'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Sign In</span>
          </button>
          <button
            id="tab-btn-register"
            onClick={openRegisterModal}
            className={`flex-1 py-3 text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border-b-2 ${
              authModalTab === 'register'
                ? 'border-[#0F766E] text-[#0F766E] dark:text-teal-400 bg-white dark:bg-[#1E293B]'
                : 'border-transparent text-[#64748B] hover:text-[#172033] dark:hover:text-slate-200'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>Create Account</span>
          </button>
        </div>

        {/* Form Body */}
        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Error Banner */}
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300 animate-fadeIn">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Success Banner */}
          {successMessage && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-start gap-2.5 text-xs text-emerald-700 dark:text-emerald-300 animate-fadeIn">
              <Check className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMessage}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Name Input (Register Only) */}
            {authModalTab === 'register' && (
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-300">
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#64748B] absolute left-3 top-3" />
                  <input
                    id="auth-name-input"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-[#E2E5E9] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#172033] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 focus:border-[#0F766E] transition"
                  />
                </div>
              </div>
            )}

            {/* Email Input */}
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[#334155] dark:text-slate-300">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#64748B] absolute left-3 top-3" />
                <input
                  id="auth-email-input"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-[#E2E5E9] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#172033] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 focus:border-[#0F766E] transition"
                />
              </div>
            </div>

            {/* Role Selector (Register Only) */}
            {authModalTab === 'register' && (
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-300">
                  Primary Role & Focus
                </label>
                <div className="relative">
                  <Building2 className="w-4 h-4 text-[#64748B] absolute left-3 top-3" />
                  <select
                    id="auth-role-select"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-[#E2E5E9] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#172033] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 focus:border-[#0F766E] transition"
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
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[#334155] dark:text-slate-300">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#64748B] absolute left-3 top-3" />
                <input
                  id="auth-password-input"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-9 pr-9 py-2 text-xs rounded-xl border border-[#E2E5E9] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#172033] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 focus:border-[#0F766E] transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-2.5 text-[#64748B] hover:text-[#172033] dark:hover:text-white transition cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {/* Password Strength Indicator (Register) */}
              {authModalTab === 'register' && password && (
                <div className="pt-1.5 space-y-1 animate-fadeIn">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-[#64748B] dark:text-slate-400">Password Strength:</span>
                    <span className="font-bold text-[#172033] dark:text-slate-200">{strength.label}</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full ${strength.color} transition-all duration-300`}
                      style={{ width: `${strength.score}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Remember Me / Terms */}
            <div className="flex items-center justify-between text-xs pt-1">
              <label className="flex items-center gap-2 cursor-pointer text-[#64748B] dark:text-slate-400 select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#0F766E] focus:ring-[#0F766E] cursor-pointer"
                />
                <span>Remember me on this browser</span>
              </label>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              id="auth-submit-btn"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-bold text-xs transition shadow-sm flex items-center justify-center gap-2 active:scale-98 cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? (
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  <span>{authModalTab === 'login' ? 'Sign In to TruthCheck' : 'Create Account'}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {/* Footer note */}
          <div className="pt-2 text-center border-t border-[#E2E5E9] dark:border-slate-800 text-[11px] text-[#64748B] dark:text-slate-400">
            {authModalTab === 'login' ? (
              <span>
                Don't have an account?{' '}
                <button
                  type="button"
                  onClick={openRegisterModal}
                  className="text-[#0F766E] dark:text-teal-400 font-bold hover:underline cursor-pointer"
                >
                  Create one here
                </button>
              </span>
            ) : (
              <span>
                Already registered?{' '}
                <button
                  type="button"
                  onClick={openLoginModal}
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
  );
};
