import { useEffect } from 'react';
import { usePageGuide, type GuideStep } from '../../contexts/PageGuideContext';

export type { GuideStep };

export interface PageGuideProps {
  id: string;
  title: string;
  description: string;
  steps: GuideStep[];
  tip?: string;
  defaultExpanded?: boolean;
  className?: string;
}

/**
 * Registers the current page's usage guide into PageGuideContext so it can be
 * opened from the compact `?` icon in the top-right Header without cluttering
 * the page content.
 */
export const PageGuide = ({
  id,
  title,
  description,
  steps = [],
  tip,
}: PageGuideProps) => {
  const { setGuide } = usePageGuide();

  useEffect(() => {
    setGuide({ id, title, description, steps, tip });
    return () => {
      setGuide(null);
    };
  }, [id, title, description, steps, tip, setGuide]);

  return null;
};

export default PageGuide;
