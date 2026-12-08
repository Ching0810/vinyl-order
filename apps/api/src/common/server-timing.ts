import type { NextFunction, Request, Response } from 'express';

/** Where `res.locals` keeps the moment the request arrived. */
const ARRIVED_AT = 'serverTimingArrivedAt';

/**
 * Notes when a request arrived, for {@link ServerTiming}'s `auth` phase:
 * middleware runs before guards and pipes, so the handler alone can't know.
 */
export const markArrival = (_request: Request, response: Response, next: NextFunction): void => {
  response.locals[ARRIVED_AT] = performance.now();
  next();
};

/**
 * Where one request's time went, for the `Server-Timing` response header
 * (load-testing.md §6.1): browsers show it in DevTools, and the load test
 * keeps a series per phase, so a slow run names its phase.
 *
 * - `auth` — arrival to the handler: guards (the JWT guard re-loads the
 *   user) and validation. Absent when {@link markArrival} didn't run.
 * - each phase {@link measure}d, by name; one measured twice adds up.
 * - `total` — arrival, or the handler's start, to now.
 *
 * Serializing the answer comes after the header is written, so it is in no
 * phase: it is what the client's wait has beyond `total`.
 */
export class ServerTiming {
  private readonly handlerStartedAt = performance.now();
  private readonly phases = new Map<string, number>();

  /** @param arrivedAt - when the request arrived, from {@link markArrival} */
  constructor(private readonly arrivedAt?: number) {}

  /** A timing for this response, from its arrival if {@link markArrival} noted it. */
  static of(response: Response): ServerTiming {
    const arrivedAt: unknown = response.locals[ARRIVED_AT];
    return new ServerTiming(typeof arrivedAt === 'number' ? arrivedAt : undefined);
  }

  /**
   * Runs `work`, adding how long it took to the phase `name`.
   *
   * @param name - a phase's name: a token, no spaces; never data
   */
  async measure<T>(name: string, work: () => T | PromiseLike<T>): Promise<T> {
    const startedAt = performance.now();
    try {
      return await work();
    } finally {
      this.phases.set(name, (this.phases.get(name) ?? 0) + performance.now() - startedAt);
    }
  }

  /** The header's value: `auth;dur=3.1, listings;dur=41.0, …, total;dur=158.2`, in ms. */
  header(): string {
    const entries: [string, number][] = [
      ...(this.arrivedAt === undefined
        ? []
        : [['auth', this.handlerStartedAt - this.arrivedAt] as [string, number]]),
      ...this.phases,
      ['total', performance.now() - (this.arrivedAt ?? this.handlerStartedAt)],
    ];
    return entries.map(([name, ms]) => `${name};dur=${ms.toFixed(1)}`).join(', ');
  }
}
