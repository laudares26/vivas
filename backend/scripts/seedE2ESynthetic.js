// Contas e dados 100% fictícios para teste ponta a ponta (prefixo [TESTE]).
// Uso: E2E_PASSWORD=... node scripts/seedE2ESynthetic.js   (a senha nunca é impressa)
// E2E_DEACTIVATE=true desativa as contas e o link público ao final dos testes.
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../src/config/database');
const { ensurePlatformSchema } = require('../src/config/ensureSchema');
const { ensureClinicalSchema } = require('../src/config/ensureClinicalSchema');

const DOMAIN = 'example.com';
const PEOPLE = {
  medico: { email: `vivas.e2e.medico@${DOMAIN}`, name: '[TESTE] Dra. Ana Sintética', cpf: 'e2e-med-0001', specialty: 'Clínica geral', category: 'Médico' },
  psicologo: { email: `vivas.e2e.psicologo@${DOMAIN}`, name: '[TESTE] Psic. Bruno Fictício', cpf: 'e2e-psi-0001', specialty: 'Psicologia', category: 'Psicólogo' },
  paciente: { email: `vivas.e2e.paciente@${DOMAIN}`, name: '[TESTE] Carla Exemplo', cpf: 'e2e-pac-0001' },
  admin: { email: `vivas.e2e.gestor@${DOMAIN}`, name: '[TESTE] Gestor Fictício', role: 'gestor' },
};

async function upsertUser(email, name, role, hash) {
  const r = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
  if (r.rows.length) {
    await pool.query('UPDATE users SET password_hash = $1, active = true, full_name = $2, role = $3 WHERE id = $4', [hash, name, role, r.rows[0].id]);
    return r.rows[0].id;
  }
  const ins = await pool.query('INSERT INTO users (email, password_hash, full_name, role, active) VALUES ($1,$2,$3,$4,true) RETURNING id', [email, hash, name, role]);
  return ins.rows[0].id;
}

async function main() {
  await ensurePlatformSchema();
  await ensureClinicalSchema();
  const emails = Object.values(PEOPLE).map(p => p.email);
  if (process.env.E2E_DEACTIVATE === 'true') {
    await pool.query('UPDATE users SET active = false WHERE email = ANY($1)', [emails]);
    await pool.query(`UPDATE booking_settings SET enabled = false WHERE professional_id IN (SELECT id FROM professionals WHERE email = ANY($1))`, [emails]);
    console.log('contas de teste desativadas');
    return pool.end();
  }
  const pw = process.env.E2E_PASSWORD;
  if (!pw || pw.length < 12) throw new Error('E2E_PASSWORD ausente');
  const hash = await bcrypt.hash(pw, 10);
  const ids = {};
  for (const role of ['medico', 'psicologo']) {
    const p = PEOPLE[role];
    ids[role] = await upsertUser(p.email, p.name, role, hash);
    const pr = await pool.query('SELECT id FROM professionals WHERE email = $1', [p.email]);
    if (!pr.rows.length) {
      await pool.query(
        `INSERT INTO professionals (full_name, cpf, professional_id, category, specialty, email, crm_number, crm_uf) VALUES ($1,$2,$3,$4,$5,$6,$7,'MG')`,
        [p.name, p.cpf, role === 'medico' ? 'CRM-TESTE' : 'CRP-TESTE', p.category, p.specialty, p.email, role === 'medico' ? '000000' : '00/00000']
      );
    }
  }
  ids.gestor = await upsertUser(PEOPLE.admin.email, PEOPLE.admin.name, 'gestor', hash);
  ids.paciente = await upsertUser(PEOPLE.paciente.email, PEOPLE.paciente.name, 'paciente', hash);
  let pat = await pool.query('SELECT id FROM patients WHERE email = $1', [PEOPLE.paciente.email]);
  if (!pat.rows.length) {
    pat = await pool.query(
      `INSERT INTO patients (full_name, cpf, birth_date, gender, email, user_id, allergies, blood_type, convenio, status)
       VALUES ($1,$2,'1985-04-12','Feminino',$3,$4,'Dipirona (fictício)','O+','particular','Ativo') RETURNING id`,
      [PEOPLE.paciente.name, PEOPLE.paciente.cpf, PEOPLE.paciente.email, ids.paciente]
    );
  }
  const patientId = pat.rows[0].id;
  for (const role of ['medico', 'psicologo']) {
    await pool.query(
      'INSERT INTO professional_patient_relationships (professional_user_id, patient_user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [ids[role], ids.paciente]
    );
  }
  const hi = await pool.query('SELECT COUNT(*)::int AS n FROM health_indicators WHERE patient_user_id = $1', [ids.paciente]);
  if (!hi.rows[0].n) {
    const series = [[96, '2025-11-10'], [101, '2026-03-10'], [108, '2026-07-10'], [112, '2026-11-10']];
    for (const [v, d] of series) {
      await pool.query(
        `INSERT INTO health_indicators (patient_user_id, indicator_name, value, unit, recorded_at, source, flag) VALUES ($1,'glicemia_jejum',$2,'mg/dL',$3,'e2e',$4)`,
        [ids.paciente, v, d, v > 99 ? 'alto' : 'normal']
      ).catch(e => console.warn('indicador', e.message));
    }
  }
  console.log(JSON.stringify({ ok: true, patient_id: patientId, emails }));
  await pool.end();
}

main().catch(e => { console.error(e.message); process.exit(1); });
