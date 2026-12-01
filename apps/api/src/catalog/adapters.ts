import type { Supplier } from '@vinyl-order/shared';

import { COSMIC, EasyStoreAdapter, THT } from './easystore-adapter';
import { ROTTEN_BLUES, ShopifyAdapter } from './shopify-adapter';
import type { SupplierAdapter } from './supplier-adapter';
import { CANDLELIGHT, WacaAdapter } from './waca-adapter';

/** The shops an adapter reads; a shop without one can't be read. */
export type SupplierAdapters = Partial<Record<Supplier, SupplierAdapter>>;

/** Injection token for the adapters; tests replace them with fakes. */
export const SUPPLIER_ADAPTERS = Symbol('SUPPLIER_ADAPTERS');

/**
 * The shops whose pages this host can't read (UNREADABLE_SHOPS): their
 * listings show as not trackable, and none of their pages is asked for —
 * the answer would only be a refusal (tracker.md §4). Tests replace it.
 */
export type UnreadableShops = ReadonlySet<Supplier>;
export const UNREADABLE_SHOPS = Symbol('UNREADABLE_SHOPS');

/**
 * One adapter per shop, each with its own ShopFetcher. Made once per process:
 * a fetcher queues its requests per host and pauses between them (§6.4), and
 * that holds only if every request to a shop goes through the same one.
 */
export const createSupplierAdapters = (): SupplierAdapters => ({
  tht: new EasyStoreAdapter(THT),
  cosmic: new EasyStoreAdapter(COSMIC),
  rotten_blues: new ShopifyAdapter(ROTTEN_BLUES),
  candlelight: new WacaAdapter(CANDLELIGHT),
});
