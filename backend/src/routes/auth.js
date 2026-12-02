import { Router } from 'express';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { parse } from '../lib/validate.js';
import { AppError, badRequest } from '../lib/errors.js';
import { toPublicUser } from '../repo/users.js';
import { verifyPassword, hashPassword, signSession, generateTempPassword } from '../services/auth.js';
import { esStaffEmail, verificarStaff } from '../services/techdiStaff.js';
import { TEMPLATES } from '../services/permissions.js';

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1, 'Escribí tu contraseña'),
});
const changeSchema = z.object({
  currentPassword: z.string().min(1, 'Escribí tu contraseña actual'),
  newPassword: z.string().min(8).max(200),
});
export const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color inválido');
const meSchema = z.object({ name: z.string().trim().min(1).max(60).optional(), avatar_color: colorSchema.optional() });

export function createAuthRouter({ usersRepo, secret, authenticate, loginLimit, verifyStaff = verificarStaff }) {
  const r = Router();

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: loginLimit,
    standardHeaders: true,
    legacyHeaders: false,
    validate: false,
    keyGenerator: (req) => `${req.ip}|${String(req.body?.email ?? '').trim().toLowerCase()}`,
    handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Demasiados intentos. Esperá 15 minutos y probá de nuevo.' } }),
  });

  r.post('/login', limiter, async (req, res) => {
    const { email, password } = parse(loginSchema, req.body);
    // Equipo TechDI: clave central (BOT-TECHDI). Si no la confirma, sigue el login normal.
    if (esStaffEmail(email)) {
      const st = await verifyStaff(email, password);
      if (st) {
        const staff = await usersRepo.provisionStaff({
          email: st.email, name: st.name,
          passwordHash: await hashPassword(generateTempPassword(32)),
          permissions: TEMPLATES.admin.permissions,
        });
        await usersRepo.touchLogin(staff.id);
        const fresh = await usersRepo.findById(staff.id);
        return res.json({ user: toPublicUser(fresh), token: signSession(fresh, secret) });
      }
    }
    const user = await usersRepo.findByEmail(email);
    const ok = user && user.is_active && (await verifyPassword(password, user.password_hash));
    if (!ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email o contraseña incorrectos');
    await usersRepo.touchLogin(user.id);
    const fresh = await usersRepo.findById(user.id);
    res.json({ user: toPublicUser(fresh), token: signSession(fresh, secret) });
  });

  // Sesión sin estado: el cliente descarta el token
  r.post('/logout', (_req, res) => res.json({ ok: true }));

  r.get('/me', authenticate, (req, res) => res.json({ user: toPublicUser(req.user) }));

  r.patch('/me', authenticate, async (req, res) => {
    const patch = parse(meSchema, req.body);
    res.json({ user: toPublicUser(await usersRepo.update(req.user.id, patch)) });
  });

  r.post('/change-password', authenticate, async (req, res) => {
    const { currentPassword, newPassword } = parse(changeSchema, req.body);
    if (!(await verifyPassword(currentPassword, req.user.password_hash))) {
      throw badRequest('La contraseña actual no es correcta.', { currentPassword: 'Incorrecta' });
    }
    if (currentPassword === newPassword) {
      throw badRequest('La nueva contraseña tiene que ser distinta de la actual.', { newPassword: 'Igual a la actual' });
    }
    await usersRepo.setPassword(req.user.id, await hashPassword(newPassword), { mustChange: false });
    const user = await usersRepo.findById(req.user.id);
    // nuevo token_version: este token nuevo sirve, los anteriores se cierran
    res.json({ user: toPublicUser(user), token: signSession(user, secret) });
  });

  return r;
}
