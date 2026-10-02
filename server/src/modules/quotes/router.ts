import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import type { Quote } from '@prisma/client';
import type { QuoteDto } from '@strata/shared';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { money, iso } from '../../lib/serialize.js';
import { requireRole, orgScope } from '../../middleware/auth.js';

export const quotesRouter = Router();

const D = Prisma.Decimal;

function toQuoteDto(q: Quote): QuoteDto {
  return {
    id: q.id,
    orgId: q.orgId,
    countryCode: q.countryCode,
    currency: q.currency,
    grossAnnualSalary: money(q.grossAnnualSalary),
    employerBurden: money(q.employerBurden),
    platformFeeAnnual: money(q.platformFeeAnnual),
    totalAnnualCost: money(q.totalAnnualCost),
    totalAnnualCostUsd: money(q.totalAnnualCostUsd),
    createdAt: iso(q.createdAt)!,
  };
}

/** Pure quote engine — all Decimal, each output rounded to 2dp. */
export function computeQuote(args: {
  gross: Prisma.Decimal;
  employerBurdenPct: Prisma.Decimal;
  platformFeeMonthly: Prisma.Decimal;
  fxToUsd: Prisma.Decimal;
}) {
  const r2 = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const gross = new D(args.gross);
  const burden = gross.mul(args.employerBurdenPct).div(100);
  const feeAnnualUsd = new D(args.platformFeeMonthly).mul(12);
  const totalLocal = gross.plus(burden).plus(feeAnnualUsd.div(args.fxToUsd));
  const totalUsd = gross.plus(burden).mul(args.fxToUsd).plus(feeAnnualUsd);
  return {
    grossAnnualSalary: r2(gross),
    employerBurden: r2(burden),
    platformFeeAnnual: r2(feeAnnualUsd),
    totalAnnualCost: r2(totalLocal),
    totalAnnualCostUsd: r2(totalUsd),
  };
}

const moneyInput = z
  .union([z.number(), z.string()])
  .refine((v) => /^-?\d+(\.\d+)?$/.test(String(v).trim()), 'must be a number')
  .transform((v) => new D(String(v).trim()))
  .refine((d) => d.gt(0), 'must be greater than 0')
  .refine((d) => d.lt('1000000000000'), 'too large');

const createQuoteSchema = z.object({
  countryCode: z.string().length(3),
  grossAnnualSalary: moneyInput,
  orgId: z.string().min(1).optional(),
});

quotesRouter.post('/', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const body = createQuoteSchema.parse(req.body);
    const auth = req.auth!;

    let orgId: string;
    if (auth.role === 'ADMIN') {
      if (!body.orgId) throw ApiError.badRequest('orgId is required for platform admins', 'org_required');
      const org = await prisma.organization.findUnique({ where: { id: body.orgId } });
      if (!org) throw ApiError.notFound('Organization not found');
      orgId = org.id;
    } else {
      if (!auth.orgId) throw ApiError.forbidden('No organization');
      orgId = auth.orgId;
    }

    const country = await prisma.country.findUnique({ where: { code: body.countryCode } });
    if (!country) throw ApiError.badRequest(`Unsupported country: ${body.countryCode}`, 'unsupported_country');

    const calc = computeQuote({
      gross: body.grossAnnualSalary,
      employerBurdenPct: country.employerBurdenPct,
      platformFeeMonthly: country.platformFeeMonthly,
      fxToUsd: country.fxToUsd,
    });

    const quote = await prisma.$transaction(async (tx) => {
      const q = await tx.quote.create({
        data: {
          orgId,
          countryCode: country.code,
          currency: country.currency,
          ...calc,
          createdById: auth.sub,
        },
      });
      await audit(tx, {
        orgId,
        actorUserId: auth.sub,
        action: 'quote.create',
        entity: 'Quote',
        entityId: q.id,
        meta: {
          countryCode: q.countryCode,
          grossAnnualSalary: money(q.grossAnnualSalary),
          totalAnnualCostUsd: money(q.totalAnnualCostUsd),
        },
      });
      return q;
    });

    res.status(201).json(toQuoteDto(quote));
  } catch (err) {
    next(err);
  }
});

quotesRouter.get('/', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const orgId = orgScope(req);
    const quotes = await prisma.quote.findMany({
      where: orgId ? { orgId } : {},
      orderBy: { createdAt: 'desc' },
    });
    res.json(quotes.map(toQuoteDto));
  } catch (err) {
    next(err);
  }
});
