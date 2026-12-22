import { MotionConfig } from 'motion/react';
import { useEffect } from 'react';
import { AppShell } from '@/components/AppShell';
import { SPRING_FLUID, scaleTransitionForSlowMo } from '@/motion/springs';
import { initStore, useLannerStore } from '@/store/useLannerStore';

export function App() {
  const slowMo = useLannerStore((s) => s.slowMo);

  useEffect(() => {
    // What went wrong is shown in the window
    initStore().catch(() => {});
  }, []);

  const defaultTransition = scaleTransitionForSlowMo(SPRING_FLUID, slowMo);

  return (
    <MotionConfig reducedMotion="user" transition={defaultTransition}>
      <AppShell />
    </MotionConfig>
  );
}
