// Shared server-side access rules for the clinical modules.
// Mirrors the isolation already used by /api/ehr: a medico/psicologo only reaches
// patients linked to them (relationship, own consultation or own appointment);
// a patient only reaches their own record; admin/gestor/enfermagem see the clinic.
const pool = require('../config/database');

const PROFESSIONAL_ROLES = ['medico', 'psicologo'];
const CLINICAL_ROLES = ['admin', 'gestor', 'medico', 'psicologo', 'enfermagem'];
const MANAGER_ROLES = ['admin', 'gestor'];

async function resolveProfessional(user) {
  if (!user?.email) return null;
  const r = await pool.query(
    `SELECT id, full_name, specialty, category, professional_id, crm_number, crm_uf, email
     FROM professionals WHERE email = $1 ORDER BY created_at ASC LIMIT 1`,
    [user.email]
  ).catch(async () => pool.query(
    `SELECT id, full_name, specialty, category, professional_id, email
     FROM professionals WHERE email = $1 ORDER BY created_at ASC LIMIT 1`,
    [user.email]
  ));
  return r.rows[0] || null;
}

async function resolveOwnPatientId(user) {
  const byUser = await pool.query('SELECT id FROM patients WHERE user_id = $1 LIMIT 1', [user.id]).catch(() => ({ rows: [] }));
  if (byUser.rows.length) return byUser.rows[0].id;
  const byEmail = await pool.query('SELECT id FROM patients WHERE email = $1 ORDER BY created_at ASC LIMIT 1', [user.email]);
  return byEmail.rows[0]?.id || null;
}

// Returns the users.id that owns a patients row (health_indicators are keyed by it).
async function patientUserId(patientId) {
  const r = await pool.query(
    `SELECT COALESCE(p.user_id, u.id) AS uid FROM patients p
     LEFT JOIN users u ON u.email = p.email AND u.role = 'paciente'
     WHERE p.id = $1 LIMIT 1`,
    [patientId]
  ).catch(() => ({ rows: [] }));
  return r.rows[0]?.uid || null;
}

async function canAccessPatient(user, patientId) {
  if (!user || !patientId) return false;
  if (!/^[0-9a-f-]{36}$/i.test(String(patientId))) return false;
  const role = user.role;
  if (MANAGER_ROLES.includes(role) || role === 'enfermagem') {
    const r = await pool.query('SELECT 1 FROM patients WHERE id = $1', [patientId]);
    return r.rowCount > 0;
  }
  if (PROFESSIONAL_ROLES.includes(role)) {
    const allowed = await pool.query(
      `SELECT 1 WHERE
         EXISTS (SELECT 1 FROM patients p WHERE p.id = $1 AND p.email IN (
           SELECT u.email FROM users u
           JOIN professional_patient_relationships ppr ON ppr.patient_user_id = u.id
           WHERE ppr.professional_user_id = $2))
         OR EXISTS (SELECT 1 FROM medical_records mr JOIN professionals pr ON pr.id = mr.professional_id
                    WHERE pr.email = $3 AND mr.patient_id = $1)
         OR EXISTS (SELECT 1 FROM appointments a JOIN professionals pr ON pr.id = a.professional_id
                    WHERE pr.email = $3 AND a.patient_id = $1)
       LIMIT 1`,
      [patientId, user.id, user.email]
    );
    return allowed.rowCount > 0;
  }
  if (role === 'paciente') {
    const own = await resolveOwnPatientId(user);
    return own === patientId;
  }
  return false;
}

function clientIp(req) {
  return String(req.headers['fly-client-ip'] || req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim().slice(0, 64);
}

module.exports = {
  PROFESSIONAL_ROLES, CLINICAL_ROLES, MANAGER_ROLES,
  resolveProfessional, resolveOwnPatientId, patientUserId, canAccessPatient, clientIp,
};
