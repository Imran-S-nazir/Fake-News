import React, { createContext, useCallback, useContext, useEffect, useMemo, useState, ReactNode } from 'react';
import { BookmarkedVerification } from '../types';
import { fetchBookmarks, addBookmark, removeBookmark } from '../services/apiClient';
import { useAuth } from './AuthContext';

interface BookmarksContextType {
  bookmarks: BookmarkedVerification[];
  isLoading: boolean;
  isBookmarked: (verificationId: string) => boolean;
  /** Adds or removes the bookmark; resolves false if the server refused it. */
  toggleBookmark: (verificationId: string) => Promise<boolean>;
  remove: (verificationId: string) => Promise<boolean>;
  refresh: () => Promise<void>;
}

const BookmarksContext = createContext<BookmarksContextType | undefined>(undefined);

/** Loads the signed-in user's bookmarks once and shares them, instead of every result card fetching the list. */
export const BookmarksProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [bookmarks, setBookmarks] = useState<BookmarkedVerification[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!user) {
      setBookmarks([]);
      return;
    }
    setIsLoading(true);
    try {
      setBookmarks(await fetchBookmarks());
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const ids = useMemo(() => new Set(bookmarks.map((b) => b.id)), [bookmarks]);
  const isBookmarked = useCallback((id: string) => ids.has(id), [ids]);

  const remove = useCallback(async (id: string) => {
    const ok = await removeBookmark(id);
    if (ok) setBookmarks((prev) => prev.filter((b) => b.id !== id));
    return ok;
  }, []);

  const toggleBookmark = useCallback(
    async (id: string) => {
      if (ids.has(id)) return remove(id);
      const ok = await addBookmark(id);
      // Reload so the list holds the server's copy of the saved result (with bookmark date)
      if (ok) await refresh();
      return ok;
    },
    [ids, remove, refresh]
  );

  const value = useMemo(
    () => ({ bookmarks, isLoading, isBookmarked, toggleBookmark, remove, refresh }),
    [bookmarks, isLoading, isBookmarked, toggleBookmark, remove, refresh]
  );

  return <BookmarksContext.Provider value={value}>{children}</BookmarksContext.Provider>;
};

export function useBookmarks(): BookmarksContextType {
  const ctx = useContext(BookmarksContext);
  if (!ctx) throw new Error('useBookmarks must be used within a BookmarksProvider');
  return ctx;
}
