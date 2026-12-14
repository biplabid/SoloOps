import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { config } from '../config.ts';
import { HttpError, fromPgError, unauthorized } from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId: string;
      requestId: string;
      /** Populated by validate(); typed per-route via the generic helpers. */
      valid: { body?: unknown; query?: unknown; params?: unknown };
    }
  }
}

export function requestId(): RequestHandler {
  return (req, res, next) => {
    // Cloud Run forwards a trace header; reuse it so logs correlate.
    const incoming = req.header('x-cloud-trace-context')?.split('/')[0];
    req.requestId = incoming || req.header('x-request-id') || randomUUID();
    res.setHeader('x-request-id', req.requestId);
    next();
  };
}

/**
 * Resolves the acting user.
 *
 * AUTH_MODE=dev     every request is DEV_USER_ID (local only)
 * AUTH_MODE=header  trusts X-SoloOps-User; only safe behind IAP or a gateway
 *                   that sets it and strips any client-supplied value
 * AUTH_MODE=jwt     NOT IMPLEMENTED - verify the bearer token against JWKS_URI
 *                   and map the `sub` claim to users.external_sub here
 */
export function auth(): RequestHandler {
  return (req, _res, next) => {
    switch (config.AUTH_MODE) {
      case 'dev':
        req.userId = config.DEV_USER_ID;
        return next();
      case 'header': {
        const id = req.header('x-soloops-user');
        if (!id) return next(unauthorized('X-SoloOps-User header missing'));
        req.userId = id;
        return next();
      }
      case 'jwt':
        return next(
          new HttpError(
            'internal',
            'AUTH_MODE=jwt is not implemented yet: wire JWKS verification in middleware/index.ts',
          ),
        );
      default:
        return next(unauthorized());
    }
  };
}

type Schemas = { body?: ZodTypeAny; query?: ZodTypeAny; params?: ZodTypeAny };

/** Parses and replaces body/query/params, surfacing a 422 with field paths. */
export function validate(schemas: Schemas): RequestHandler {
  return (req, _res, next) => {
    try {
      req.valid = {};
      if (schemas.params) req.valid.params = schemas.params.parse(req.params);
      if (schemas.query) req.valid.query = schemas.query.parse(req.query);
      if (schemas.body) req.valid.body = schemas.body.parse(req.body);
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        next(
          new HttpError(
            'validation_failed',
            'request failed validation',
            err.issues.map((i) => ({ path: i.path.join('.'), message: i.message, code: i.code })),
          ),
        );
        return;
      }
      next(err);
    }
  };
}

/** Typed accessors so routes do not cast req.valid by hand. */
export const body = <T extends ZodTypeAny>(req: Request, _s: T): z.infer<T> =>
  req.valid.body as z.infer<T>;
export const queryOf = <T extends ZodTypeAny>(req: Request, _s: T): z.infer<T> =>
  req.valid.query as z.infer<T>;
export const paramsOf = <T extends ZodTypeAny>(req: Request, _s: T): z.infer<T> =>
  req.valid.params as z.infer<T>;

/** Wraps an async handler so a rejected promise reaches the error middleware. */
export function asyncRoute(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

export function notFoundHandler(): RequestHandler {
  return (req, res) => {
    res.status(404).json({
      error: {
        code: 'not_found',
        message: `no route for ${req.method} ${req.path}`,
        requestId: req.requestId,
      },
    });
  };
}

export function errorHandler() {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const http = err instanceof HttpError ? err : fromPgError(err);

    if (http) {
      // Expected, client-correctable: log at warn without a stack.
      logger.warn(
        { requestId: req.requestId, code: http.code, path: req.path },
        http.message,
      );
      res.status(http.status).json({
        error: {
          code: http.code,
          message: http.message,
          ...(http.details === undefined ? {} : { details: http.details }),
          requestId: req.requestId,
        },
      });
      return;
    }

    // Unexpected: log the full error, return nothing revealing.
    logger.error({ err, requestId: req.requestId, path: req.path }, 'unhandled error');
    res.status(500).json({
      error: {
        code: 'internal',
        message: 'an unexpected error occurred',
        requestId: req.requestId,
      },
    });
  };
}
