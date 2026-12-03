import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { badRequest } from '../../core/errors/domain-error.js';
import { MAX_IMAGE_BYTES, sniffImage } from '../../integrations/storage/image.js';
import { parseEnumFilter, parseListQuery, pageInfo, queryValue, type RawQuery } from '../admin/domain/list-query.js';
import { ApplicationsService } from './applications.service.js';

const APPLICATION_STATUSES = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'PUBLISHED'] as const;
const CHANGE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'] as const;
const assignBody = z.object({ assignee_user_id: z.string().min(1).nullable() });
const noteBody = z.object({ body: z.string(), change_request_id: z.string().optional() });
const noteEditBody = z.object({ body: z.string() });
const reasonBody = z.object({ reason: z.string() });

/** `assignee=me|none|<user id>` of the moderation lists (BACKEND_TASKS №77). */
function assigneeFilter(raw: RawQuery, me: string): string | undefined {
  const v = queryValue(raw, 'assignee')?.trim();
  if (!v) return undefined;
  return v === 'me' ? me : v;
}

const text = z.object({ ru: z.string().default(''), en: z.string().default(''), ro: z.string().default('') });
const patchBody = z.object({
  name: text.optional(),
  description: text.optional(),
  address: text.optional(),
  cuisine: z.array(z.string()).optional(),
  venue_type: z.string().max(32).optional(),
  phone: z.string().optional(),
  email: z.string().optional(),
  website: z.string().optional(),
  city_id: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  price_level: z.number().int().optional(),
  average_check: z.number().int().optional(),
  hours_text: z.string().optional(),
  /** BACKEND_TASKS №32: hours by weekday (Monday first, null = closed) and dated exceptions; hours_text follows. */
  opening_hours: z
    .object({
      week: z.array(z.object({ open: z.string(), close: z.string() }).nullable()).length(7),
      exceptions: z
        .array(z.object({ date: z.string(), closed: z.boolean().default(false), open: z.string().optional(), close: z.string().optional(), note: z.string().max(80).optional() }))
        .max(60)
        .default([]),
    })
    .optional(),
  /** BACKEND_TASKS №62: banquet phone and Telegram login ('' clears). */
  event_phone: z.string().max(32).optional(),
  event_telegram: z.string().max(64).optional(),
});
/** A change request: profile fields, plus photos to add (uploaded with change-photos) and to take down (№49). */
const changeBody = patchBody.extend({
  add_photos: z.array(z.string().min(1)).max(8).optional(),
  remove_photos: z.array(z.string().min(1)).max(8).optional(),
});
const photoBody = z.object({ url: z.string().min(1) });
const orphanQuery = z.object({
  dry_run: z.enum(['true', 'false']).optional(),
  min_age_hours: z.coerce.number().int().min(0).max(720).default(24),
});
const photoOrderBody = z.object({ photos: z.array(z.string().min(1)).min(1).max(8) });
const reviewBody = z.object({ status: z.string().min(1), reject_reason: z.string().optional() });
const changeReviewBody = z.object({ status: z.string().min(1), note: z.string().optional() });

/** Owner side of onboarding (roles restaurant, admin). */
@Roles('restaurant', 'admin')
@Controller('api/v1/restaurant')
export class ApplicationsController {
  constructor(private readonly apps: ApplicationsService) {}

  @Post('applications')
  async create(@CurrentUser() user: AuthUser) {
    return { application: await this.apps.create(user.id) };
  }

  @Get('applications')
  async mine(@CurrentUser() user: AuthUser) {
    return { applications: await this.apps.mine(user.id) };
  }

