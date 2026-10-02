import { Router } from 'express';
import { z } from 'zod';
import type { AuthResponse, UserDto } from '@strata/shared';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { hashPassword, verifyPassword, signToken } from '../../lib/auth.js';
import { audit } from '../../lib/audit.js';
import { requireAuth } from '../../middleware/auth.js';

export const authRouter = Router();

function toUserDto(u: { id: string; email: string; name: string; role: UserDto['role']; orgId: string | null; workerId: string | null }): UserDto {
  return { id: u.id, email: u.email, name: u.name, role: u.role, orgId: u.orgId, workerId: u.workerId };
}

const registerOrgSchema = z.object({
  orgName: z.string().min(1).max(200),
  legalName: z.string().min(1).max(200).optional(),
  countryCode: z.string().length(3),
  name: z.string().min(1).max(200),
  email: z.string().email().toLowerCase(),
  password: z.string().min(8).max(100),
});

authRouter.post('/register-org', async (req, res, next) => {
  try {
    const body = registerOrgSchema.parse(req.body);
    const country = await prisma.country.findUnique({ where: { code: body.countryCode } });
    if (!country) throw ApiError.badRequest(`Unsupported country: ${body.countryCode}`, 'unsupported_country');
    const existing = await prisma.user.findUnique({ where: { email: body.email } });
    if (existing) throw ApiError.conflict('An account with this email already exists', 'email_taken');

    const { user } = await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: { name: body.orgName, legalName: body.legalName ?? body.orgName, countryCode: body.countryCode },
      });
      const user = await tx.user.create({
        data: {
          email: body.email,
          passwordHash: hashPassword(body.password),
          name: body.name,
          role: 'CLIENT_ADMIN',
          orgId: org.id,
        },
      });
      await audit(tx, { orgId: org.id, actorUserId: user.id, action: 'org.register', entity: 'Organization', entityId: org.id, meta: { name: org.name } });
      return { org, user };
    });

    const token = signToken({ sub: user.id, role: user.role, orgId: user.orgId, workerId: user.workerId });
    const payload: AuthResponse = { token, user: toUserDto(user) };
    res.status(201).json(payload);
  } catch (err) {
    next(err);
  }
});

const loginSchema = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(1),
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: body.email } });
    if (!user || !verifyPassword(body.password, user.passwordHash)) {
      throw ApiError.unauthorized('Invalid email or password');
    }
    const token = signToken({ sub: user.id, role: user.role, orgId: user.orgId, workerId: user.workerId });
    const payload: AuthResponse = { token, user: toUserDto(user) };
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.auth!.sub } });
    if (!user) throw ApiError.unauthorized();
    res.json(toUserDto(user));
  } catch (err) {
    next(err);
  }
});
