import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Req, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { memoryStorage } from 'multer';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { badRequest, DomainError } from '../../core/errors/domain-error.js';
import { MAX_IMAGE_BYTES } from '../../integrations/storage/image.js';
import { LIMITS } from './domain/menu-rules.js';
import { MenuService } from './menu.service.js';

/** Some languages of a text; the others keep their value. */
const textPatch = z.object({ ru: z.string().optional(), en: z.string().optional(), ro: z.string().optional() });
const dishBody = z.object({
  id: z.string().optional(),
  category: textPatch.optional(),
  name: textPatch.optional(),
  description: textPatch.optional(),
  ingredients: textPatch.nullable().optional(),
  allergens: z.array(z.string()).max(20).nullable().optional(),
  price: z.number().int().optional(),
  weight_g: z.number().int().nullable().optional(),
  volume_ml: z.number().int().nullable().optional(),
  image_url: z.string().nullable().optional(),
  contains_alcohol: z.boolean().optional(),
  requires_age_18: z.boolean().optional(),
  tags: z.array(z.string()).max(LIMITS.tags).nullable().optional(),
  stopped: z.boolean().optional(),
  /** The version the client edited; a newer one on the server = 409 menu_item_conflict. */
  version: z.number().int().optional(),
});
const until = z.string().max(40).nullable().optional();
const stopBody = z.object({ stopped: z.boolean().optional(), until });
const bulkBody = z.object({
  action: z.enum(['stop', 'resume', 'move', 'delete']),
  item_ids: z.array(z.string().min(1)).min(1).max(LIMITS.bulkItems),
  category: z.union([z.string().min(1), textPatch]).optional(),
  until,
});
const orderBody = z.object({
  categories: z.array(z.object({ key: z.string().min(1), item_ids: z.array(z.string().min(1)).max(LIMITS.bulkItems).default([]) })).min(1).max(200),
});
const renameBody = z.object({ key: z.string().min(1), name: textPatch });

/** "3", "\"3\"" or W/"3" → 3; anything else → 400. */
function ifMatchVersion(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const m = /^\s*(?:W\/)?"?(\d+)"?\s*$/.exec(raw);
  if (!m) throw badRequest('invalid_if_match');
  return Number(m[1]);
}

/** The venue menu for owners and staff with venue.menu_edit / venue.menu_stop (BACKEND_TASKS №24, №26, №46–48). */
@Roles('staff', 'restaurant', 'admin')
@Controller('api/v1/restaurant/venues/:venueId/menu')
export class MenuController {
  constructor(private readonly menu: MenuService) {}

  /** ?stopped=true — only the stop list, false — only dishes on the menu. */
  @Get()
  list(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Query('stopped') stopped?: string) {
    return this.menu.menu(user.id, id, { stopped: stopped === 'true' ? true : stopped === 'false' ? false : undefined });
  }

  @Post()
  @HttpCode(200)
  async create(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: dishBody }) body: z.infer<typeof dishBody>) {
    return { item: await this.menu.create(user.id, id, body) };
  }

  /** One action for many dishes: stop (with until), resume, move (category), delete. */
  @Post('bulk')
  @HttpCode(200)
  bulk(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: bulkBody }) body: z.infer<typeof bulkBody>) {
    return this.menu.bulk(user.id, id, body);
  }

  @Put('order')
  reorder(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: orderBody }) body: z.infer<typeof orderBody>) {
    return this.menu.reorder(user.id, id, body.categories);
  }

  @Patch('categories')
  renameCategory(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: renameBody }) body: z.infer<typeof renameBody>) {
    return this.menu.renameCategory(user.id, id, body.key, body.name);
  }

  /** ?key= the category; &move_to= another category's key keeps the dishes there, without it they are deleted. */
  @Delete('categories')
  deleteCategory(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Query('key') key?: string, @Query('move_to') moveTo?: string) {
    if (!key?.trim()) throw badRequest('category_required');
    return this.menu.deleteCategory(user.id, id, key, moveTo);
  }

  /** Partial: only the fields (and languages) sent change. If-Match: "<version>" or body.version guards against lost edits. */
  @Patch(':itemId')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('venueId') id: string,
    @Param('itemId') itemId: string,
    @Body({ schema: dishBody }) body: z.infer<typeof dishBody>,
    @Headers('if-match') ifMatch?: string,
  ) {
    const version = ifMatchVersion(ifMatch) ?? body.version;
    return { item: await this.menu.update(user.id, id, itemId, body, version) };
  }

  @Delete(':itemId')
  remove(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('itemId') itemId: string) {
    return this.menu.remove(user.id, id, itemId);
  }

  /** Body optional: {stopped: false} brings a dish back; default stops it, `until`: 'end_of_day' | ISO time | null. */
  @Post(':itemId/stop')
  @HttpCode(200)
  async stop(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('itemId') itemId: string, @Req() req: Request) {
    const body = stopBody.safeParse(req.body ?? {});
    if (!body.success) throw badRequest('bad_request');
    return { item: await this.menu.setStopped(user.id, id, itemId, body.data.stopped ?? true, body.data.until) };
  }

  /** Multipart field "photo" (or "file"): JPEG, PNG or WebP up to 5 MB. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':itemId/photo')
  @HttpCode(200)
  @UseInterceptors(
    FileFieldsInterceptor([{ name: 'photo', maxCount: 1 }, { name: 'file', maxCount: 1 }], {
      storage: memoryStorage(),
      limits: { fileSize: 2 * MAX_IMAGE_BYTES, files: 1 },
    }),
  )
  async photo(
    @CurrentUser() user: AuthUser,
    @Param('venueId') id: string,
    @Param('itemId') itemId: string,
    @UploadedFiles() files?: { photo?: Express.Multer.File[]; file?: Express.Multer.File[] },
  ) {
    const file = files?.photo?.[0] ?? files?.file?.[0];
    if (!file) throw badRequest('photo_required');
    if (file.size > MAX_IMAGE_BYTES) throw new DomainError('file_too_large', 413);
    return { item: await this.menu.setPhoto(user.id, id, itemId, new Uint8Array(file.buffer)) };
  }

  @Delete(':itemId/photo')
  async deletePhoto(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('itemId') itemId: string) {
    return { item: await this.menu.deletePhoto(user.id, id, itemId) };
  }
}
