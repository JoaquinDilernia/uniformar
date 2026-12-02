import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createTestContext } from './helpers/testApp.js';

// Acceso TechDI unificado: admin@techdi.com.ar entra con la clave central.
let ctx;
const verifyStaff = async (email, password) => (password === 'clave-central' ? { id: `techdi:${email.toLowerCase()}`, email: email.toLowerCase(), name: 'TechDI' } : null);
beforeAll(async () => { ctx = await createTestContext({ verifyStaff }); });
afterAll(() => ctx.close());

describe('acceso TechDI', () => {
  it('entra con la clave central, con acceso total y sin aparecer en la lista de usuarios', async () => {
    const res = await request(ctx.app).post('/api/auth/login').send({ email: 'admin@techdi.com.ar', password: 'clave-central' });
    expect(res.status).toBe(200);
    expect(res.body.user.manage_users).toBe(true);
    expect(res.body.user.must_change_password).toBe(false);
    expect(Object.values(res.body.user.permissions).every((l) => l === 'edit')).toBe(true);
    expect((await ctx.usersRepo.list()).some((u) => u.email === 'admin@techdi.com.ar')).toBe(false);
    // segunda vez: mismo usuario
    const otra = await request(ctx.app).post('/api/auth/login').send({ email: 'admin@techdi.com.ar', password: 'clave-central' });
    expect(otra.body.user.id).toBe(res.body.user.id);
  });

  it('con otra clave no entra', async () => {
    const res = await request(ctx.app).post('/api/auth/login').send({ email: 'admin@techdi.com.ar', password: 'otra' });
    expect(res.status).toBe(401);
  });
});
