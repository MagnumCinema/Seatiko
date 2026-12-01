import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { type AuthUser, CurrentUser, Roles } from '../../core/auth/auth.decorators.js';
import { adjustmentBody, revenueBody, ruleBody, workedBody } from './domain/payroll-input.js';
import { PayrollService } from './payroll.service.js';

type Range = { from?: string; to?: string };

/** Pay and venue finance (BACKEND_TASKS №74): owners and managers with venue.finance. */
@Roles('staff', 'restaurant', 'admin')
@Controller('api/v1/restaurant/venues/:venueId/payroll')
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Get('rules')
  rules(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return this.payroll.rules(user.id, id);
  }

  @Post('rules')
  @HttpCode(201)
  async createRule(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: ruleBody }) body: z.infer<typeof ruleBody>) {
    return { rule: await this.payroll.createRule(user.id, id, body) };
  }

  @Delete('rules/:ruleId')
  @HttpCode(204)
  deleteRule(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('ruleId') ruleId: string) {
    return this.payroll.deleteRule(user.id, id, ruleId);
  }

  @Get('adjustments')
  async adjustments(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Query() q: Range) {
    return { adjustments: await this.payroll.adjustments(user.id, id, q) };
  }

  @Post('adjustments')
  @HttpCode(201)
  async createAdjustment(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Body({ schema: adjustmentBody }) body: z.infer<typeof adjustmentBody>) {
    return { adjustment: await this.payroll.createAdjustment(user.id, id, body) };
  }

  @Delete('adjustments/:adjustmentId')
  @HttpCode(204)
  deleteAdjustment(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('adjustmentId') adjustmentId: string) {
    return this.payroll.deleteAdjustment(user.id, id, adjustmentId);
  }

  /** Marks a shift worked at the given (or planned) times; venue.finance or venue.shifts_manage. */
  @Put('shifts/:shiftId/worked')
  markWorked(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('shiftId') shiftId: string, @Body({ schema: workedBody }) body: z.infer<typeof workedBody>) {
    return this.payroll.markWorked(user.id, id, shiftId, body);
  }

  @Delete('shifts/:shiftId/worked')
  @HttpCode(204)
  unmarkWorked(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('shiftId') shiftId: string) {
    return this.payroll.unmarkWorked(user.id, id, shiftId);
  }

  /** Past shifts of the period nobody marked: worked as planned. */
  @Post('shifts/worked-as-planned')
  @HttpCode(200)
  markPlanned(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Query() q: Range) {
    return this.payroll.markPlannedWorked(user.id, id, q);
  }

  @Get('revenue')
  async revenue(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Query() q: Range) {
    return { days: await this.payroll.revenueDays(user.id, id, q) };
  }

  /** A day's sales through another POS; null clears it. */
  @Put('revenue/:day')
  setRevenue(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('day') day: string, @Body({ schema: revenueBody }) body: z.infer<typeof revenueBody>) {
    return this.payroll.setRevenueDay(user.id, id, day, body);
  }

  /** ?from&to (venue days, at most 93; this month by default): accruals, timesheet and finance, live. */
  @Get('report')
  report(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Query() q: Range) {
    return this.payroll.report(user.id, id, q);
  }

  @Get('periods')
  async periods(@CurrentUser() user: AuthUser, @Param('venueId') id: string) {
    return { periods: await this.payroll.periods(user.id, id) };
  }

  @Post('periods')
  @HttpCode(201)
  async createPeriod(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Query() q: Range) {
    return { period: await this.payroll.createPeriod(user.id, id, q) };
  }

  @Get('periods/:periodId')
  period(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('periodId') periodId: string) {
    return this.payroll.getPeriod(user.id, id, periodId);
  }

  @Post('periods/:periodId/lock')
  @HttpCode(200)
  async lock(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('periodId') periodId: string) {
    return { period: await this.payroll.lock(user.id, id, periodId) };
  }

  @Post('periods/:periodId/unlock')
  @HttpCode(200)
  async unlock(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('periodId') periodId: string) {
    return { period: await this.payroll.unlock(user.id, id, periodId) };
  }

  /** ?kind=accruals|timesheet: CSV for the accountant (Excel, ";"), marks the period exported. */
  @Get('periods/:periodId/export')
  async export(@CurrentUser() user: AuthUser, @Param('venueId') id: string, @Param('periodId') periodId: string, @Query('kind') kind: string | undefined, @Res({ passthrough: true }) res: Response) {
    const file = await this.payroll.export(user.id, id, periodId, kind ?? 'accruals');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return file.csv;
  }
}

/** A staff member's own pay sheet and the year's rates. */
@Controller('api/v1')
export class StaffPayController {
  constructor(private readonly payroll: PayrollService) {}

  @Get('staff/payroll')
  async mine(@CurrentUser() user: AuthUser, @Query('venue_id') venueId?: string) {
    return { payslips: await this.payroll.mine(user.id, venueId ?? '') };
  }

  @Get('payroll/tax-rates')
  async taxRates() {
    return { tax_rates: await this.payroll.taxRates() };
  }
}