  @Get('applications/:id')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { application: await this.apps.get(user.id, id) };
  }

  @Delete('applications/:id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.apps.remove(user.id, id);
  }

  @Get('applications/:id/activity')
  async activity(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { activity: await this.apps.activity(user.id, id) };
  }

  @Patch('applications/:id')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: patchBody }) body: z.infer<typeof patchBody>) {
    return { application: await this.apps.update(user.id, id, body) };
  }

  /** Multipart field "photo": JPEG, PNG or WebP up to 5 MB. */
  @Post('applications/:id/photos')
  @UseInterceptors(FileInterceptor('photo', { storage: memoryStorage(), limits: { fileSize: 2 * MAX_IMAGE_BYTES, files: 1 } }))
  addPhoto(@CurrentUser() user: AuthUser, @Param('id') id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw badRequest('photo_required');
    if (file.size > MAX_IMAGE_BYTES) throw badRequest('file_too_large');
    const data = new Uint8Array(file.buffer);
    if (!sniffImage(data)) throw badRequest('invalid_file_type');
    return this.apps.addPhoto(user.id, id, data);
  }

  @Delete('applications/:id/photos')
  async removePhoto(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: photoBody }) body: z.infer<typeof photoBody>) {
    return { application: await this.apps.removePhoto(user.id, id, body.url) };
  }

  /** New order of the photos (all of them, each once); applies at once, to the live venue too (BACKEND_TASKS №25). */
  @Patch('applications/:id/photos/order')
  async reorderPhotos(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: photoOrderBody }) body: z.infer<typeof photoOrderBody>) {
    return { application: await this.apps.reorderPhotos(user.id, id, body.photos) };
  }

  /** The cover: one of the venue's photos, shown first (BACKEND_TASKS №25). */
  @Patch('applications/:id/cover')
  async setCover(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: photoBody }) body: z.infer<typeof photoBody>) {
    return { application: await this.apps.setCover(user.id, id, body.url) };
  }

  @Post('applications/:id/submit')
  @HttpCode(200)
  async submit(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { application: await this.apps.submit(user.id, id) };
  }

  /** SUBMITTED → DRAFT while no moderator has started (BACKEND_TASKS №50). */
  @Post('applications/:id/withdraw')
  @HttpCode(200)
  async withdraw(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { application: await this.apps.withdraw(user.id, id) };
  }

  /** A photo for a change request of an approved or published venue (multipart "photo"); add its URL to `add_photos`. */
  @Post('applications/:id/change-photos')
  @UseInterceptors(FileInterceptor('photo', { storage: memoryStorage(), limits: { fileSize: 2 * MAX_IMAGE_BYTES, files: 1 } }))
  uploadChangePhoto(@CurrentUser() user: AuthUser, @Param('id') id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw badRequest('photo_required');
    if (file.size > MAX_IMAGE_BYTES) throw badRequest('file_too_large');
    const data = new Uint8Array(file.buffer);
    if (!sniffImage(data)) throw badRequest('invalid_file_type');
    return this.apps.uploadChangePhoto(user.id, id, data);
  }

  @Post('applications/:id/change-requests')
  async requestChange(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: changeBody }) body: z.infer<typeof changeBody>) {
    return { change_request: await this.apps.requestChange(user.id, id, body) };
  }

  /** The owner withdraws a pending request (BACKEND_TASKS №19). */
  @Delete('applications/:id/change-requests/:requestId')
  async withdrawChange(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('requestId') requestId: string) {
    return { change_request: await this.apps.withdrawChange(user.id, id, requestId) };
  }

  @Get('change-requests')
  async changes(@CurrentUser() user: AuthUser) {
    return { change_requests: await this.apps.changes(user.id) };
  }
}

/** Moderation (admin). */
@Roles('admin')
@Controller('api/v1/admin')
export class AdminApplicationsController {
  constructor(private readonly apps: ApplicationsService) {}

  /**
   * ?q=&status=SUBMITTED,UNDER_REVIEW&assignee=me|none|<id>&limit=&cursor= (BACKEND_TASKS №75, №77).
   * Without `limit` every match is returned, as before.
   */
  @Get('applications')
  async list(@CurrentUser() user: AuthUser, @Query() raw: RawQuery) {
    const q = parseListQuery(raw);
    const statuses = parseEnumFilter(raw, 'status', APPLICATION_STATUSES);
    const { rows, total } = await this.apps.adminList({ ...q, statuses, assignee: assigneeFilter(raw, user.id) });
    return { applications: rows, ...pageInfo(total, q, rows.length) };
  }

