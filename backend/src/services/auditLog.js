const pool = require('../config/database');
const { ensurePlatformSchema } = require('../config/ensureSchema');

async function logAudit({ actorId, action, entityType, entityId, detail, ip }) {
  try {
    await ensurePlatformSchema();
    await pool.query(
      `INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, detail, ip)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [actorId || null, action, entityType || null, entityId ? String(entityId) : null, detail || null, ip || null]
    );
  } catch (err) {
    console.warn('[audit]', err.message);
  }
}

async function logAccess({ userId, method, path, status, ip }) {
  try {
    await ensurePlatformSchema();
    await pool.query(
      `INSERT INTO access_log (user_id, method, path, status, ip) VALUES ($1,$2,$3,$4,$5)`,
      [userId || null, method || null, String(path || '').slice(0, 200), status || null, ip || null]
    );
  } catch (err) {
    console.warn('[access]', err.message);
  }
}

module.exports = { logAudit, logAccess };
