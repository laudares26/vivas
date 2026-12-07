require('dotenv').config();
const pool = require('../config/database');
const { ensurePlatformSchema } = require('../config/ensureSchema');

const PATIENT_EMAIL = 'paciente.ficticio@vivas.digital';

function atWeekday(offsetFromMonday, hour, minute = 0) {
  const now = new Date();
  const day = now.getDay();
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((day + 6) % 7) + offsetFromMonday);
  monday.setHours(hour, minute, 0, 0);
  return monday;
}

async function seedLaunchDemo() {
  await ensurePlatformSchema();

  const passwordSource = await pool.query(`SELECT password_hash FROM users WHERE email = 'maria@email.com' LIMIT 1`);
  const passwordHash = passwordSource.rows[0]?.password_hash;
  if (!passwordHash) {
    throw new Error('Rode npm run seed antes do seed de demonstração.');
  }

  const user = await pool.query(
    `INSERT INTO users (email, password_hash, full_name, role, avatar_color, active, lgpd_consent_at)
     VALUES ($1, $2, 'Paciente Fictício Demonstração', 'paciente', '#0F766E', true, NOW())
     ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, active = true
     RETURNING id`,
    [PATIENT_EMAIL, passwordHash]
  );
  const userId = user.rows[0].id;

  const patient = await pool.query(
    `INSERT INTO patients (full_name, cpf, birth_date, gender, email, user_id, convenio, status, notes)
     VALUES ('Paciente Fictício Demonstração', '000.000.000-00', '1980-01-15', 'Feminino', $1, $2, 'Demonstração', 'Ativo', 'Registro fictício para demonstração. Não é um paciente real.')
     ON CONFLICT (cpf) DO UPDATE SET email = EXCLUDED.email, user_id = EXCLUDED.user_id, full_name = EXCLUDED.full_name
     RETURNING id`,
    [PATIENT_EMAIL, userId]
  );
  const patientId = patient.rows[0].id;

  const brunoUser = await pool.query(`SELECT id FROM users WHERE email = 'bruno.hodos@gmail.com'`);
  const brunoPro = await pool.query(`SELECT id FROM professionals WHERE email = 'bruno.hodos@gmail.com'`);
  if (brunoUser.rows[0] && brunoPro.rows[0]) {
    await pool.query(
      `INSERT INTO professional_patient_relationships (professional_user_id, patient_user_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [brunoUser.rows[0].id, userId]
    );
  }

  await pool.query(`DELETE FROM health_indicators WHERE patient_user_id = $1 AND source = 'demo_ficticio'`, [userId]);
  const series = [
    ['leucocitos', [6200, 7000, 7800, 8600, 9400, 10200]],
    ['hemoglobina', [16.2, 15.6, 15.1, 14.6, 14.2, 13.8]],
  ];
  for (const [name, values] of series) {
    for (let i = 0; i < values.length; i++) {
      const when = new Date();
      when.setMonth(when.getMonth() - (values.length - 1 - i) * 3);
      await pool.query(
        `INSERT INTO health_indicators (patient_user_id, indicator_name, value, unit, recorded_at, source, exam_label)
         VALUES ($1,$2,$3,$4,$5,'demo_ficticio',$6)`,
        [userId, name, values[i], name === 'leucocitos' ? '/mm³' : 'g/dL', when.toISOString(), 'Série fictícia de demonstração']
      );
    }
  }

  const structured = {
    kind: 'laboratorio',
    source: 'local',
    provider: 'local',
    model: 'extracao-local',
    disclaimer: 'Apoio à decisão clínica. Esta saída não é diagnóstico nem prescrição. A decisão é sempre do médico (CFM nº 2.454/2026).',
    summary_apoio: 'Leitura de apoio de um laudo fictício. Os números abaixo alimentam a série longitudinal e não fecham diagnóstico.',
    error: null,
    results: [
      { exam: 'Hemoglobina', value: 13.2, unit: 'g/dL', reference_range: '13 a 17 g/dL', flag: 'normal', date: '2026-03-12' },
      { exam: 'Glicemia', value: 108, unit: 'mg/dL', reference_range: '70 a 99 mg/dL', flag: 'alto', date: '2026-03-12' },
      { exam: 'Leucócitos', value: 7200, unit: '/mm³', reference_range: '4000 a 11000 /mm³', flag: 'normal', date: '2026-03-12' },
    ],
  };
  const existingExam = await pool.query(`SELECT id FROM exams WHERE patient_id = $1 AND source = 'demo_ficticio' LIMIT 1`, [patientId]);
  if (!existingExam.rows.length) {
    await pool.query(
      `INSERT INTO exams (patient_id, professional_id, exam_name, category, status, result, ai_analysis, result_date, source, notes, ai_provider, ai_model)
       VALUES ($1,$2,'Hemograma fictício','laboratorial','concluido',$3,$4, NOW(),'demo_ficticio','Laudo sintético. Não é um exame real.','local','extracao-local')`,
      [
        patientId,
        brunoPro.rows[0]?.id || null,
        JSON.stringify(structured),
        'Apoio à leitura do exame. Não é diagnóstico nem prescrição.\n- Hemoglobina: 13.2 g/dL | referência 13 a 17 g/dL | sinal normal\n- Glicemia: 108 mg/dL | referência 70 a 99 mg/dL | sinal alto\n- Leucócitos: 7200 /mm³ | referência 4000 a 11000 /mm³ | sinal normal\nApoio à decisão clínica. Esta saída não é diagnóstico nem prescrição. A decisão é sempre do médico (CFM nº 2.454/2026).',
      ]
    );
  }

  let centro = await pool.query(`SELECT id FROM clinic_units WHERE name = 'Unidade Centro (fictícia)'`);
  if (!centro.rows.length) {
    centro = await pool.query(`INSERT INTO clinic_units (name, address) VALUES ('Unidade Centro (fictícia)', 'Rua de demonstração, 100') RETURNING id`);
    await pool.query(`INSERT INTO clinic_rooms (unit_id, name) VALUES ($1, 'Sala 1'), ($1, 'Sala 2')`, [centro.rows[0].id]);
  }
  let savassi = await pool.query(`SELECT id FROM clinic_units WHERE name = 'Unidade Savassi (fictícia)'`);
  if (!savassi.rows.length) {
    savassi = await pool.query(`INSERT INTO clinic_units (name, address) VALUES ('Unidade Savassi (fictícia)', 'Praça de demonstração, 20') RETURNING id`);
    await pool.query(`INSERT INTO clinic_rooms (unit_id, name) VALUES ($1, 'Consultório A')`, [savassi.rows[0].id]);
  }
  const roomCentro = await pool.query(`SELECT id FROM clinic_rooms WHERE unit_id = $1 ORDER BY name LIMIT 1`, [centro.rows[0].id]);
  const roomSavassi = await pool.query(`SELECT id FROM clinic_rooms WHERE unit_id = $1 ORDER BY name LIMIT 1`, [savassi.rows[0].id]);

  if (brunoPro.rows[0]) {
    await pool.query(`DELETE FROM appointments WHERE notes = 'Agenda fictícia de demonstração' AND professional_id = $1`, [brunoPro.rows[0].id]);
    const slots = [
      [0, 9, 'consulta', 'confirmado', centro.rows[0].id, roomCentro.rows[0]?.id],
      [0, 10, 'retorno', 'agendado', centro.rows[0].id, roomCentro.rows[0]?.id],
      [1, 11, 'telemedicina', 'agendado', savassi.rows[0].id, roomSavassi.rows[0]?.id],
      [2, 14, 'primeira_vez', 'chegou', centro.rows[0].id, roomCentro.rows[0]?.id],
      [3, 8, 'exame_procedimento', 'atendido', savassi.rows[0].id, roomSavassi.rows[0]?.id],
      [3, 16, 'encaixe', 'faltou', centro.rows[0].id, roomCentro.rows[0]?.id],
      [4, 12, 'bloqueio', 'agendado', centro.rows[0].id, roomCentro.rows[0]?.id],
    ];
    const colors = {
      consulta: '#7B1E3C', retorno: '#1D4ED8', telemedicina: '#6D28D9', primeira_vez: '#0F766E',
      exame_procedimento: '#B45309', encaixe: '#BE185D', bloqueio: '#64748B',
    };
    const durations = { consulta: 30, retorno: 20, telemedicina: 30, primeira_vez: 40, exame_procedimento: 45, encaixe: 15, bloqueio: 60 };
    for (const [day, hour, type, status, unitId, roomId] of slots) {
      await pool.query(
        `INSERT INTO appointments (patient_id, professional_id, date_time, duration_minutes, type, status, notes, unit_id, room_id, color)
         VALUES ($1,$2,$3,$4,$5,$6,'Agenda fictícia de demonstração',$7,$8,$9)`,
        [type === 'bloqueio' ? null : patientId, brunoPro.rows[0].id, atWeekday(day, hour).toISOString(), durations[type], type, status, unitId, roomId, colors[type]]
      );
    }
  }

  console.log(`Demonstração pronta. Paciente fictício: ${PATIENT_EMAIL}`);
  console.log('A senha é a mesma conta de demonstração já presente no seed público (maria@email.com).');
  await pool.end();
}

seedLaunchDemo().catch((err) => {
  console.error(err);
  process.exit(1);
});
