import React from 'react';
import { HeroBroll } from './HeroBroll';
import { BigStat } from './BigStat';
import { StatDuo } from './StatDuo';
import { BulletChecklist } from './BulletChecklist';
import { SplitCompare } from './SplitCompare';
import { MythVsFact } from './MythVsFact';
import { MetricBars } from './MetricBars';
import { NumberedPillars } from './NumberedPillars';
import { QuoteSpotlight } from './QuoteSpotlight';
import { TimelineSteps } from './TimelineSteps';
import { FeatureSpotlight } from './FeatureSpotlight';
import { CtaEndcard } from './CtaEndcard';
import { SidePanel } from './SidePanel';
import { BottomSheet } from './BottomSheet';
import { CornerCard } from './CornerCard';
import { GiantNumber } from './GiantNumber';
import { PosterCollage } from './PosterCollage';
import { TickerBand } from './TickerBand';

export const SceneArchetypeRenderer = (props) => {
  const { layout } = props;
  switch (layout) {
    case 'big-stat':
      return <BigStat {...props} />;
    case 'stat-duo':
      return <StatDuo {...props} />;
    case 'bullet-checklist':
      return <BulletChecklist {...props} />;
    case 'split-compare':
      return <SplitCompare {...props} />;
    case 'myth-vs-fact':
      return <MythVsFact {...props} />;
    case 'metric-bars':
      return <MetricBars {...props} />;
    case 'numbered-pillars':
      return <NumberedPillars {...props} />;
    case 'quote-spotlight':
      return <QuoteSpotlight {...props} />;
    case 'timeline-steps':
      return <TimelineSteps {...props} />;
    case 'feature-spotlight':
      return <FeatureSpotlight {...props} />;
    case 'cta-endcard':
      return <CtaEndcard {...props} />;
    case 'side-panel':
      return <SidePanel {...props} />;
    case 'bottom-sheet':
      return <BottomSheet {...props} />;
    case 'corner-card':
      return <CornerCard {...props} />;
    case 'giant-number':
      return <GiantNumber {...props} />;
    case 'poster-collage':
      return <PosterCollage {...props} />;
    case 'ticker-band':
      return <TickerBand {...props} />;
    case 'hero-broll':
    default:
      return <HeroBroll {...props} />;
  }
};
