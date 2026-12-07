const pool = require('./database');

let ready = null;

async function ensurePlatformSchema() {
  if (ready) return ready;
  ready = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ai_call_log (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id UUID,
        purpose VARCHAR(80) NOT NULL,
        provider VARCHAR(40),
        model VARCHAR(80),
        status VARCHAR(20) NOT NULL,
        latency_ms INT,
        error TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_ai_call_log_created ON ai_call_log(created_at DESC);

      CREATE TABLE IF NOT EXISTS audit_log (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        actor_user_id UUID,
        action VARCHAR(80) NOT NULL,
        entity_type VARCHAR(40),
        entity_id VARCHAR(80),
        detail JSONB,
        ip VARCHAR(64),
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC);

      CREATE TABLE IF NOT EXISTS access_log (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id UUID,
        method VARCHAR(10),
        path VARCHAR(200),
        status INT,
        ip VARCHAR(64),
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_access_log_created ON access_log(created_at DESC);

      CREATE TABLE IF NOT EXISTS password_resets (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash VARCHAR(64) NOT NULL,
        expires_at TIMESTAMP NOT NULL,
        used_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS clinic_units (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        name VARCHAR(120) NOT NULL,
        address TEXT,
        active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS clinic_rooms (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        unit_id UUID REFERENCES clinic_units(id) ON DELETE CASCADE,
        name VARCHAR(80) NOT NULL,
        active BOOLEAN DEFAULT true
      );

      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS unit_id UUID;
      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS room_id UUID;
      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS color VARCHAR(20);
      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS recurrence VARCHAR(20) DEFAULT 'none';
      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS recurrence_until DATE;
      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS series_id UUID;
      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS rescheduled_from UUID;
      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS google_event_id TEXT;
      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS outlook_event_id TEXT;
      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS whatsapp_status VARCHAR(40);

      CREATE TABLE IF NOT EXISTS calendar_accounts (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        professional_id UUID REFERENCES professionals(id) ON DELETE CASCADE,
        user_id UUID,
        provider VARCHAR(20) NOT NULL,
        access_token TEXT,
        refresh_token TEXT,
        expires_at TIMESTAMP,
        calendar_id TEXT,
        email TEXT,
        created_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(professional_id, provider)
      );

      ALTER TABLE users ADD COLUMN IF NOT EXISTS lgpd_consent_at TIMESTAMP;
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS source VARCHAR(30) DEFAULT 'manual';
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS exam_text TEXT;
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS ai_provider VARCHAR(40);
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS ai_model VARCHAR(80);
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS ai_error TEXT;
      ALTER TABLE health_indicators ADD COLUMN IF NOT EXISTS reference_range VARCHAR(80);
      ALTER TABLE health_indicators ADD COLUMN IF NOT EXISTS flag VARCHAR(20);
      ALTER TABLE health_indicators ADD COLUMN IF NOT EXISTS exam_label VARCHAR(160);
      ALTER TABLE dicom_studies ADD COLUMN IF NOT EXISTS ai_analysis TEXT;
      ALTER TABLE dicom_studies ADD COLUMN IF NOT EXISTS ai_provider VARCHAR(40);
      ALTER TABLE dicom_studies ADD COLUMN IF NOT EXISTS ai_model VARCHAR(80);

      ALTER TABLE users ADD COLUMN IF NOT EXISTS cpf VARCHAR(14);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date DATE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS council_type VARCHAR(20);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS council_number VARCHAR(30);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS council_uf VARCHAR(2);
      ALTER TABLE professionals ADD COLUMN IF NOT EXISTS birth_date DATE;
      ALTER TABLE professionals ADD COLUMN IF NOT EXISTS crm_number VARCHAR(30);
      ALTER TABLE professionals ADD COLUMN IF NOT EXISTS crm_uf VARCHAR(2);

      ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS memed_id VARCHAR(80);
      ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS memed_status VARCHAR(40);
      ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS memed_link TEXT;
      ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS memed_pdf_url TEXT;
      ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS source VARCHAR(30) DEFAULT 'manual';

      CREATE TABLE IF NOT EXISTS signed_documents (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        patient_id UUID,
        professional_id UUID,
        created_by UUID,
        kind VARCHAR(40) NOT NULL,
        title VARCHAR(200),
        status VARCHAR(30) NOT NULL,
        signature_mode VARCHAR(20) NOT NULL,
        test_only BOOLEAN DEFAULT false,
        policy_oid VARCHAR(80),
        validation_url TEXT,
        sha256 VARCHAR(64),
        pdf BYTEA NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS prescriber_certificates (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        professional_id UUID NOT NULL REFERENCES professionals(id) ON DELETE CASCADE,
        pfx_encrypted TEXT NOT NULL,
        passphrase_encrypted TEXT NOT NULL,
        label VARCHAR(120),
        created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cloud_signature_sessions (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        professional_id UUID NOT NULL,
        user_id UUID,
        code_verifier TEXT,
        access_token_encrypted TEXT,
        expires_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

module.exports = { ensurePlatformSchema };
