import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Supplier } from '@vinyl-order/shared';

import { markArrival } from '../common/server-timing';
import {
  createSupplierAdapters,
  SUPPLIER_ADAPTERS,
  UNREADABLE_SHOPS,
  type UnreadableShops,
} from './adapters';
import { AlbumSplitsController } from './album-splits.controller';
import { AlbumSplitsService } from './album-splits.service';
import { ArtistsController } from './artists.controller';
import { ArtistsService } from './artists.service';
import { CatalogProductsController } from './catalog-products.controller';
import { CatalogSearchController } from './catalog-search.controller';
import { CatalogSearchService } from './catalog-search.service';
import { ListingReader } from './listing-reader';
import { OfferCandidatesService } from './offer-candidates.service';
import { OfferRefreshService } from './offer-refresh.service';
import { PopularController } from './popular.controller';
import { OffersService } from './offers.service';
import { ProductFromCatalogService } from './product-from-catalog.service';
import { ProductOffersController } from './product-offers.controller';
import { WatchesController } from './watches.controller';
import { WatchesService } from './watches.service';

/**
 * Search over the shops' copied catalogs, records made from them with their
 * offers and their artists' names, each user's tracked records, and the
 * admin's corrections to albums. The sync that fills the catalogs isn't
 * here: it runs as a command (sync-cli.ts), not in the API.
 */
@Module({
  controllers: [
    CatalogSearchController,
    CatalogProductsController,
    ArtistsController,
    WatchesController,
    ProductOffersController,
    PopularController,
    AlbumSplitsController,
  ],
  providers: [
    CatalogSearchService,
    ArtistsService,
    ListingReader,
    ProductFromCatalogService,
    OfferCandidatesService,
    OffersService,
    OfferRefreshService,
    WatchesService,
    AlbumSplitsService,
    { provide: SUPPLIER_ADAPTERS, useFactory: createSupplierAdapters },
    {
      provide: UNREADABLE_SHOPS,
      inject: [ConfigService],
      useFactory: (config: ConfigService): UnreadableShops =>
        new Set(config.getOrThrow<Supplier[]>('UNREADABLE_SHOPS')),
    },
  ],
})
export class CatalogModule implements NestModule {
  /** Search's `Server-Timing` starts at arrival, so it can show the guards' share. */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(markArrival).forRoutes(CatalogSearchController);
  }
}
