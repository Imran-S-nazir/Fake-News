import { Router, Request, Response, NextFunction } from 'express';
import {
  findUserByEmail,
  findUserById,
  createUser,
  UserRow,
  addBookmark,
  removeBookmark,
  getBookmarksForUser,
  canUserAccessVerification,
  updatePasswordHash,
} from '../db';
import {
  hashPassword,
  verifyPassword,
  needsRehash,
  burnPasswordCheck,
  generateToken,
  verifyToken,
  toPublicUser,
  initAuthSecret,
} from '../authService';
import { asyncHandler } from '../asyncHandler';
import { loginLockedFor, recordLoginFailure, recordLoginSuccess, takeRegistrationSlot, minutesText } from '../loginGuard';

export const authRouter = Router();

const clientIp = (req: Request) => req.ip || req.socket.remoteAddress || 'unknown';

function tooMany(res: Response, seconds: number, message: string) {
  res.setHeader('Retry-After', String(seconds));
  return res.status(429).json({ error: `${message} Try again in ${minutesText(seconds)}.` });
}

export interface AuthenticatedRequest extends Request {
  user?: {
    userId: string;
    email: string;
    role: string;
  };
}

// Authentication middleware to extract user if Bearer token present
export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  initAuthSecret().then(() => requireAuthReady(req, res, next), next);
}
function requireAuthReady(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }

  const token = authHeader.split(' ')[1];
  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Session expired or invalid token.' });
  }

  req.user = payload;
  next();
}

// Optional Auth middleware (doesn't reject if unauthenticated)
export function optionalAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  initAuthSecret().then(() => optionalAuthReady(req, res, next), next);
}
function optionalAuthReady(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    const payload = verifyToken(token);
    if (payload) {
      req.user = payload;
    }
  }
  next();
}

// POST /api/auth/register
authRouter.post('/register', async (req: Request, res: Response) => {
  try {
    const { name, email, password, role } = req.body;

    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      return res.status(400).json({ error: 'Full name is required (minimum 2 characters).' });
    }

    if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ error: 'A valid email address is required.' });
    }

    if (!password || typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const wait = takeRegistrationSlot(clientIp(req));
    if (wait) return tooMany(res, wait, 'Too many new accounts from this network.');

    await initAuthSecret();
    const existing = await findUserByEmail(email.trim());
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const newUser: UserRow = {
      id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password_hash: await hashPassword(password),
      role: role || 'Fact-Checking Member',
      avatar_url: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(name.trim())}&backgroundColor=0f766e`,
      created_at: new Date().toISOString(),
    };

    await createUser(newUser);

    const token = generateToken({
      userId: newUser.id,
      email: newUser.email,
      role: newUser.role,
    });

    res.status(201).json({
      message: 'Account registered successfully.',
      token,
      user: toPublicUser(newUser),
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Registration failed', details: err.message });
  }
});

// POST /api/auth/login
authRouter.post('/login', async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    // Refuse locked e-mails and networks before any password hashing.
    const ip = clientIp(req);
    const wait = loginLockedFor(email, ip);
    if (wait) return tooMany(res, wait, 'Too many failed sign-in attempts.');

    await initAuthSecret();
    const user = await findUserByEmail(email.trim());
    if (!user) {
      await burnPasswordCheck(password);
      recordLoginFailure(email, ip);
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const isValid = await verifyPassword(password, user.password_hash);
    if (!isValid) {
      recordLoginFailure(email, ip);
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    recordLoginSuccess(email);

    // Upgrade an old or weaker hash now that we have the correct password. A failure here must not block login.
    if (needsRehash(user.password_hash)) {
      try {
        await updatePasswordHash(user.id, await hashPassword(password));
      } catch (err: any) {
        console.warn('[Auth] Could not upgrade a stored password hash:', err?.message || err);
      }
    }

    const token = generateToken({
      userId: user.id,
      email: user.email,
      role: user.role,
    });

    res.json({
      message: 'Login successful.',
      token,
      user: toPublicUser(user),
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Login failed', details: err.message });
  }
});

// GET /api/auth/me
authRouter.get('/me', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  const user = await findUserById(req.user.userId);
  if (!user) {
    return res.status(404).json({ error: 'User profile not found.' });
  }

  res.json({
    user: toPublicUser(user),
  });
}));

// POST /api/auth/logout
authRouter.post('/logout', (req: Request, res: Response) => {
  res.json({ success: true, message: 'Logged out successfully.' });
});

// GET /api/auth/bookmarks
authRouter.get('/bookmarks', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
  const bookmarks = await getBookmarksForUser(req.user!.userId);
  res.json({ bookmarks });
}));

// POST /api/auth/bookmarks
authRouter.post('/bookmarks', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
  const { verificationId, notes } = req.body ?? {};
  if (typeof verificationId !== 'string' || !verificationId.trim() || verificationId.length > 200) {
    return res.status(400).json({ error: 'Verification ID required.' });
  }
  if (notes !== undefined && notes !== null && (typeof notes !== 'string' || notes.length > 1000)) {
    return res.status(400).json({ error: 'Notes must be text of at most 1000 characters.' });
  }
  // Same 404 for "missing" and "someone else's" so IDs of private records can't be probed
  if (!(await canUserAccessVerification(verificationId, req.user!.userId))) {
    return res.status(404).json({ error: 'Verification not found.' });
  }
  await addBookmark(req.user!.userId, verificationId, notes || undefined);
  res.json({ success: true, message: 'Analysis bookmarked successfully.' });
}));

// DELETE /api/auth/bookmarks/:id
authRouter.delete('/bookmarks/:id', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
  const success = await removeBookmark(req.user!.userId, req.params.id);
  res.json({ success });
}));
