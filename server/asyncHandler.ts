import type { Request, Response, NextFunction, RequestHandler } from 'express';

/** Express 4 does not catch errors from async handlers; this passes them to next() so they become a 500, not a crash. */
export function asyncHandler<R extends Request = Request>(fn: (req: R, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    fn(req as R, res, next).catch(next);
  };
}
