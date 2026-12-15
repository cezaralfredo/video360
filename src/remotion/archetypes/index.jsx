import React from 'react';
import { HeroBroll } from './HeroBroll';
import { BigStat } from './BigStat';
import { BulletChecklist } from './BulletChecklist';
import { SplitCompare } from './SplitCompare';
import { QuoteSpotlight } from './QuoteSpotlight';
import { TimelineSteps } from './TimelineSteps';
import { FeatureSpotlight } from './FeatureSpotlight';
import { CtaEndcard } from './CtaEndcard';

export const SceneArchetypeRenderer = (props) => {
  const { layout } = props;
  switch (layout) {
    case 'big-stat':
      return <BigStat {...props} />;
    case 'bullet-checklist':
      return <BulletChecklist {...props} />;
    case 'split-compare':
      return <SplitCompare {...props} />;
    case 'quote-spotlight':
      return <QuoteSpotlight {...props} />;
    case 'timeline-steps':
      return <TimelineSteps {...props} />;
    case 'feature-spotlight':
      return <FeatureSpotlight {...props} />;
    case 'cta-endcard':
      return <CtaEndcard {...props} />;
    case 'hero-broll':
    default:
      return <HeroBroll {...props} />;
  }
};
