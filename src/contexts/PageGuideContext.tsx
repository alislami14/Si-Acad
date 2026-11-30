import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

export interface GuideStep {
  title: string;
  description: string;
}

export interface PageGuideData {
  id: string;
  title: string;
  description: string;
  steps: GuideStep[];
  tip?: string;
}

interface PageGuideContextValue {
  guide: PageGuideData | null;
  isOpen: boolean;
  setGuide: (guide: PageGuideData | null) => void;
  openGuide: () => void;
  closeGuide: () => void;
}

const PageGuideContext = createContext<PageGuideContextValue | undefined>(undefined);

export const PageGuideProvider = ({ children }: { children: ReactNode }) => {
  const [guide, setGuideState] = useState<PageGuideData | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  const setGuide = useCallback((next: PageGuideData | null) => {
    setGuideState(next);
    if (!next) {
      setIsOpen(false);
    }
  }, []);

  const openGuide = useCallback(() => setIsOpen(true), []);
  const closeGuide = useCallback(() => setIsOpen(false), []);

  return (
    <PageGuideContext.Provider value={{ guide, isOpen, setGuide, openGuide, closeGuide }}>
      {children}
    </PageGuideContext.Provider>
  );
};

export const usePageGuide = () => {
  const ctx = useContext(PageGuideContext);
  if (!ctx) {
    throw new Error('usePageGuide must be used within PageGuideProvider');
  }
  return ctx;
};
