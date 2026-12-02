import { Router } from 'express';
import { createApp } from './app.js';
import { createUsersRepo } from './repo/users.js';
import { createClientsRepo } from './repo/clients.js';
import { createActivityRepo } from './repo/activity.js';
import { createIdeasRepo } from './repo/ideas.js';
import { createCalendarRepo } from './repo/calendar.js';
import { createProjectsRepo } from './repo/projects.js';
import { createHomeRepo } from './repo/home.js';
import { createFilesService } from './services/files.js';
import { createAuthenticate, requirePasswordChanged } from './middleware/authenticate.js';
import { createAuthRouter } from './routes/auth.js';
import { createUsersRouter } from './routes/users.js';
import { createSettingsRouter } from './routes/settings.js';
import { createFilesRouter, createPublicFilesRouter } from './routes/files.js';
import { createIdeasRouter } from './routes/ideas.js';
import { createCalendarRouter } from './routes/calendar.js';
import { createProjectsRouter } from './routes/projects.js';
import { createHomeRouter } from './routes/home.js';
import { createAdsRepo } from './repo/ads.js';
import { createAdsRouter } from './routes/ads.js';
import { adsConfigFromEnv, createAgentRunner, createExecutor } from './ads/agent.js';
import { createAdsChat } from './ads/chat.js';
import { createReportAnalyst } from './ads/reportAnalysis.js';
import { createIgPublisher } from './services/igPublisher.js';
import { createWebRepo } from './repo/web.js';
import { createPublicWebRouter, createWebRouter } from './routes/web.js';
import { createGoogleAdsRouter } from './routes/gads.js';
import { createGoogleExecutor } from './gads/executor.js';
import { createGoogleAgentRunner } from './gads/agent.js';
import { createGoogleImages } from './gads/images.js';
import { createGoogleChat } from './gads/chat.js';
import { GOOGLE_REPORT_SYSTEM } from './gads/reportAnalysis.js';

// ads (opcional): { meta, anthropic, config, model, gads } — sin meta/anthropic/gads la sección Pauta avisa qué falta
export function buildApp({ db, jwtSecret, storage, corsOrigin, staticDir, publicBaseUrl, loginLimit = 10, webLimit = 8, ads = {}, verifyStaff }) {
  if (!jwtSecret) throw new Error('Falta jwtSecret');
  if (!storage) throw new Error('Falta storage');

  const usersRepo = createUsersRepo(db);
  const clientsRepo = createClientsRepo(db);
  const activityRepo = createActivityRepo(db);
  const ideasRepo = createIdeasRepo(db);
  const calendarRepo = createCalendarRepo(db);
  const projectsRepo = createProjectsRepo(db);
  const files = createFilesService({ db, storage, uploadSecret: jwtSecret });
  const authenticate = createAuthenticate({ usersRepo, secret: jwtSecret });
  const adsRepo = createAdsRepo(db);
  const webRepo = createWebRepo(db);
  const adsConfig = ads.config ?? adsConfigFromEnv();
  const execute = ads.meta ? createExecutor({ meta: ads.meta, repo: adsRepo, files, config: adsConfig }) : null;
  const startRun = ads.meta && ads.anthropic
    ? createAgentRunner({ anthropic: ads.anthropic, meta: ads.meta, repo: adsRepo, execute, model: ads.model, config: adsConfig })
    : null;
  const igPublisher = ads.meta && adsConfig.igUserId ? createIgPublisher({ db, meta: ads.meta, files, igUserId: adsConfig.igUserId, publicBaseUrl }) : null;
  const analyzeReport = ads.meta && ads.anthropic ? createReportAnalyst({ anthropic: ads.anthropic, model: ads.model }) : null;
  const gadsRepo = createAdsRepo(db, { platform: 'google' });
  const analyzeGoogleReport = ads.gads && ads.anthropic ? createReportAnalyst({ anthropic: ads.anthropic, model: ads.model, system: GOOGLE_REPORT_SYSTEM }) : null;
  const gadsImages = createGoogleImages({ db, files });
  const gadsExecute = ads.gads ? createGoogleExecutor({ gads: ads.gads, images: gadsImages }) : null;
  const startGoogleRun = ads.gads && ads.anthropic
    ? createGoogleAgentRunner({ anthropic: ads.anthropic, gads: ads.gads, repo: gadsRepo, execute: gadsExecute, images: gadsImages, model: ads.model })
    : null;
  const chatReply = ads.meta && ads.anthropic ? createAdsChat({ anthropic: ads.anthropic, meta: ads.meta, repo: adsRepo, model: ads.model, config: adsConfig }) : null;
  const googleChatReply = ads.gads && ads.anthropic
    ? createGoogleChat({ anthropic: ads.anthropic, gads: ads.gads, repo: gadsRepo, execute: gadsExecute, images: gadsImages, model: ads.model })
    : null;

  const api = Router();
  api.use('/auth', createAuthRouter({ usersRepo, secret: jwtSecret, authenticate, loginLimit, ...(verifyStaff && { verifyStaff }) }));
  api.use(createPublicFilesRouter({ files }));
  // Formulario de cotización y reseñas de la web pública (sin sesión)
  api.use(createPublicWebRouter({ webRepo, limit: webLimit }));
  // Todo lo que sigue requiere sesión y contraseña ya cambiada
  api.use(authenticate, requirePasswordChanged);
  api.use('/users', createUsersRouter({ usersRepo }));
  api.use(createSettingsRouter({ db, clientsRepo }));
  api.use(createFilesRouter({ files }));
  api.use(createIdeasRouter({ db, ideasRepo, clientsRepo, activityRepo, files }));
  api.use(createCalendarRouter({ db, calendarRepo, files, igPublisher }));
  api.use(createProjectsRouter({ db, projectsRepo, activityRepo, files }));
  api.use(createHomeRouter({ homeRepo: createHomeRepo(db), storage }));
  api.use(createWebRouter({ webRepo }));
  api.use(createGoogleAdsRouter({ repo: gadsRepo, gads: ads.gads, startRun: startGoogleRun, execute: gadsExecute, images: gadsImages, chatReply: googleChatReply, analyzeReport: analyzeGoogleReport }));
  api.use(createAdsRouter({ repo: adsRepo, meta: ads.meta, startRun, execute, config: adsConfig, files, analyzeReport, chatReply }));

  const app = createApp({
    apiRouter: api,
    staticDir,
    corsOrigin,
    health: async () => {
      await db.query('SELECT 1');
      return { db: true };
    },
  });
  app.locals.files = files;
  app.locals.startAdsRun = startRun;
  app.locals.startGoogleRun = startGoogleRun;
  app.locals.igPublisher = igPublisher;
  return app;
}
