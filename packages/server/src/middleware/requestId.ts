import crypto from 'node:crypto';
import type { RequestHandler } from 'express';

const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;

export const requestIdMiddleware: RequestHandler = (req, res, next) => {
  const incoming = req.header('x-request-id');
  const requestId = incoming && SAFE_ID_RE.test(incoming) ? incoming : `req-${crypto.randomUUID().slice(0, 12)}`;
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
};
