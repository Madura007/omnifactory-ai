import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiErrorEnvelope } from '@omnifactory/shared';
import { logger } from '../observability/logger.js';

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
): void {
  const envelope: ApiErrorEnvelope = {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
      requestId,
    },
    code,
    message,
    requestId,
  };
  res.status(status).json(envelope);
}

export function notFoundHandler(req: Request, res: Response): void {
  const requestId = req.requestId ?? 'unknown';
  sendError(res, 404, 'NOT_FOUND', `Route not found: ${req.method} ${req.path}`, requestId);
}

export function createErrorHandler(isProduction: boolean): ErrorRequestHandler {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = req.requestId ?? 'unknown';

    if (err instanceof AppError) {
      if (err.status >= 500) {
        logger.error('Application error', {
          requestId,
          userId: req.auth?.userId,
          code: err.code,
          status: err.status,
          error: err.message,
        });
      }
      sendError(res, err.status, err.code, err.message, requestId, err.details);
      return;
    }

    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      sendError(res, 400, 'INVALID_JSON', '请求体 JSON 格式无效。', requestId);
      return;
    }

    const message = err instanceof Error ? err.message : 'Internal server error';
    logger.error('Unhandled server error', {
      requestId,
      userId: req.auth?.userId,
      method: req.method,
      path: req.path,
      error: err instanceof Error ? err : String(err),
    });

    sendError(
      res,
      500,
      'INTERNAL_ERROR',
      isProduction ? '服务器内部错误，请联系管理员并提供 requestId。' : message,
      requestId,
    );
  };
}
