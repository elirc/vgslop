import { Router } from 'express';
import type { DashboardDto } from '@strata/shared';
import { prisma } from '../../db.js';
import { dateOnly, money, parseDateOnly } from '../../lib/serialize.js';
import { requireRole, orgScope } from '../../middleware/auth.js';

export const dashboardRouter = Router();

const EXPIRY_WINDOW_DAYS = 60;

dashboardRouter.get('/', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const orgId = orgScope(req); // undefined => platform-wide (ADMIN only)

    const today = parseDateOnly(dateOnly(new Date()));
    const horizon = new Date(today.getTime());
    horizon.setUTCDate(horizon.getUTCDate() + EXPIRY_WINDOW_DAYS);

    const [byStatusRows, byCountryRows, pendingTimeOff, pendingExpenses, awaiting, expiring, unpaid, nextRun] =
      await Promise.all([
        prisma.worker.groupBy({
          by: ['status'],
          where: { orgId, status: { not: 'TERMINATED' } },
          _count: { _all: true },
        }),
        prisma.worker.groupBy({
          by: ['countryCode'],
          where: { orgId, status: { not: 'TERMINATED' } },
          _count: { _all: true },
        }),
        prisma.timeOffRequest.count({ where: { orgId, status: 'PENDING' } }),
        prisma.expenseClaim.count({ where: { orgId, status: 'PENDING' } }),
        prisma.payrollRun.count({ where: { orgId, status: 'PENDING_APPROVAL' } }),
        prisma.complianceDocument.count({
          where: {
            status: 'VERIFIED',
            expiresOn: { gte: today, lte: horizon },
            worker: { orgId },
          },
        }),
        prisma.invoice.aggregate({
          _sum: { totalUsd: true },
          where: { orgId, status: { in: ['ISSUED', 'OVERDUE'] } },
        }),
        prisma.payrollRun.aggregate({
          _max: { periodEnd: true },
          where: { orgId, status: { not: 'PROCESSED' } },
        }),
      ]);

    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const row of byStatusRows) {
      byStatus[row.status] = row._count._all;
      total += row._count._all;
    }
    const byCountry: Record<string, number> = {};
    for (const row of byCountryRows) byCountry[row.countryCode] = row._count._all;

    const dto: DashboardDto = {
      headcount: { total, byStatus, byCountry },
      pendingTimeOff,
      pendingExpenses,
      payrollRunsAwaitingApproval: awaiting,
      expiringDocuments: expiring,
      unpaidInvoicesUsd: money(unpaid._sum.totalUsd ?? 0),
      nextPayrollPeriodEnd: nextRun._max.periodEnd ? dateOnly(nextRun._max.periodEnd) : null,
    };
    res.json(dto);
  } catch (err) {
    next(err);
  }
});