  @Get('applications/:id')
  async get(@Param('id') id: string) {
    return { application: await this.apps.adminGet(id) };
  }

  /** Who works the application; null clears (BACKEND_TASKS №77). */
  @Patch('applications/:id/assignee')
  async assign(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: assignBody }) body: z.infer<typeof assignBody>) {
    return { application: await this.apps.assign(user.id, id, body.assignee_user_id) };
  }

  /** Internal notes, never shown to the owner (BACKEND_TASKS №77). */
  @Get('applications/:id/notes')
  async notes(@Param('id') id: string) {
    return { notes: await this.apps.notes(id) };
  }

  @Post('applications/:id/notes')
  async addNote(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: noteBody }) body: z.infer<typeof noteBody>) {
    return { note: await this.apps.addNote(user.id, id, body.body, body.change_request_id ?? '') };
  }

  @Patch('applications/:id/notes/:noteId')
  async editNote(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('noteId') noteId: string, @Body({ schema: noteEditBody }) body: z.infer<typeof noteEditBody>) {
    return { note: await this.apps.editNote(user.id, id, noteId, body.body) };
  }

  @Delete('applications/:id/notes/:noteId')
  deleteNote(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('noteId') noteId: string) {
    return this.apps.deleteNote(user.id, id, noteId);
  }

  /** Takes a published venue off the site with a reason (BACKEND_TASKS №78). */
  @Post('applications/:id/suspend')
  @HttpCode(200)
  async suspend(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: reasonBody }) body: z.infer<typeof reasonBody>) {
    return { application: await this.apps.suspend(user.id, id, body.reason) };
  }

  /** Puts a suspended venue back on the site. */
  @Post('applications/:id/restore')
  @HttpCode(200)
  async restore(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { application: await this.apps.restore(user.id, id) };
  }

  @Post('applications/:id/review')
  @HttpCode(200)
  async review(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: reviewBody }) body: z.infer<typeof reviewBody>) {
    return { application: await this.apps.review(user.id, id, body.status, body.reject_reason) };
  }

  @Post('applications/:id/publish')
  @HttpCode(200)
  publish(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.apps.publish(user.id, id);
  }

  /** ?q=&status=PENDING&assignee=me|none|<id>&limit=&cursor= (BACKEND_TASKS №75, №77). */
  @Get('change-requests')
  async changes(@CurrentUser() user: AuthUser, @Query() raw: RawQuery) {
    const q = parseListQuery(raw);
    const statuses = parseEnumFilter(raw, 'status', CHANGE_STATUSES);
    const { rows, total } = await this.apps.adminChanges({ ...q, statuses, assignee: assigneeFilter(raw, user.id) });
    return { change_requests: rows, ...pageInfo(total, q, rows.length) };
  }

  @Patch('change-requests/:id/assignee')
  async assignChange(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: assignBody }) body: z.infer<typeof assignBody>) {
    return { change_request: await this.apps.assignChange(user.id, id, body.assignee_user_id) };
  }

  /**
   * Storage clean-up (BACKEND_TASKS №51): ?dry_run=false deletes; by default only lists what would go.
   * ?min_age_hours (0–720, default 24): unreferenced files younger than that stay.
   */
  @Post('maintenance/orphan-media')
  @HttpCode(200)
  cleanupOrphanMedia(@Query({ schema: orphanQuery }) q: z.infer<typeof orphanQuery>) {
    return this.apps.cleanupOrphanMedia(q.dry_run !== 'false', q.min_age_hours);
  }

  @Post('change-requests/:id/review')
  @HttpCode(200)
  async reviewChange(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body({ schema: changeReviewBody }) body: z.infer<typeof changeReviewBody>) {
    return { change_request: await this.apps.reviewChange(user.id, id, body.status, body.note) };
  }
}
