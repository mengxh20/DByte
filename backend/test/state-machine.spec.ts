import { describe, it, expect } from 'vitest';
import { canTransit, assertTransit, isTerminal } from '../src/auctions/state-machine';

describe('Auction State Machine', () => {
  it('SCHEDULED 可以转移到 RUNNING / CANCELLED', () => {
    expect(canTransit('scheduled', 'running')).toBe(true);
    expect(canTransit('scheduled', 'cancelled')).toBe(true);
  });

  it('SCHEDULED 不能直接到 SOLD / ENDED', () => {
    expect(canTransit('scheduled', 'sold')).toBe(false);
    expect(canTransit('scheduled', 'ended')).toBe(false);
  });

  it('RUNNING 可以到 SOLD / ENDED / CANCELLED', () => {
    expect(canTransit('running', 'sold')).toBe(true);
    expect(canTransit('running', 'ended')).toBe(true);
    expect(canTransit('running', 'cancelled')).toBe(true);
  });

  it('终态不能再迁移', () => {
    for (const term of ['sold', 'ended', 'cancelled'] as const) {
      expect(isTerminal(term)).toBe(true);
      expect(canTransit(term, 'running')).toBe(false);
      expect(canTransit(term, 'ended')).toBe(false);
      expect(canTransit(term, 'sold')).toBe(false);
    }
  });

  it('assertTransit 非法时抛错', () => {
    expect(() => assertTransit('sold', 'running')).toThrow();
    expect(() => assertTransit('scheduled', 'sold')).toThrow();
  });
});
