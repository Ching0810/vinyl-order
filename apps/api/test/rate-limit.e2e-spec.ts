import { Controller, Get, type INestApplication, Logger } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import type { App } from 'supertest/types';

import { DEFAULT_RATE_LIMIT_PER_MINUTE, rateLimitOptions } from '../src/common/rate-limit';
import { validateEnv } from '../src/config/env.validation';

/**
 * The global rate limit and the setting that raises it for a load test
 * (docs/design/load-testing.md §6.2). AppModule turns the limit off under
 * test, so each app here is built from rateLimitOptions alone, around one
 * route.
 */
describe('Rate limit (e2e)', () => {
  @Controller('ping')
  class PingController {
    @Get()
    ping(): string {
      return 'pong';
    }
  }

  const apps: INestApplication<App>[] = [];

  const appLimitedTo = async (perMinute: number, nodeEnv: string) => {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot(rateLimitOptions(perMinute, nodeEnv))],
      controllers: [PingController],
      providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
    }).compile();
    const app = moduleRef.createNestApplication<INestApplication<App>>();
    await app.init();
    apps.push(app);
    return app;
  };

  const statusesOf = async (app: INestApplication<App>, count: number) => {
    const statuses: number[] = [];
    for (let sent = 0; sent < count; sent += 1) {
      statuses.push((await request(app.getHttpServer()).get('/ping')).status);
    }
    return statuses;
  };

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await Promise.all(apps.map((app) => app.close()));
  });

  it('refuses a client past the limit within the minute', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const app = await appLimitedTo(3, 'production');

    expect(await statusesOf(app, 4)).toEqual([200, 200, 200, 429]);
  });

  it('limits nothing under test', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const app = await appLimitedTo(1, 'test');

    expect(await statusesOf(app, 3)).toEqual([200, 200, 200]);
  });

  it('says so in the logs when the limit isn’t the default, and not when it is', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    rateLimitOptions(DEFAULT_RATE_LIMIT_PER_MINUTE, 'production');
    expect(warn).not.toHaveBeenCalled();

    rateLimitOptions(100_000, 'production');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('100000 requests a minute'));
  });

  describe('RATE_LIMIT_PER_MINUTE', () => {
    /** The variables validateEnv requires, so only RATE_LIMIT_PER_MINUTE varies. */
    const required = {
      DATABASE_URL: 'postgresql://localhost/vinyl',
      JWT_SECRET: 'x'.repeat(16),
      JWT_EXPIRES_IN: '1d',
      MOCKPAY_WEBHOOK_SECRET: 'x'.repeat(32),
    };

    it('is 100 when unset', () => {
      expect(validateEnv(required).RATE_LIMIT_PER_MINUTE).toBe(100);
    });

    it('can be raised, read as a number', () => {
      expect(
        validateEnv({ ...required, RATE_LIMIT_PER_MINUTE: '100000' }).RATE_LIMIT_PER_MINUTE,
      ).toBe(100_000);
    });

    // Each of these would otherwise turn the limit off, or read as nothing.
    it.each(['0', '-1', '1.5', 'false', 'off', ''])('refuses "%s"', (value) => {
      expect(() => validateEnv({ ...required, RATE_LIMIT_PER_MINUTE: value })).toThrow(
        /RATE_LIMIT_PER_MINUTE/,
      );
    });
  });
});
