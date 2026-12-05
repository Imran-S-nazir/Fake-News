import React, { useState, useEffect } from 'react';
import { Navbar } from './components/Navbar';
import { HeroSection } from './components/HeroSection';
import { UniversalVerifier } from './components/UniversalVerifier';
import { MediaForensicsView } from './components/MediaForensicsView';
import { SocialScannerView } from './components/SocialScannerView';
import { MultilingualHub } from './components/MultilingualHub';
import { SourceIntelligenceView } from './components/SourceIntelligenceView';
import { VerificationBotView } from './components/VerificationBotView';
import { HistoryView } from './components/HistoryView';
import { BookmarksView } from './components/BookmarksView';
import { BookmarksProvider, useBookmarks } from './context/BookmarksContext';
import { AboutMethodologyModal } from './components/AboutMethodologyModal';
import { AuthLandingPage } from './components/AuthLandingPage';
import { AuthProvider, useAuth } from './context/AuthContext';
import { VerificationResult } from './types';
import { fetchHistory, deleteHistoryItem, clearAllHistory, checkHealth } from './services/apiClient';
import { CheckCircle2 } from 'lucide-react';

function AppContent() {
  const { user, isLoading } = useAuth();
  const { bookmarks, refresh: refreshBookmarks } = useBookmarks();
  const [activeTab, setActiveTab] = useState('home');
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('truthcheck_theme');
      if (saved) return saved === 'dark';
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [history, setHistory] = useState<VerificationResult[]>([]);
  const [initialVerifierQuery, setInitialVerifierQuery] = useState<string | undefined>(undefined);
  const [serverHealth, setServerHealth] = useState<{ status: string; geminiConfigured: boolean }>({
    status: 'ok',
    geminiConfigured: false,
  });

  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    try {
      localStorage.setItem('truthcheck_theme', isDark ? 'dark' : 'light');
    } catch {
      // storage unavailable
    }
  }, [isDark]);

  useEffect(() => {
    if (user) {
      // Load health check & user verification history on authentication
      checkHealth().then(setServerHealth);
      fetchHistory().then(setHistory);
    } else {
      setHistory([]);
    }
  }, [user]);

  const handleStartVerify = (sampleQuery?: string) => {
    if (sampleQuery) {
      setInitialVerifierQuery(sampleQuery);
    }
    setActiveTab('verify');
  };

  const handleSaveResult = (newResult: VerificationResult) => {
    setHistory((prev) => [newResult, ...prev.filter((item) => item.id !== newResult.id)]);
  };

  const handleDeleteHistory = async (id: string) => {
    const previous = history;
    setHistory((prev) => prev.filter((item) => item.id !== id));
    if (!(await deleteHistoryItem(id))) setHistory(previous);
    // Deleting a record also deletes any bookmark of it on the server
    refreshBookmarks();
  };

  const handleClearHistory = async () => {
    setHistory([]);
    await clearAllHistory();
    refreshBookmarks();
  };

  // Loading state while checking existing session token
  if (isLoading) {
    return (
      <div className={`min-h-screen flex items-center justify-center ${isDark ? 'bg-[#0F172A] text-white' : 'bg-[#F4F6F8] text-[#172033]'}`}>
        <div className="text-center space-y-4 animate-fadeIn">
          <div className="w-12 h-12 rounded-2xl bg-[#0F766E] text-white flex items-center justify-center mx-auto shadow-lg shadow-teal-900/20 animate-pulse">
            <CheckCircle2 className="w-7 h-7 stroke-[2.5]" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-bold font-serif">TruthCheck</h2>
            <p className="text-xs text-[#64748B] dark:text-slate-400">Initializing secure session...</p>
          </div>
          <div className="w-6 h-6 border-2 border-[#0F766E]/30 border-t-[#0F766E] rounded-full animate-spin mx-auto" />
        </div>
      </div>
    );
  }

  // If user is not authenticated, display the dedicated Registration & Login page first
  if (!user) {
    return <AuthLandingPage isDark={isDark} setIsDark={setIsDark} />;
  }

  // Main Application once authenticated
  return (
    <div className={`min-h-screen ${isDark ? 'dark bg-[#0F172A] text-[#F7F5F0]' : 'bg-[#F7F5F0] text-[#172238]'} transition-colors duration-200 flex flex-col font-sans`}>
      {/* Top Navigation */}
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isDark={isDark}
        setIsDark={setIsDark}
        onOpenAbout={() => setIsAboutOpen(true)}
        historyCount={history.length}
        bookmarkCount={bookmarks.length}
      />

      {/* Main Content View Switcher */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {activeTab === 'home' && (
          <div className="space-y-12 animate-fadeIn">
            <HeroSection onStartVerify={handleStartVerify} onNavigate={setActiveTab} />
            <div className="pt-8 border-t border-[#E5E2DA] dark:border-slate-800">
              <UniversalVerifier
                initialQuery={initialVerifierQuery}
                onInspectMediaTab={() => setActiveTab('media')}
                onSaveResult={handleSaveResult}
              />
            </div>
          </div>
        )}

        {activeTab === 'verify' && (
          <div className="animate-fadeIn">
            <UniversalVerifier
              initialQuery={initialVerifierQuery}
              onInspectMediaTab={() => setActiveTab('media')}
              onSaveResult={handleSaveResult}
            />
          </div>
        )}

        {activeTab === 'media' && (
          <div className="animate-fadeIn">
            <MediaForensicsView />
          </div>
        )}

        {activeTab === 'social' && (
          <div className="animate-fadeIn">
            <SocialScannerView />
          </div>
        )}

        {activeTab === 'multilingual' && (
          <div className="animate-fadeIn">
            <MultilingualHub />
          </div>
        )}

        {activeTab === 'sources' && (
          <div className="animate-fadeIn">
            <SourceIntelligenceView />
          </div>
        )}

        {activeTab === 'bot' && (
          <div className="animate-fadeIn">
            <VerificationBotView />
          </div>
        )}

        {activeTab === 'history' && (
          <div className="animate-fadeIn">
            <HistoryView
              history={history}
              onDeleteItem={handleDeleteHistory}
              onClearAll={handleClearHistory}
            />
          </div>
        )}

        {activeTab === 'bookmarks' && (
          <div className="animate-fadeIn">
            <BookmarksView onGoToVerify={() => setActiveTab('verify')} />
          </div>
        )}
      </main>

      {/* Methodology & Safety Modal */}
      <AboutMethodologyModal isOpen={isAboutOpen} onClose={() => setIsAboutOpen(false)} />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BookmarksProvider>
        <AppContent />
      </BookmarksProvider>
    </AuthProvider>
  );
}

