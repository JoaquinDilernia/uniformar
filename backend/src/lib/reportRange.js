import { z } from 'zod';
import { dateStr, parse } from './validate.js';
import { badRequest } from './errors.js';
import { artDate, daysBetween } from '../ads/metrics.js';

// Período de un reporte de pauta (Meta o Google): fechas válidas, ordenadas, sin futuro y hasta 93 días
const rangeSchema = z.object({ since: dateStr, until: dateStr });
export const MAX_REPORT_DAYS = 93;

export function parseRange(data) {
  const { since, until } = parse(rangeSchema, data);
  if (since > until) throw badRequest('La fecha de inicio tiene que ser anterior a la de fin.');
  if (until > artDate()) throw badRequest('El período no puede terminar en el futuro.');
  if (daysBetween(since, until) > MAX_REPORT_DAYS) throw badRequest(`El período puede tener hasta ${MAX_REPORT_DAYS} días.`);
  return { since, until };
}
