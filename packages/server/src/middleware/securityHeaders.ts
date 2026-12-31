import type { RequestHandler } from 'express';
import type { AppConfig } from '../config/env.js';
import { sendError } from './errorHandler.js';

export function createSecurityHeadersMiddleware(config: AppConfig): RequestHandler {
  const isProd = config.appMode === 'production';
  const allowedOrigins = new Set(config.corsOrigins);

  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'",
    );

    if (isProd || req.secure || req.header('x-forwarded-proto') === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const origin = req.header('origin');
    if (origin) {
      const host = req.header('host');
      const isSameOrigin =
        Boolean(host) && (origin === `http://${host}` || origin === `https://${host}`);
      const isAllowed = isSameOrigin || allowedOrigins.has(origin) || (!isProd && allowedOrigins.size === 0);

      if (isAllowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, X-CSRF-Token, X-Request-Id, Idempotency-Key, Authorization, X-API-Key, X-Metrics-Token',
        );
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      } else if (isProd) {
        if (req.method === 'OPTIONS') {
          sendError(res, 403, 'CORS_DENIED', 'Origin is not allowed by CORS policy.', req.requestId ?? 'unknown');
          return;
        }
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}
