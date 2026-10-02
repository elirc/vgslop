import { execSync } from 'node:child_process';

const TEST_URL = 'postgresql://postgres:postgres@localhost:5432/strata_test';

export default async function setup() {
  // Push the schema to the dedicated test database (creates it if missing).
  execSync('npx prisma db push --skip-generate --accept-data-loss', {
    cwd: new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    env: { ...process.env, DATABASE_URL: TEST_URL },
    stdio: 'inherit',
  });

  // Seed reference countries (idempotent upserts).
  process.env.DATABASE_URL = TEST_URL;
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_URL } } });
  const countries = [
    { code: 'USA', name: 'United States', currency: 'USD', fxToUsd: '1', employerBurdenPct: '12.50', probationMaxMonths: 6, minAnnualLeaveDays: 0, noticePeriodDays: 0, platformFeeMonthly: '599.00' },
    { code: 'DEU', name: 'Germany', currency: 'EUR', fxToUsd: '1.08', employerBurdenPct: '21.50', probationMaxMonths: 6, minAnnualLeaveDays: 20, noticePeriodDays: 28, platformFeeMonthly: '649.00' },
    { code: 'GBR', name: 'United Kingdom', currency: 'GBP', fxToUsd: '1.27', employerBurdenPct: '15.05', probationMaxMonths: 6, minAnnualLeaveDays: 28, noticePeriodDays: 7, platformFeeMonthly: '599.00' },
    { code: 'PHL', name: 'Philippines', currency: 'PHP', fxToUsd: '0.017', employerBurdenPct: '10.75', probationMaxMonths: 6, minAnnualLeaveDays: 5, noticePeriodDays: 30, platformFeeMonthly: '399.00' },
    { code: 'IND', name: 'India', currency: 'INR', fxToUsd: '0.012', employerBurdenPct: '16.75', probationMaxMonths: 6, minAnnualLeaveDays: 15, noticePeriodDays: 30, platformFeeMonthly: '399.00' },
    { code: 'CAN', name: 'Canada', currency: 'CAD', fxToUsd: '0.72', employerBurdenPct: '14.00', probationMaxMonths: 3, minAnnualLeaveDays: 10, noticePeriodDays: 14, platformFeeMonthly: '549.00' },
  ];
  for (const c of countries) {
    await prisma.country.upsert({ where: { code: c.code }, create: c, update: c });
  }
  await prisma.$disconnect();
}
