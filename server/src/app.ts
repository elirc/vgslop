import express from 'express';
import cors from 'cors';
import { errorMiddleware } from './lib/errors.js';
import { requireAuth } from './middleware/auth.js';
import { authRouter } from './modules/auth/router.js';
import { countriesRouter } from './modules/countries/router.js';
import { orgsRouter } from './modules/orgs/router.js';
import { quotesRouter } from './modules/quotes/router.js';
import { workersRouter } from './modules/workers/router.js';
import { documentsRouter } from './modules/documents/router.js';
import { contractsRouter } from './modules/contracts/router.js';
import { payrollRouter } from './modules/payroll/router.js';
import { timeoffRouter } from './modules/timeoff/router.js';
import { expensesRouter } from './modules/expenses/router.js';
import { invoicesRouter } from './modules/invoices/router.js';
import { dashboardRouter } from './modules/dashboard/router.js';
import { auditRouter } from './modules/audit/router.js';

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/countries', countriesRouter);
  app.use('/api/orgs', requireAuth, orgsRouter);
  app.use('/api/quotes', requireAuth, quotesRouter);
  app.use('/api/workers', requireAuth, workersRouter);
  app.use('/api', requireAuth, documentsRouter); // /workers/:id/documents + /documents/:id/*
  app.use('/api/contracts', requireAuth, contractsRouter);
  app.use('/api', requireAuth, payrollRouter); // /payroll/runs* + /payslips/mine
  app.use('/api/timeoff', requireAuth, timeoffRouter);
  app.use('/api/expenses', requireAuth, expensesRouter);
  app.use('/api/invoices', requireAuth, invoicesRouter);
  app.use('/api/dashboard', requireAuth, dashboardRouter);
  app.use('/api/audit', requireAuth, auditRouter);

  app.use(errorMiddleware);
  return app;
}
