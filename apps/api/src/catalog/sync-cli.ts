/**
 * Copies the shops' catalogs into CatalogEntry, then their price and stock
 * from the shops' list pages, then what their home pages feature, run by hand
 * or nightly (tracker.md §7.2):
 *
 *   pnpm --filter api catalog:sync tht
 *   pnpm --filter api catalog:sync tht cosmic rotten_blues
 *   pnpm --filter api catalog:sync all
 *
 * The nightly workflow names its shops: Candlelight's CDN refuses a GitHub
 * runner, so it is synced from a laptop instead (§7.2).
 *
 * The shops run side by side and the run takes as long as the slowest; each
 * shop's own steps run in turn. That spares no shop a request: each adapter
 * has its own fetcher, which spaces the requests to its host, and every step
 * writes only its own shop's rows.
 *
 * It reads DATABASE_URL from the environment, then `.env`; one set in the
 * shell wins, which is how it is pointed at Neon. It prints counts, timings
 * and the table's size — never a listing's title.
 */
import 'dotenv/config';

import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Supplier } from '@vinyl-order/shared';

import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { createSupplierAdapters } from './adapters';
import { type CatalogPopularReport, CatalogPopularService } from './catalog-popular.service';
import {
  CatalogStockFailed,
  type CatalogStockReport,
  CatalogStockService,
} from './catalog-stock.service';
import {
  CatalogSyncFailed,
  type CatalogSyncReport,
  CatalogSyncService,
} from './catalog-sync.service';
import type { SupplierAdapter } from './supplier-adapter';

@Module({
  imports: [PrismaModule],
  providers: [CatalogSyncService, CatalogStockService, CatalogPopularService],
})
class CatalogSyncCliModule {}

const logger = new Logger('catalog:sync');

const summaryOf = (report: CatalogSyncReport): string =>
  [
    `${report.supplier}: ${report.files} files, ${report.listed} listed`,
    `(${report.vinyl} vinyl, ${report.used} used)`,
    `— ${report.added} added, ${report.changed} changed, ${report.unchanged} unchanged, ${report.deleted} deleted`,
    report.deletionSkipped === 'under_half'
      ? `— NOT deleted: listed under half of the ${report.before} copied`
      : '',
    report.deletionSkipped === 'no_index' ? "— NOT deleted: read without the shop's index" : '',
    `in ${(report.ms / 1000).toFixed(1)} s`,
  ]
    .filter(Boolean)
    .join(' ');

const stockSummaryOf = (report: CatalogStockReport): string =>
  [
    `${report.supplier} stock: ${report.pages} pages, ${report.seen} shown, ${report.matched} in the catalog`,
    `(${report.inStock} in stock, ${report.preOrder} pre-order, ${report.soldOut} sold out)`,
    `— ${report.updated} updated in ${(report.ms / 1000).toFixed(1)} s`,
  ].join(' ');

const popularSummaryOf = (report: CatalogPopularReport): string =>
  report.listed === 0
    ? `${report.supplier} popular: none to read`
    : `${report.supplier} popular: ${report.listed} listed, ${report.ranked} ranked in ${(report.ms / 1000).toFixed(1)} s`;

/** A failure's own phrase: a fetch or page error names no listing. */
const reasonOf = (reason: unknown): string =>
  reason instanceof Error ? reason.message : String(reason);

interface SyncServices {
  sync: CatalogSyncService;
  stock: CatalogStockService;
  popular: CatalogPopularService;
}

/**
 * One shop's catalog, then its stock, then its picks; whether any failed.
 * In turn, since stock fills what the catalog copied, and Candlelight's
 * stock reuses its catalog walk.
 */
const syncShop = async (
  adapter: SupplierAdapter,
  { sync, stock, popular }: SyncServices,
): Promise<boolean> => {
  const { supplier } = adapter;
  let failed = false;
  try {
    logger.log(summaryOf(await sync.sync(adapter)));
  } catch (error) {
    failed = true;
    if (!(error instanceof CatalogSyncFailed)) throw error;
    logger.error(
      `${summaryOf(error.report)} — stopped: ${reasonOf(error.reason)}; nothing deleted`,
    );
  }
  // Stock fills what's copied, whether or not this run's sitemap walk
  // finished: the listings it didn't reach are there from the last.
  try {
    logger.log(stockSummaryOf(await stock.sync(adapter)));
  } catch (error) {
    failed = true;
    if (!(error instanceof CatalogStockFailed)) throw error;
    logger.error(`${stockSummaryOf(error.report)} — stopped: ${reasonOf(error.reason)}`);
  }
  // Ranks what's copied; a list that can't be read keeps the last ranks.
  try {
    logger.log(popularSummaryOf(await popular.sync(adapter)));
  } catch (error) {
    failed = true;
    logger.error(`${supplier} popular: stopped: ${reasonOf(error)}; last ranks kept`);
  }
  return failed;
};

const main = async (): Promise<number> => {
  const args = process.argv.slice(2);
  const adapters = createSupplierAdapters();
  const known = Object.keys(adapters) as Supplier[];
  const suppliers =
    args.length === 1 && args[0] === 'all'
      ? known
      : known.filter((supplier) => args.includes(supplier));
  // Every name a shop, and at least one: a typo is an error, not a shop skipped.
  if (suppliers.length === 0 || suppliers.length !== new Set(args).size) {
    logger.error(`Usage: catalog:sync <${known.join(' | ')}>... | all`);
    return 2;
  }

  const app = await NestFactory.createApplicationContext(CatalogSyncCliModule, {
    logger: ['error', 'warn', 'log'],
  });
  let failed = false;
  try {
    const sync = app.get(CatalogSyncService);
    const stock = app.get(CatalogStockService);
    const popular = app.get(CatalogPopularService);
    const results = await Promise.allSettled(
      suppliers.map((supplier) => syncShop(adapters[supplier]!, { sync, stock, popular })),
    );
    for (const [index, result] of results.entries()) {
      if (result.status === 'fulfilled') {
        failed ||= result.value;
        continue;
      }
      // A failure no step expects, a lost database say: the other shops ran on.
      failed = true;
      logger.error(`${suppliers[index]}: stopped: ${reasonOf(result.reason)}`);
    }
    const [{ size }] = await app.get(PrismaService).$queryRaw<{ size: string }[]>`
      SELECT pg_size_pretty(pg_total_relation_size('"CatalogEntry"')) AS size
    `;
    logger.log(`CatalogEntry, indexes included: ${size}`);
  } finally {
    await app.close();
  }
  return failed ? 1 : 0;
};

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    logger.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
