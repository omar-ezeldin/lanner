import { describe, expect, it } from 'vitest';
import {
  SLOW_MO_FACTOR,
  SPRING_BOUNCE,
  SPRING_FLUID,
  SPRING_GENTLE,
  SPRING_SNAPPY,
  scaleTransitionForSlowMo,
} from './springs';

function dampingRatio(spring: {
  stiffness: number;
  damping: number;
  mass: number;
}): number {
  return spring.damping / (2 * Math.sqrt(spring.stiffness * spring.mass));
}

describe('motion springs', () => {
  it('exposes spring presets with positive physics constants', () => {
    for (const preset of [
      SPRING_SNAPPY,
      SPRING_FLUID,
      SPRING_GENTLE,
      SPRING_BOUNCE,
    ]) {
      expect(preset.type).toBe('spring');
      expect(preset.stiffness).toBeGreaterThan(0);
      expect(preset.damping).toBeGreaterThan(0);
      expect(preset.mass).toBeGreaterThan(0);
    }

    // Bounce preset should be noticeably underdamped compared to snappy/fluid
    expect(dampingRatio(SPRING_BOUNCE)).toBeLessThan(dampingRatio(SPRING_FLUID));
    expect(dampingRatio(SPRING_FLUID)).toBeLessThanOrEqual(
      dampingRatio(SPRING_SNAPPY),
    );
  });

  it('returns the original transition unchanged when slowMo is false', () => {
    expect(scaleTransitionForSlowMo(SPRING_FLUID, false)).toBe(SPRING_FLUID);

    const tween = { duration: 0.2, delay: 0.05 };
    expect(scaleTransitionForSlowMo(tween, false)).toBe(tween);
  });

  it('scales spring physics accurately for 0.25x slow-mo while preserving damping ratio', () => {
    const scaled = scaleTransitionForSlowMo(SPRING_FLUID, true);

    expect(scaled.stiffness).toBeCloseTo(
      SPRING_FLUID.stiffness / (SLOW_MO_FACTOR * SLOW_MO_FACTOR),
    );
    expect(scaled.damping).toBeCloseTo(SPRING_FLUID.damping / SLOW_MO_FACTOR);
    expect(scaled.mass).toBe(SPRING_FLUID.mass);
    expect(dampingRatio(scaled)).toBeCloseTo(dampingRatio(SPRING_FLUID), 10);
  });

  it('scales duration, delay, and repeatDelay for tween transitions', () => {
    const scaled = scaleTransitionForSlowMo(
      { type: 'tween', duration: 0.25, delay: 0.1, repeatDelay: 0.05 },
      true,
    );

    expect(scaled.duration).toBeCloseTo(1.0);
    expect(scaled.delay).toBeCloseTo(0.4);
    expect(scaled.repeatDelay).toBeCloseTo(0.2);
  });
});
