// Additive schema for the clinical modules finished in the 24/11 cycle:
// evolutions with field-level audit, clinical documents (atestado / pedido de
// exame), telemedicine rooms, psychology sessions + PHQ-9/GAD-7, online
// self-scheduling and LGPD data-rights requests. Only CREATE ... IF NOT EXISTS
// and ADD COLUMN IF NOT EXISTS: safe to run on existing data, any number of times.
const pool = require('./database');

let ready = null;

async function ensureClinicalSchema() {
  if (ready) return ready;
  ready = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS clinical_evolutions (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
        professional_id UUID REFERENCES professionals(id) ON DELETE SET NULL,
        author_user_id UUID NOT NULL,
        appointment_id UUID,
        specialty VARCHAR(40) NOT NULL,
        title VARCHAR(200),
        fields JSONB NOT NULL DEFAULT '{}'::jsonb,
        version INT NOT NULL DEFAULT 1,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_clinical_evolutions_patient ON clinical_evolutions(patient_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS clinical_evolution_audit (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        evolution_id UUID NOT NULL,
        patient_id UUID,
        user_id UUID,
        user_name VARCHAR(255),
        user_role VARCHAR(30),
        action VARCHAR(20) NOT NULL,
        field VARCHAR(80),
        old_value TEXT,
        new_value TEXT,
        ip VARCHAR(64),
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_evolution_audit_evo ON clinical_evolution_audit(evolution_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS clinical_documents (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
        professional_id UUID REFERENCES professionals(id) ON DELETE SET NULL,
        author_user_id UUID,
        appointment_id UUID,
        evolution_id UUID,
        kind VARCHAR(30) NOT NULL,
        title VARCHAR(200),
        content JSONB NOT NULL DEFAULT '{}'::jsonb,
        professional_name VARCHAR(255),
        council_type VARCHAR(20),
        council_number VARCHAR(30),
        council_uf VARCHAR(2),
        pdf BYTEA,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_clinical_documents_patient ON clinical_documents(patient_id, created_at DESC);

      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS tele_room VARCHAR(80);
      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS booking_source VARCHAR(20);

      CREATE TABLE IF NOT EXISTS mental_session_notes (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
        professional_id UUID REFERENCES professionals(id) ON DELETE SET NULL,
        author_user_id UUID NOT NULL,
        appointment_id UUID,
        session_date TIMESTAMP NOT NULL DEFAULT NOW(),
        mood VARCHAR(40),
        themes TEXT,
        content TEXT,
        plan TEXT,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_mental_notes_patient ON mental_session_notes(patient_id, session_date DESC);

      CREATE TABLE IF NOT EXISTS mental_scales (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
        professional_id UUID REFERENCES professionals(id) ON DELETE SET NULL,
        author_user_id UUID,
        appointment_id UUID,
        scale VARCHAR(10) NOT NULL,
        answers JSONB NOT NULL,
        score INT NOT NULL,
        severity VARCHAR(40),
        item9_flag BOOLEAN DEFAULT false,
        applied_at TIMESTAMP DEFAULT NOW(),
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_mental_scales_patient ON mental_scales(patient_id, applied_at);

      CREATE TABLE IF NOT EXISTS booking_settings (
        professional_id UUID PRIMARY KEY REFERENCES professionals(id) ON DELETE CASCADE,
        slug VARCHAR(80) UNIQUE NOT NULL,
        enabled BOOLEAN DEFAULT false,
        weekdays VARCHAR(20) DEFAULT '1,2,3,4,5',
        start_time VARCHAR(5) DEFAULT '08:00',
        end_time VARCHAR(5) DEFAULT '18:00',
        lunch_start VARCHAR(5) DEFAULT '12:00',
        lunch_end VARCHAR(5) DEFAULT '13:00',
        slot_minutes INT DEFAULT 30,
        days_ahead INT DEFAULT 21,
        min_notice_hours INT DEFAULT 2,
        allow_types VARCHAR(80) DEFAULT 'consulta,primeira_vez',
        intro TEXT,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS lgpd_requests (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id UUID,
        patient_id UUID,
        requester_name VARCHAR(255),
        requester_email VARCHAR(255),
        request_type VARCHAR(20) NOT NULL,
        details TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'aberto',
        response TEXT,
        handled_by UUID,
        handled_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_lgpd_requests_status ON lgpd_requests(status, created_at DESC);
    `);
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

module.exports = { ensureClinicalSchema };
