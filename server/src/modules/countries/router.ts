import { Router } from 'express';
import { z } from 'zod';
import { Prisma, type Country } from '@prisma/client';
import type { CountryDto } from '@strata/shared';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { money } from '../../lib/serialize.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';

// Mounted WITHOUT requireAuth (GET is public) — protect mutations per-route.
export const countriesRouter = Router();

export function toCountryDto(c: Country): CountryDto {
  return {
    code: c.code,
    name: c.name,
    currency: c.currency,
    // fx rates carry up to 6 decimals — don't round them to cents.
    fxToUsd: new Prisma.Decimal(c.fxToUsd).toString(),
    employerBurdenPct: money(c.employerBurdenPct),
    probationMaxMonths: c.probationMaxMonths,
    minAnnualLeaveDays: c.minAnnualLeaveDays,
    noticePeriodDays: c.noticePeriodDays,
    platformFeeMonthly: money(c.platformFeeMonthly),
  };
}

countriesRouter.get('/', async (_req, res, next) => {
  try {
    const countries = await prisma.country.findMany({ orderBy: { name: 'asc' } });
    res.json(countries.map(toCountryDto));
  } catch (err) {
    next(err);
  }
});

/** Non-negative decimal given as a number or numeric string. */
const decimalInput = z.union([
  z.number().nonnegative(),
  z.string().regex(/^\d+(\.\d+)?$/, 'must be a non-negative decimal'),
]);
const nonNegInt = z.number().int().min(0);

const patchCountrySchema = z
  .object({
    fxToUsd: decimalInput.refine((v) => Number(v) > 0, 'fxToUsd must be positive').optional(),
    employerBurdenPct: decimalInput.refine((v) => Number(v) <= 100, 'must be <= 100').optional(),
    probationMaxMonths: nonNegInt.optional(),
    minAnnualLeaveDays: nonNegInt.optional(),
    noticePeriodDays: nonNegInt.optional(),
    platformFeeMonthly: decimalInput.optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'At least one field is required');

countriesRouter.patch('/:code', requireAuth, requireRole('ADMIN'), async (req, res, next) => {
  try {
    const body = patchCountrySchema.parse(req.body);
    const code = String(req.params.code).toUpperCase();
    const existing = await prisma.country.findUnique({ where: { code } });
    if (!existing) throw ApiError.notFound('Country not found');

    const data: Prisma.CountryUpdateInput = {};
    if (body.fxToUsd !== undefined) data.fxToUsd = new Prisma.Decimal(body.fxToUsd);
    if (body.employerBurdenPct !== undefined) data.employerBurdenPct = new Prisma.Decimal(body.employerBurdenPct);
    if (body.platformFeeMonthly !== undefined) data.platformFeeMonthly = new Prisma.Decimal(body.platformFeeMonthly);
    if (body.probationMaxMonths !== undefined) data.probationMaxMonths = body.probationMaxMonths;
    if (body.minAnnualLeaveDays !== undefined) data.minAnnualLeaveDays = body.minAnnualLeaveDays;
    if (body.noticePeriodDays !== undefined) data.noticePeriodDays = body.noticePeriodDays;

    const updated = await prisma.$transaction(async (tx) => {
      const country = await tx.country.update({ where: { code }, data });
      await audit(tx, {
        orgId: null,
        actorUserId: req.auth!.sub,
        action: 'country.update',
        entity: 'Country',
        entityId: code,
        meta: { changes: body, before: toCountryDto(existing) },
      });
      return country;
    });
    res.json(toCountryDto(updated));
  } catch (err) {
    next(err);
  }
});
