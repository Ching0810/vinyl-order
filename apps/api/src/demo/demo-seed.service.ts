import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { DEMO_ACCOUNT } from '@vinyl-order/shared';
import * as bcrypt from 'bcrypt';

import { SALT_ROUNDS } from '../auth/auth.service';
import type { Prisma } from '../generated/prisma/client';
import type { Availability, Supplier } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';

/** Records the demo account tracks: enough to fill a page, few enough to read. */
const RECORDS = 4;

/** Listings waiting in the demo account's cart, to check out and pay. */
const CART_LINES = 2;

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** What a seed did, in counts: the account already there, or what it was given. */
export type DemoSeedReport =
  | { created: false }
  | {
      created: true;
      watches: number;
      cartLines: number;
      orders: number;
      supplierOrders: number;
      notifications: number;
    };

/** A price an offer had, as its history kept it. */
export interface PriceRead {
  priceCents: number;
  takenAt: Date;
}

/** A tracked record, with the one listing of it the demo account tracks. */
interface DemoRecord {
  title: string;
  artist: string;
  imageUrl: string | null;
  offer: {
    id: string;
    supplier: Supplier;
    sourceTitle: string;
    imageUrl: string | null;
    priceCents: number;
    currency: string;
    availability: Availability;
    expectedAt: Date | null;
    /** Its last two changes, newest first. */
    snapshots: PriceRead[];
  };
}

/**
 * The offer's last change, when it was a price drop: what a notification
 * tells (§5.10). From the history the refresh kept, never made up — an offer
 * whose last change wasn't a drop gives none.
 *
 * @param snapshots - newest first
 */
export const lastDropOf = (
  snapshots: PriceRead[],
): { fromPriceCents: number; toPriceCents: number; at: Date } | null => {
  const [newer, older] = snapshots;
  if (!newer || !older || older.priceCents <= newer.priceCents) return null;
  return { fromPriceCents: older.priceCents, toPriceCents: newer.priceCents, at: newer.takenAt };
};

/** "YYYY-MM" of a date, in UTC: a supplier order line's expected month. */
export const monthOf = (date: Date): string => date.toISOString().slice(0, 7);

/** The UTC midnight of a date's day: what a `@db.Date` column keeps. */
const dayOf = (date: Date): Date => new Date(`${date.toISOString().slice(0, 10)}T00:00:00.000Z`);

/**
 * Creates the demo account and fills the pages behind sign-in with sample
 * data (tracker.md §12.4): a portfolio visitor signs in with it and sees
 * tracking, a cart, orders, supplier orders and notifications at work.
 *
 * Once only: an account already there is left as it is, visitors' changes
 * and all. To start over, delete the account and seed again.
 *
 * Everything is picked from what the database already has, so it reads as
 * the site does: records someone tracks — whose offers the nightly refresh
 * reads anyway, so tracking them adds no page reads — listings in stock,
 * and price drops the refresh recorded. The orders are the only made-up
 * part, and say so: their payments' ids start with `demo-`.
 */
