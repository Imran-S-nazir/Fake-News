import React, { useState, useRef, useEffect } from 'react';
import {
  Search,
  Tv,
  BarChart3,
  History,
  Info,
  Sun,
  Moon,
  CheckCircle2,
  Newspaper,
  ShieldCheck,
  User as UserIcon,
  LogOut,
  ChevronDown,
  Sparkles,
  Bookmark,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface NavbarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  isDark: boolean;
  setIsDark: (dark: boolean) => void;
  onOpenAbout: () => void;
  historyCount: number;
  bookmarkCount: number;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  isDark,
  setIsDark,
  onOpenAbout,
  historyCount,
  bookmarkCount,
}) => {
  const { user, openLoginModal, logout } = useAuth();
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  const navItems = [
    { id: 'home', label: 'Home', icon: Newspaper },
    { id: 'verify', label: 'Verify', icon: Search },
    { id: 'media', label: 'Media Check', icon: Tv },
    { id: 'sources', label: 'Sources', icon: BarChart3 },
    { id: 'history', label: `History (${historyCount})`, icon: History },
    { id: 'bookmarks', label: `Saved (${bookmarkCount})`, icon: Bookmark },
  ];

  // Close dropdown on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map((n) => n[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  };

  return (
    <header
      id="truthcheck-header"
      className="sticky top-0 z-50 w-full bg-white dark:bg-[#1E293B] border-b border-[#E5E2DA] dark:border-slate-800 px-4 lg:px-8 py-3 transition-colors duration-200 shadow-xs"
    >
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
        {/* Brand Logo & Subtitle */}
        <button
          id="nav-brand-btn"
          onClick={() => setActiveTab('home')}
          className="flex items-center gap-3 text-left group cursor-pointer focus:outline-none"
        >
          <div className="w-9 h-9 rounded-lg bg-[#08C8B5] text-[#0D242B] flex items-center justify-center font-bold shadow-xs group-hover:bg-[#06b4a2] transition-colors">
            <CheckCircle2 className="w-5 h-5 stroke-[2.5]" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-extrabold text-xl tracking-tight text-[#172238] dark:text-white font-serif">
                TruthCheck
              </span>
            </div>
            <p className="text-[11px] text-[#0D5C54] dark:text-teal-400 font-semibold tracking-wide uppercase leading-none hidden sm:block font-mono">
              Evidence-Based Verification
            </p>
          </div>
        </button>

        {/* Desktop Navigation Links */}
        <nav id="desktop-nav-menu" className="hidden lg:flex items-center gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                id={`nav-item-${item.id}`}
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[#08C8B5]/15 text-[#0D5C54] dark:bg-teal-500/20 dark:text-teal-300 font-bold'
                    : 'text-[#374151] dark:text-slate-300 hover:text-[#172238] dark:hover:text-white hover:bg-[#F4F1EA] dark:hover:bg-slate-800'
                }`}
              >
                <Icon className={`w-4 h-4 ${isActive ? 'text-[#0D5C54] dark:text-teal-300' : 'text-[#6B7280]'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}

          {/* About Link */}
          <button
            id="nav-about-btn"
            onClick={onOpenAbout}
            className="flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold text-[#334155] dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            <Info className="w-4 h-4 text-[#64748B]" />
            <span>About</span>
          </button>
        </nav>

        {/* Right Actions: Auth, Get Started Button & Theme Toggle */}
        <div className="flex items-center gap-2.5">
          {/* User Auth Section */}
          {user ? (
            <div className="relative" ref={userMenuRef}>
              <button
                id="user-profile-menu-btn"
                onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                className="flex items-center gap-2 p-1.5 pr-3 rounded-full border border-[#E5E2DA] dark:border-slate-700 bg-white hover:bg-[#F4F1EA] dark:bg-slate-800/80 dark:hover:bg-slate-800 transition cursor-pointer shadow-xs"
              >
                <div className="w-7 h-7 rounded-full bg-[#08C8B5] text-[#0D242B] flex items-center justify-center text-xs font-bold shadow-xs">
                  {getInitials(user.name)}
                </div>
                <div className="text-left hidden sm:block">
                  <div className="text-xs font-bold text-[#172238] dark:text-white leading-tight font-serif">
                    {user.name.split(' ')[0]}
                  </div>
                  <div className="text-[10px] text-[#0D5C54] dark:text-teal-400 font-medium leading-none font-mono">
                    {user.role}
                  </div>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-[#6B7280] ml-0.5" />
              </button>

              {/* User Dropdown Menu */}
              {isUserMenuOpen && (
                <div
                  id="user-dropdown-menu"
                  className="absolute right-0 mt-2 w-64 rounded-2xl bg-white dark:bg-[#1E293B] border border-[#E5E2DA] dark:border-slate-700 shadow-xl py-2 z-50 animate-fadeIn"
                >
                  <div className="px-4 py-2.5 border-b border-[#E5E2DA] dark:border-slate-800">
                    <div className="font-bold text-xs text-[#172238] dark:text-white font-serif">{user.name}</div>
                    <div className="text-[11px] text-[#6B7280] dark:text-slate-400 truncate font-mono">{user.email}</div>
                    <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#08C8B5]/15 text-[#0D5C54] dark:text-teal-300 text-[10px] font-semibold border border-[#08C8B5]/30">
                      <ShieldCheck className="w-3 h-3 text-[#08C8B5]" />
                      <span>{user.role}</span>
                    </div>
                  </div>

                  <div className="py-1">
                    <button
                      onClick={() => {
                        setActiveTab('history');
                        setIsUserMenuOpen(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-[#334155] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/80 transition cursor-pointer"
                    >
                      <History className="w-4 h-4 text-[#64748B]" />
                      <span>My Verification Audits</span>
                    </button>
                    <button
                      id="user-menu-bookmarks-btn"
                      onClick={() => {
                        setActiveTab('bookmarks');
                        setIsUserMenuOpen(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-[#334155] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/80 transition cursor-pointer"
                    >
                      <Bookmark className="w-4 h-4 text-[#64748B]" />
                      <span>Saved Analyses ({bookmarkCount})</span>
                    </button>
                  </div>

                  <div className="border-t border-[#E2E5E9] dark:border-slate-800 pt-1">
                    <button
                      id="logout-btn"
                      onClick={async () => {
                        setIsUserMenuOpen(false);
                        await logout();
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition cursor-pointer font-semibold"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <button
              id="nav-signin-btn"
              onClick={openLoginModal}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E5E9] dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[#172033] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 text-xs font-semibold transition cursor-pointer"
            >
              <UserIcon className="w-3.5 h-3.5 text-[#0F766E] dark:text-teal-400" />
              <span>Sign In</span>
            </button>
          )}

          {/* Quick Action Button */}
          <button
            id="get-started-header-btn"
            onClick={() => setActiveTab('verify')}
            className="px-3.5 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white font-bold text-xs transition shadow-sm active:scale-95 cursor-pointer hidden sm:flex items-center gap-1.5"
          >
            <span>Verify Claim</span>
          </button>

          {/* Theme Toggle */}
          <button
            id="theme-toggle-btn"
            onClick={() => setIsDark(!isDark)}
            title={isDark ? 'Switch to Light Editorial Theme' : 'Switch to Dark Theme'}
            className="p-2 rounded-lg text-[#64748B] hover:text-[#172033] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Scrolling Navigation */}
      <div className="flex lg:hidden overflow-x-auto gap-1.5 pt-2.5 pb-1 scrollbar-none border-t border-[#E2E5E9] dark:border-slate-800 mt-2">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              id={`mobile-nav-${item.id}`}
              onClick={() => setActiveTab(item.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap font-semibold transition shrink-0 ${
                isActive
                  ? 'bg-[#0F766E]/15 text-[#0F766E] dark:bg-teal-500/20 dark:text-teal-300'
                  : 'text-[#64748B] hover:text-[#172033] dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          onClick={onOpenAbout}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap font-semibold text-[#64748B] hover:text-[#172033] shrink-0"
        >
          <Info className="w-3.5 h-3.5" />
          <span>About</span>
        </button>
      </div>
    </header>
  );
};
