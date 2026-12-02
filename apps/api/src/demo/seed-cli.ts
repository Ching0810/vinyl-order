/**
 * Creates the demo account with its sample data (tracker.md §12.4), once:
 *
 *   pnpm --filter api demo:seed
 *
 * It reads DATABASE_URL from the environment, then `.env`; one set in the
 * shell wins, which is how it is pointed at Neon. An account already there
 * is left as it is. It prints counts, never a listing's title.
 */
import 'dotenv/config';

import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { PrismaModule } from '../prisma/prisma.module';
import { DemoSeedService } from './demo-seed.service';

@Module({
  imports: [PrismaModule],
  providers: [DemoSeedService],
})
class DemoSeedCliModule {}

const logger = new Logger('demo:seed');

const main = async (): Promise<void> => {
  const app = await NestFactory.createApplicationContext(DemoSeedCliModule, {
    logger: ['error', 'warn', 'log'],
  });
  try {
    const report = await app.get(DemoSeedService).seed();
    if (!report.created) {
      logger.log('The demo account already exists: left as it is');
      return;
    }
    logger.log(
      [
        'The demo account was created:',
        `${report.watches} tracked,`,
        `${report.cartLines} in the cart,`,
        `${report.orders} orders,`,
        `${report.supplierOrders} supplier orders,`,
        `${report.notifications} price drops`,
      ].join(' '),
    );
  } finally {
    await app.close();
  }
};

main().then(
  () => process.exit(0),
  (error: unknown) => {
    logger.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
