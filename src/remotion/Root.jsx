import React from 'react';
import { Composition } from 'remotion';
import { VideoComposition } from './VideoComposition';

export const RemotionRoot = () => {
  return (
    <Composition
      id="Video360Main"
      component={VideoComposition}
      durationInFrames={240}
      fps={24}
      width={1080}
      height={1920}
      defaultProps={{
        title: 'Video360 Studio',
        brand: {
          name: 'Anauê Design',
          handle: '@anauedesign',
          colors: ['#0052FF', '#0A0E17', '#00D2FF'],
          logoUrl: null,
          logoPosition: 'top-left'
        },
        captionStyle: 'hormozi-bold',
        captionMode: 'karaoke',
        colorGrade: 'auto',
        transition: 'smoothleft',
        safeTop: 210,
        safeBottom: 340,
        scenes: []
      }}
      calculateMetadata={({ props }) => {
        const fps = props.fps || 24;
        const totalFrames = (props.scenes || []).reduce(
          (acc, sc) => acc + Math.max(30, Math.round((sc.durationSec || 5) * fps)),
          0
        );
        return {
          durationInFrames: Math.max(30, totalFrames),
          fps,
          width: props.width || 1080,
          height: props.height || 1920
        };
      }}
    />
  );
};
