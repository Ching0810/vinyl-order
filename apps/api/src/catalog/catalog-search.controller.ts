import { Controller, Get, Param, Query, Res, UseGuards, UsePipes } from '@nestjs/common';
import type { CatalogAlbum, PublicUser } from '@vinyl-order/shared';
import type { Response } from 'express';
import { ZodValidationPipe } from 'nestjs-zod';

import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ServerTiming } from '../common/server-timing';
import { CatalogSearchService } from './catalog-search.service';
import { CatalogSearchQueryDto } from './dto/catalog-search-query.dto';

/**
 * The shops' copied catalogs, searched by album to track one (tracker.md
 * §7.3, §11, §12.1). Anyone signed in: tracking is everyone's own.
 *
 * Both answer with `Server-Timing`, where their time went
 * (load-testing.md §6.1).
 */
@Controller('catalog')
@UseGuards(JwtAuthGuard)
@UsePipes(ZodValidationPipe)
export class CatalogSearchController {
  constructor(private readonly catalog: CatalogSearchService) {}

  /** GET /catalog/search?q=&artist=&supplier=&used=&nonVinyl=&availability= — albums, best first, up to 150. */
  @Get('search')
  async search(
    @CurrentUser() user: PublicUser,
    @Query() query: CatalogSearchQueryDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CatalogAlbum[]> {
    const timing = ServerTiming.of(response);
    const albums = await this.catalog.search(query, user.id, timing);
    response.setHeader('Server-Timing', timing.header());
    return albums;
  }

  /** GET /catalog/albums/:catalogEntryId — the album a listing is in, for its page; 404 once delisted. */
  @Get('albums/:catalogEntryId')
  async album(
    @CurrentUser() user: PublicUser,
    @Param('catalogEntryId') catalogEntryId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CatalogAlbum> {
    const timing = ServerTiming.of(response);
    const album = await this.catalog.album(catalogEntryId, user.id, timing);
    response.setHeader('Server-Timing', timing.header());
    return album;
  }
}
