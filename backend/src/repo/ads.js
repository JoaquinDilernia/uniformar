import { conflict, notFound } from '../lib/errors.js';

const DECISION_COLS = `d.id, d.run_id, d.chat_id, d.tool, d.input, d.title, d.reason, d.expected_impact, d.status, d.result, d.error,
  d.outcome, d.created_at, d.decided_at, u.name AS decided_by_name`;
const QUESTION_SELECT = 'SELECT q.*, u.name AS answered_by_name FROM ad_questions q LEFT JOIN users u ON u.id = q.answered_by';

// platform: 'meta' (default) o 'google'. Corridas, decisiones, aprendizajes, preguntas, pedidos y ajustes
// y consultas (chats) van separados por plataforma; piezas, posts de IG y lecturas de reportes son solo de Meta.
export function createAdsRepo(db, { platform = 'meta' } = {}) {
  const P = platform;
  const settingsId = platform === 'google' ? 2 : 1;
  const one = async (sql, params, msg) => {
    const { rows } = await db.query(sql, params);
    if (!rows[0] && msg) throw notFound(msg);
    return rows[0];
  };

  return {
    getSettings: () => one('SELECT agent_enabled, autonomous, monthly_cap_ars, business_notes, updated_at FROM ad_settings WHERE id = $1', [settingsId]),
    async updateSettings(patch) {
      const cols = Object.keys(patch);
      if (!cols.length) return this.getSettings();
      const set = cols.map((c, i) => `${c} = $${i + 1}`).join(', ');
      await db.query(`UPDATE ad_settings SET ${set}, updated_at = now() WHERE id = ${settingsId}`, Object.values(patch));
      return this.getSettings();
    },

    startRun: (kind, userId) => one('INSERT INTO ad_runs (kind, started_by, platform) VALUES ($1, $2, $3) RETURNING *', [kind, userId ?? null, P]),
    finishRun: (id, { status, report = '', error = null }) => one(
      'UPDATE ad_runs SET status = $2, report = $3, error = $4, finished_at = now() WHERE id = $1 RETURNING *',
      [id, status, report, error],
    ),
    runningRun: () => one("SELECT * FROM ad_runs WHERE platform = $1 AND status = 'running' AND started_at > now() - interval '30 minutes' ORDER BY started_at DESC LIMIT 1", [P]),
    async listRuns(limit = 10) {
      const { rows } = await db.query(
        'SELECT r.*, u.name AS started_by_name FROM ad_runs r LEFT JOIN users u ON u.id = r.started_by WHERE r.platform = $2 ORDER BY r.started_at DESC LIMIT $1',
        [limit, P],
      );
      return rows;
    },

    addDecision: (d) => one(
      `INSERT INTO ad_decisions (run_id, chat_id, tool, input, title, reason, expected_impact, status, result, error, platform)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [d.runId ?? null, d.chatId ?? null, d.tool, d.input ?? {}, d.title ?? '', d.reason ?? '', d.expectedImpact ?? '', d.status, d.result ?? null, d.error ?? null, P],
    ),
    getDecision: (id) => one(`SELECT ${DECISION_COLS} FROM ad_decisions d LEFT JOIN users u ON u.id = d.decided_by WHERE d.id = $1 AND d.platform = $2`, [id, P], 'No existe esa recomendación.'),
    async listDecisions({ status, limit = 50 } = {}) {
      const { rows } = await db.query(
        `SELECT ${DECISION_COLS} FROM ad_decisions d LEFT JOIN users u ON u.id = d.decided_by
         WHERE d.platform = $3 AND ($1::text IS NULL OR d.status = $1) ORDER BY d.created_at DESC LIMIT $2`,
        [status ?? null, limit, P],
      );
      return rows;
    },
    // Marca la decisión como tomada solo si seguía pendiente (evita doble aprobación)
    async claimPending(id, userId, status) {
      const { rows } = await db.query(
        "UPDATE ad_decisions SET status = $3, decided_by = $2, decided_at = now() WHERE id = $1 AND platform = $4 AND status = 'pending' RETURNING *",
        [id, userId, status, P],
      );
      if (!rows[0]) {
        await this.getDecision(id);
        throw conflict('Esta recomendación ya fue resuelta.');
      }
      return rows[0];
    },
    setDecisionResult: (id, { status, result = null, error = null }) => one(
      'UPDATE ad_decisions SET status = $2, result = $3, error = $4 WHERE id = $1 RETURNING *', [id, status, result, error],
    ),
    recordOutcome: (id, outcome) => one('UPDATE ad_decisions SET outcome = $2 WHERE id = $1 AND platform = $3 RETURNING id', [id, outcome, P], 'No existe esa decisión.'),
    async executedWithoutOutcome(olderThanHours = 48) {
      const { rows } = await db.query(
        `SELECT id, tool, input, title, reason, created_at, decided_at FROM ad_decisions
         WHERE platform = $2 AND status = 'executed' AND outcome IS NULL AND coalesce(decided_at, created_at) < now() - make_interval(hours => $1)
         ORDER BY created_at LIMIT 20`,
        [olderThanHours, P],
      );
      return rows;
    },

    createCreative: (c, userId) => one(
      'INSERT INTO ad_creatives (name, copy, headline, notes, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [c.name, c.copy, c.headline ?? '', c.notes ?? '', userId],
    ),
    getCreative: (id) => one('SELECT * FROM ad_creatives WHERE id = $1', [id], 'No existe esa pieza.'),
    async updateCreative(id, patch) {
      const cols = Object.keys(patch);
      if (!cols.length) return this.getCreative(id);
      const set = cols.map((c, i) => `${c} = $${i + 2}`).join(', ');
      return one(`UPDATE ad_creatives SET ${set} WHERE id = $1 RETURNING *`, [id, ...Object.values(patch)], 'No existe esa pieza.');
    },
    async claimCreative(id) {
      const { rows } = await db.query("UPDATE ad_creatives SET status = 'publishing' WHERE id = $1 AND status = 'unused' RETURNING *", [id]);
      if (rows[0]) return rows[0];
      const c = await this.getCreative(id);
      if (c.status === 'used') throw conflict(`La pieza "${c.name}" ya se publicó (anuncio ${c.meta_ad_id}).`);
      if (c.status === 'publishing') throw conflict(`La pieza "${c.name}" se está publicando. Esperá a que termine.`);
      throw conflict(`La pieza "${c.name}" está archivada.`);
    },
    releaseCreative: (id) => db.query("UPDATE ad_creatives SET status = 'unused' WHERE id = $1 AND status = 'publishing'", [id]),
    markCreativeUsed: (id, adId, adsetId) => one(
      "UPDATE ad_creatives SET status = 'used', meta_ad_id = $2, meta_adset_id = $3, used_at = now() WHERE id = $1 RETURNING *",
      [id, adId, adsetId],
    ),
    async listCreatives({ status } = {}) {
      const { rows } = await db.query(
        `SELECT c.*,
           (SELECT f.id FROM files f WHERE f.owner_type = 'ad_feed' AND f.owner_id = c.id LIMIT 1) AS feed_file_id,
           (SELECT f.id FROM files f WHERE f.owner_type = 'ad_story' AND f.owner_id = c.id LIMIT 1) AS story_file_id,
           (SELECT f.kind FROM files f WHERE f.owner_type = 'ad_feed' AND f.owner_id = c.id LIMIT 1) AS feed_kind,
           (SELECT f.kind FROM files f WHERE f.owner_type = 'ad_story' AND f.owner_id = c.id LIMIT 1) AS story_kind
         FROM ad_creatives c WHERE ($1::text IS NULL OR c.status = $1) ORDER BY c.created_at DESC`,
        [status ?? null],
      );
      return rows;
    },

    addRequest: (r) => one('INSERT INTO ad_creative_requests (concept, style_notes, reason, platform) VALUES ($1, $2, $3, $4) RETURNING *', [r.concept, r.styleNotes ?? '', r.reason ?? '', P]),
    async listRequests({ status = 'open' } = {}) {
      const { rows } = await db.query('SELECT * FROM ad_creative_requests WHERE status = $1 AND platform = $2 ORDER BY created_at DESC LIMIT 50', [status, P]);
      return rows;
    },
    closeRequest: (id) => one("UPDATE ad_creative_requests SET status = 'done', closed_at = now() WHERE id = $1 AND platform = $2 RETURNING *", [id, P], 'No existe ese pedido.'),

    async upsertLearning({ learning_id: id, text, evidence, status = 'active' }) {
      if (id) {
        return one('UPDATE ad_learnings SET text = $2, evidence = $3, status = $4, updated_at = now() WHERE id = $1 AND platform = $5 RETURNING *',
          [id, text, evidence ?? '', status, P], 'No existe ese aprendizaje.');
      }
      return one('INSERT INTO ad_learnings (text, evidence, status, platform) VALUES ($1, $2, $3, $4) RETURNING *', [text, evidence ?? '', status, P]);
    },
    async listLearnings({ activeOnly = false } = {}) {
      const { rows } = await db.query(
        `SELECT * FROM ad_learnings WHERE platform = $2 AND ($1::boolean = false OR status = 'active') ORDER BY updated_at DESC LIMIT 100`, [activeOnly, P],
      );
      return rows;
    },
    async deleteLearning(id) {
      const { rowCount } = await db.query('DELETE FROM ad_learnings WHERE id = $1 AND platform = $2', [id, P]);
      if (!rowCount) throw notFound('No existe ese aprendizaje.');
    },

    // quick_answers es jsonb: el array va serializado (pg mandaría un array de Postgres)
    addQuestion: (q) => one(
      'INSERT INTO ad_questions (run_id, question, why, quick_answers, platform) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [q.runId ?? null, q.question, q.why ?? '', JSON.stringify(q.quickAnswers ?? []), P],
    ),
    getQuestion: (id) => one(`${QUESTION_SELECT} WHERE q.id = $1 AND q.platform = $2`, [id, P], 'No existe esa pregunta.'),
    async listQuestions({ status = 'open', limit = 30 } = {}) {
      const { rows } = await db.query(
        `${QUESTION_SELECT} WHERE q.status = $1 AND q.platform = $3 ORDER BY coalesce(q.answered_at, q.created_at) DESC LIMIT $2`,
        [status, limit, P],
      );
      return rows;
    },
    countOpenQuestions: async () => (await one("SELECT count(*)::int AS n FROM ad_questions WHERE status = 'open' AND platform = $1", [P])).n,
    // Solo si sigue abierta: evita que dos personas respondan la misma
    async answerQuestion(id, answer, userId) {
      const { rows } = await db.query(
        "UPDATE ad_questions SET status = 'answered', answer = $2, answered_by = $3, answered_at = now() WHERE id = $1 AND platform = $4 AND status = 'open' RETURNING id",
        [id, answer, userId, P],
      );
      if (!rows[0]) {
        await this.getQuestion(id);
        throw conflict('Esta pregunta ya fue respondida o descartada.');
      }
      return this.getQuestion(id);
    },
    async dismissQuestion(id) {
      const { rows } = await db.query("UPDATE ad_questions SET status = 'dismissed' WHERE id = $1 AND platform = $2 AND status = 'open' RETURNING id", [id, P]);
      if (!rows[0]) {
        await this.getQuestion(id);
        throw conflict('Esta pregunta ya fue respondida o descartada.');
      }
      return this.getQuestion(id);
    },
    // Respondidas desde que ARRANCÓ la última corrida terminada: lo que se contestó durante esa corrida no lo vio
    async answeredSinceLastRun() {
      const { rows } = await db.query(
        `SELECT q.question, q.answer, q.answered_at, u.name AS answered_by_name
         FROM ad_questions q LEFT JOIN users u ON u.id = q.answered_by
         WHERE q.status = 'answered' AND q.platform = $1
           AND q.answered_at > coalesce((SELECT max(started_at) FROM ad_runs WHERE status = 'done' AND platform = $1), '-infinity'::timestamptz)
         ORDER BY q.answered_at LIMIT 20`,
        [P],
      );
      return rows;
    },

    addReportAnalysis: ({ since, until, text, userId }) => one(
      'INSERT INTO ad_report_analyses (since, until, text, created_by, platform) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [since, until, text, userId ?? null, P],
    ),
    latestReportAnalysis: (since, until) => one(
      `SELECT a.*, u.name AS created_by_name FROM ad_report_analyses a LEFT JOIN users u ON u.id = a.created_by
       WHERE a.since = $1 AND a.until = $2 AND a.platform = $3 ORDER BY a.created_at DESC LIMIT 1`,
      [since, until, P],
    ),

    // Reserva antes de llamar a Meta: si el post ya está (o se está promocionando) en ese conjunto, 409
    async reserveIgPromotion(p) {
      const { rows } = await db.query(
        `INSERT INTO ad_ig_promotions (ig_media_id, permalink, meta_adset_id, adset_name, created_by)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (ig_media_id, meta_adset_id) DO NOTHING RETURNING *`,
        [p.igMediaId, p.permalink ?? '', p.adsetId, p.adsetName ?? '', p.userId ?? null],
      );
      if (!rows[0]) throw conflict('Ese post ya está promocionado en ese conjunto.');
      return rows[0];
    },
    completeIgPromotion: (id, adId) => one('UPDATE ad_ig_promotions SET meta_ad_id = $2 WHERE id = $1 RETURNING *', [id, adId]),
    releaseIgPromotion: (id) => db.query('DELETE FROM ad_ig_promotions WHERE id = $1 AND meta_ad_id IS NULL', [id]),
    // Consultas del equipo al agente
    createChat: (title, userId) => one('INSERT INTO ad_chats (title, created_by, platform) VALUES ($1, $2, $3) RETURNING *', [title, userId ?? null, P]),
    getChat: (id) => one(
      'SELECT c.*, u.name AS created_by_name FROM ad_chats c LEFT JOIN users u ON u.id = c.created_by WHERE c.id = $1 AND c.platform = $2',
      [id, P], 'No existe esa conversación.',
    ),
    async listChats(limit = 30) {
      const { rows } = await db.query(
        `SELECT c.*, u.name AS created_by_name, (SELECT count(*)::int FROM ad_chat_messages m WHERE m.chat_id = c.id) AS message_count
         FROM ad_chats c LEFT JOIN users u ON u.id = c.created_by WHERE c.platform = $2 ORDER BY c.updated_at DESC LIMIT $1`,
        [limit, P],
      );
      return rows;
    },
    deleteChat: (id) => one('DELETE FROM ad_chats WHERE id = $1 AND platform = $2 RETURNING id', [id, P], 'No existe esa conversación.'),
    // actions es jsonb: el array va serializado
    async addChatMessage({ chatId, role, content, actions = [], authorId = null }) {
      const msg = await one(
        'INSERT INTO ad_chat_messages (chat_id, role, content, actions, author_id) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [chatId, role, content, JSON.stringify(actions), authorId],
      );
      await db.query('UPDATE ad_chats SET updated_at = now() WHERE id = $1', [chatId]);
      return msg;
    },
    async listChatMessages(chatId) {
      const { rows } = await db.query(
        `SELECT m.*, u.name AS author_name FROM ad_chat_messages m LEFT JOIN users u ON u.id = m.author_id
         WHERE m.chat_id = $1 ORDER BY m.created_at, m.id`,
        [chatId],
      );
      return rows;
    },
    // Lo que el equipo escribió en el chat desde que ARRANCÓ la última corrida terminada (igual que las respuestas)
    async chatSinceLastRun() {
      const { rows } = await db.query(
        `SELECT m.content, m.created_at, u.name AS author_name, c.title AS chat
         FROM ad_chat_messages m JOIN ad_chats c ON c.id = m.chat_id LEFT JOIN users u ON u.id = m.author_id
         WHERE m.role = 'user' AND c.platform = $1
           AND m.created_at > coalesce((SELECT max(started_at) FROM ad_runs WHERE status = 'done' AND platform = $1), '-infinity'::timestamptz)
         ORDER BY m.created_at LIMIT 40`,
        [P],
      );
      return rows;
    },

    async listIgPromotions() {
      const { rows } = await db.query('SELECT * FROM ad_ig_promotions WHERE meta_ad_id IS NOT NULL ORDER BY created_at DESC LIMIT 500');
      return rows;
    },
  };
}