@Injectable()
export class DemoSeedService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * @param now - the time the sample orders are dated back from
   * @throws Error - no record is tracked yet, so there is nothing to show
   */
  async seed(now = new Date()): Promise<DemoSeedReport> {
    const existing = await this.prisma.user.findUnique({
      where: { email: DEMO_ACCOUNT.email },
      select: { id: true },
    });
    if (existing) return { created: false };

    const records = await this.recordsToTrack();
    if (records.length === 0) {
      throw new Error('No record is tracked yet: track one, then seed the demo account');
    }
    const cartListingIds = await this.listingsToBuy();
    const passwordHash = await bcrypt.hash(DEMO_ACCOUNT.password, SALT_ROUNDS);

    return this.prisma.$transaction(async (tx) => {
      const { id: userId } = await tx.user.create({
        data: { email: DEMO_ACCOUNT.email, passwordHash, name: 'Demo visitor' },
        select: { id: true },
      });

      await tx.offerWatch.createMany({
        data: records.map(({ offer }) => ({ userId, offerId: offer.id })),
      });

      await tx.cart.create({
        data: {
          userId,
          items: { create: cartListingIds.map((catalogEntryId) => ({ catalogEntryId })) },
        },
      });

      const orders = demoOrders(records, now);
      for (const order of orders) {
        await tx.order.create({ data: { ...order, userId } });
      }

      const supplierOrders = demoSupplierOrders(records, now);
      for (const order of supplierOrders) {
        await tx.supplierOrder.create({ data: { ...order, userId } });
      }

      const notifications = records
        .flatMap(({ offer }) => {
          const drop = lastDropOf(offer.snapshots);
          if (!drop) return [];
          return [
            {
              userId,
              offerId: offer.id,
              kind: 'price_drop' as const,
              fromPriceCents: drop.fromPriceCents,
              toPriceCents: drop.toPriceCents,
              currency: offer.currency,
              createdAt: drop.at,
            },
          ];
        })
        .slice(0, 2);
      await tx.notification.createMany({ data: notifications });

      return {
        created: true,
        watches: records.length,
        cartLines: cartListingIds.length,
        orders: orders.length,
        supplierOrders: supplierOrders.length,
        notifications: notifications.length,
      };
    });
  }

  /**
   * The tracked records compared at the most shops, each with its cheapest
   * listing someone tracks.
   */
  private async recordsToTrack(): Promise<DemoRecord[]> {
    const tracked = { watches: { some: {} } };
    const products = await this.prisma.product.findMany({
      where: { offers: { some: tracked } },
      orderBy: [{ offers: { _count: 'desc' } }, { createdAt: 'asc' }, { id: 'asc' }],
      take: RECORDS,
      select: {
        title: true,
        imageUrl: true,
        artist: { select: { name: true } },
        offers: {
          where: tracked,
          orderBy: [{ priceCents: 'asc' }, { id: 'asc' }],
          take: 1,
          select: {
            id: true,
            supplier: true,
            sourceTitle: true,
            imageUrl: true,
            priceCents: true,
            currency: true,
            availability: true,
            expectedAt: true,
            snapshots: {
              orderBy: { takenAt: 'desc' },
              take: 2,
              select: { priceCents: true, takenAt: true },
            },
          },
        },
      },
    });
    return products.map((product) => ({
      title: product.title,
      artist: product.artist.name,
      imageUrl: product.imageUrl,
      offer: product.offers[0],
    }));
  }

  /**
   * New vinyl in stock at its shop, the shops' featured first: what checkout
   * will take. A few in stock, not one, so the cart isn't emptied by the
   * next stock walk.
   */
  private async listingsToBuy(): Promise<string[]> {
    const listings = await this.prisma.catalogEntry.findMany({
      where: {
        availability: 'in_stock',
        priceCents: { not: null },
        isVinyl: true,
        isUsed: false,
        OR: [{ stockQty: null }, { stockQty: { gte: 3 } }],
      },
      orderBy: [{ popularRank: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      take: CART_LINES,
      select: { id: true },
    });
    return listings.map(({ id }) => id);
  }
}

/** The records at these places, each once, wrapping round when there are fewer. */
const recordsAt = (records: DemoRecord[], places: number[]): DemoRecord[] => [
  ...new Set(places.map((place) => records[place % records.length])),
];

/**
 * The demo store's orders (§8): one paid, one shipped, one the customer
 * cancelled. A pending one is left for the visitor to make, by checking out
 * the cart.
 *
 * Their lines are copies with no listing linked, as an order's lines may be:
 * so none holds stock, and none is released by a cancel.
 */
const demoOrders = (
  records: DemoRecord[],
  now: Date,
): Omit<Prisma.OrderUncheckedCreateInput, 'userId'>[] => {
  const order = (
    places: number[],
    placedDaysAgo: number,
    state: 'paid' | 'shipped' | 'cancelled',
  ): Omit<Prisma.OrderUncheckedCreateInput, 'userId'> => {
    const lines = recordsAt(records, places).map((record) => ({
      supplier: record.offer.supplier,
      quantity: 1,
      unitPriceCents: record.offer.priceCents,
      title: record.title,
      artist: record.artist,
      imageUrl: record.offer.imageUrl ?? record.imageUrl,
    }));
    const subtotalCents = lines.reduce((sum, line) => sum + line.unitPriceCents, 0);
    const currency = records[0].offer.currency;
    const createdAt = new Date(now.getTime() - placedDaysAgo * DAY_MS);
    const paidAt = new Date(createdAt.getTime() + 3 * MINUTE_MS);
    const paid = state !== 'cancelled';

    return {
      status: state,
      subtotalCents,
      currency,
      createdAt,
      expiresAt: new Date(createdAt.getTime() + 15 * MINUTE_MS),
      paidAt: paid ? paidAt : null,
      shippedAt: state === 'shipped' ? new Date(createdAt.getTime() + 2 * DAY_MS) : null,
      cancelledAt: paid ? null : new Date(createdAt.getTime() + 5 * MINUTE_MS),
      cancelReason: paid ? null : 'customer',
      items: { create: lines },
      payments: paid
        ? {
            create: {
              providerSessionId: `demo-${randomUUID()}`,
              status: 'succeeded',
              amountCents: subtotalCents,
              currency,
              // Only a pending attempt's page is ever offered again.
              redirectUrl: 'about:blank',
              createdAt: new Date(createdAt.getTime() + MINUTE_MS),
            },
          }
        : undefined,
    };
  };

  return [order([0], 2, 'paid'), order([1, 2], 9, 'shipped'), order([3], 4, 'cancelled')];
};

/**
 * The month a line is expected: the shop's date when it gave one, else the
 * fallback; none once the order is done.
 */
const expectedMonthOf = (open: boolean, expectedAt: Date | null, fallback: Date | null) => {
  const month = expectedAt ?? fallback;
  return open && month ? monthOf(month) : null;
};

/**
 * Supplier orders (§9) along the way from ordered to delivered, one record
 * each, at the shop the demo account tracks it at. The numbers start with
 * `DEMO-`, so none reads as a shop's.
 */
const demoSupplierOrders = (
  records: DemoRecord[],
  now: Date,
): Omit<Prisma.SupplierOrderUncheckedCreateInput, 'userId'>[] => {
  const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const steps = [
    { status: 'ordered', orderedDaysAgo: 3, paid: false, open: true },
    { status: 'ordered', orderedDaysAgo: 12, paid: true, open: true },
    { status: 'shipped', orderedDaysAgo: 20, paid: true, open: true },
    { status: 'delivered', orderedDaysAgo: 45, paid: true, open: false },
  ] as const;

  return steps.map((step, index) => {
    const { offer } = records[index % records.length];
    const orderedAt = dayOf(new Date(now.getTime() - step.orderedDaysAgo * DAY_MS));
    return {
      supplier: offer.supplier,
      orderNumber: `DEMO-${1001 + index}`,
      orderedAt,
      status: step.status,
      totalCents: offer.priceCents,
      currency: offer.currency,
      paidAt: step.paid ? orderedAt : null,
      trackingNumber: step.status === 'shipped' ? `DEMO-TRACK-${1001 + index}` : null,
      note: index === 0 ? 'Sample order for the demo account.' : null,
      items: {
        create: {
          // Linked, so the line shows the offer's cover and price history.
          offerId: offer.id,
          title: offer.sourceTitle,
          unitPriceCents: offer.priceCents,
          expectedMonth: expectedMonthOf(
            step.open,
            offer.expectedAt,
            index === 0 ? nextMonth : null,
          ),
        },
      },
    };
  });
};
