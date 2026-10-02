import type { NextFunction, Request, Response } from 'express';
import type { Role } from '@strata/shared';
import { ApiError } from '../lib/errors.js';
import { verifyToken, type JwtPayload } from '../lib/auth.js';

declare global {
  namespace Express {
    interface Request {
      auth?: JwtPayload;
    }
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw ApiError.unauthorized();
  try {
    req.auth = verifyToken(header.slice(7));
  } catch {
    throw ApiError.unauthorized('Invalid or expired token');
  }
  next();
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) throw ApiError.unauthorized();
    if (!roles.includes(req.auth.role)) throw ApiError.forbidden();
    next();
  };
}

/**
 * Resolve the org scope for an org-scoped list/read. ADMIN may pass ?orgId= to
 * target any org (undefined = all orgs); other roles are pinned to their own org.
 */
export function orgScope(req: Request): string | undefined {
  const auth = req.auth!;
  if (auth.role === 'ADMIN') {
    const q = req.query.orgId;
    return typeof q === 'string' && q.length > 0 ? q : undefined;
  }
  if (!auth.orgId) throw ApiError.forbidden('No organization');
  return auth.orgId;
}
