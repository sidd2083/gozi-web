'use client';

import React, { createContext, useContext, useState, useCallback, useRef } from 'react';

interface LoadingBarContextValue {
  isLoading: boolean;
  startLoading: () => void;
  stopLoading: () => void;
  withLoading: <T>(fn: () => Promise<T>) => Promise<T>;
}

const LoadingBarContext = createContext<LoadingBarContextValue>({
  isLoading: false,
  startLoading: () => {},
  stopLoading: () => {},
  withLoading: async (fn) => fn(),
});

export const LoadingBarProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const activeCountRef = useRef(0);
  const [isLoading, setIsLoading] = useState(false);

  const startLoading = useCallback(() => {
    activeCountRef.current += 1;
    setIsLoading(true);
  }, []);

  const stopLoading = useCallback(() => {
    activeCountRef.current = Math.max(0, activeCountRef.current - 1);
    if (activeCountRef.current === 0) {
      setIsLoading(false);
    }
  }, []);

  const withLoading = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T> => {
      startLoading();
      try {
        return await fn();
      } finally {
        stopLoading();
      }
    },
    [startLoading, stopLoading]
  );

  return (
    <LoadingBarContext.Provider value={{ isLoading, startLoading, stopLoading, withLoading }}>
      {isLoading && (
        <div
          aria-label="Loading"
          className="fixed top-0 left-0 right-0 z-[9999] h-1 bg-emerald-100 overflow-hidden pointer-events-none"
        >
          <div className="h-full w-1/3 bg-gradient-to-r from-[#F26A1B] via-[#25A689] to-[#F26A1B] animate-[gozi-loading-slide_1s_ease-in-out_infinite]" />
        </div>
      )}
      <style jsx global>{`
        @keyframes gozi-loading-slide {
          0% {
            transform: translateX(-100%);
          }
          100% {
            transform: translateX(400%);
          }
        }
      `}</style>
      {children}
    </LoadingBarContext.Provider>
  );
};

export const useGlobalLoading = () => useContext(LoadingBarContext);
