import type { RequestHandler } from 'express';
import { sendError } from './errorHandler.js';

interface Bucket {
  timestamps: number[];
}

export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  keyPrefix: string;
  message?: string;
}): RequestHandler {
  const buckets = new Map<string, Bucket>();

  // Lightweight periodic cleanup to avoid unbounded memory growth
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - options.windowMs;
    for (const [k, bucket] of buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
      if (bucket.timestamps.length === 0) {
        buckets.delete(k);
      }
    }
  }, Math.max(options.windowMs, 30_000));
  cleanupTimer.unref?.();

  return (req, res, next) => {
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const userPart = req.auth?.userId ?? ip;
    const key = `${options.keyPrefix}:${userPart}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
      buckets.set(key, bucket);
    }

    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    if (bucket.timestamps.length >= options.max) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      sendError(
        res,
        429,
        'RATE_LIMITED',
        options.message ?? '请求过于频繁，请稍后再试。',
        req.requestId ?? 'unknown',
        { retryAfterSec },
      );
      return;
    }

    bucket.timestamps.push(now);
    next();
  };
}
