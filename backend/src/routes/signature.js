const express = require('express');
const multer = require('multer');
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { authenticate } = require('./auth');
const icp = require('../services/icpSignature');
const { ensurePlatformSchema } = require('../config/ensureSchema');
const { logAudit } = require('../services/auditLog');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });
const PRESCRIBERS = ['medico'];

function secret() {
  return process.env.JWT_SECRET || 'vivas-dev-only-secret';
}

async function professionalIdFor(user) {
  const { rows } = await pool.query('SELECT id, full_name, cpf FROM professionals WHERE email = $1 LIMIT 1', [user.email]);
  return rows[0] || null;
}

router.get('/status', authenticate, async (req, res) => {
  await ensurePlatformSchema();
  const prof = await professionalIdFor(req.user);
  let hasCert = false;
  if (prof) {
    const cert = await pool.query('SELECT 1 FROM prescriber_certificates WHERE professional_id = $1 LIMIT 1', [prof.id]);
    hasCert = cert.rows.length > 0;
  }
  res.json({ ...icp.status(), has_certificate: hasCert, can_sign: PRESCRIBERS.includes(req.user.role) });
});

router.post('/certificate', authenticate, upload.single('pfx'), async (req, res) => {
  try {
    if (!PRESCRIBERS.includes(req.user.role)) return res.status(403).json({ error: 'Somente o médico envia o certificado A1.' });
    if (!icp.a1Configured()) return res.status(400).json({ error: 'Guarda de certificado desligada. Defina CERT_STORAGE_KEY.' });
    if (!req.file) return res.status(400).json({ error: 'Envie o arquivo .pfx.' });
    const passphrase = req.body.passphrase || '';
    await ensurePlatformSchema();
    const prof = await professionalIdFor(req.user);
    if (!prof) return res.status(400).json({ error: 'Cadastro de profissional não encontrado para este usuário.' });
    const pfxEnc = icp.encryptBuffer(req.file.buffer);
    const passEnc = icp.encryptBuffer(Buffer.from(passphrase, 'utf8'));
    await pool.query('DELETE FROM prescriber_certificates WHERE professional_id = $1', [prof.id]);
    await pool.query(
      `INSERT INTO prescriber_certificates (professional_id, pfx_encrypted, passphrase_encrypted, label)
       VALUES ($1,$2,$3,$4)`,
      [prof.id, pfxEnc, passEnc, 'A1']
    );
    await logAudit({ actorId: req.user.id, action: 'signature.certificate_upload', entityType: 'professional', entityId: prof.id, ip: req.ip });
    res.json({ ok: true });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Não foi possível guardar o certificado.' });
  }
});

router.get('/cloud/start', authenticate, async (req, res) => {
  try {
    if (!PRESCRIBERS.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
    if (!icp.cloudConfigured()) return res.status(400).json({ error: 'Certificado em nuvem desligado. Defina CSC_BASE_URL, CSC_CLIENT_ID e CSC_CLIENT_SECRET.' });
    await ensurePlatformSchema();
    const prof = await professionalIdFor(req.user);
    if (!prof) return res.status(400).json({ error: 'Cadastro de profissional não encontrado.' });
    const { verifier, challenge } = icp.pkce();
    const state = jwt.sign({ purpose: 'csc', uid: req.user.id, professionalId: prof.id }, secret(), { expiresIn: '15m' });
    await pool.query(
      `INSERT INTO cloud_signature_sessions (professional_id, user_id, code_verifier) VALUES ($1,$2,$3)`,
      [prof.id, req.user.id, verifier]
    );
    const redirect = process.env.CSC_REDIRECT_URI || `${(process.env.APP_BASE_URL || 'http://127.0.0.1:3001').replace(/\/$/, '')}/api/signature/cloud/callback`;
    const url = icp.cloudAuthorizeUrl({
      codeChallenge: challenge,
      redirectUri: redirect,
      state,
      loginHint: (prof.cpf || '').replace(/\D/g, '').padStart(11, '0'),
    });
    res.json({ url });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Não foi possível iniciar a assinatura em nuvem.' });
  }
});

router.get('/cloud/callback', async (req, res) => {
  try {
    const payload = jwt.verify(req.query.state, secret());
    if (payload.purpose !== 'csc') throw new Error('state');
    const session = await pool.query(
      `SELECT * FROM cloud_signature_sessions WHERE professional_id = $1 AND code_verifier IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
      [payload.professionalId]
    );
    if (!session.rows.length) return res.status(400).send('Sessão de assinatura não encontrada.');
    const base = process.env.CSC_BASE_URL.replace(/\/$/, '');
    const path = process.env.CSC_TOKEN_PATH || '/v0/oauth/token';
    const redirect = process.env.CSC_REDIRECT_URI || `${(process.env.APP_BASE_URL || 'http://127.0.0.1:3001').replace(/\/$/, '')}/api/signature/cloud/callback`;
    const body = {
      grant_type: 'authorization_code',
      client_id: process.env.CSC_CLIENT_ID,
      client_secret: process.env.CSC_CLIENT_SECRET,
      code: req.query.code,
      code_verifier: session.rows[0].code_verifier,
      redirect_uri: redirect,
    };
    const asForm = (process.env.CSC_TOKEN_CONTENT_TYPE || 'application/json') === 'application/x-www-form-urlencoded';
    const tokenRes = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': asForm ? 'application/x-www-form-urlencoded' : 'application/json' },
      body: asForm ? new URLSearchParams(body) : JSON.stringify(body),
    });
    if (!tokenRes.ok) return res.status(502).send('O provedor não devolveu o token de assinatura.');
    const token = await tokenRes.json();
    const encrypted = icp.encryptBuffer(Buffer.from(token.access_token || '', 'utf8'));
    const expires = token.expires_in ? new Date(Date.now() + Number(token.expires_in) * 1000) : null;
    await pool.query(
      `UPDATE cloud_signature_sessions SET access_token_encrypted = $1, expires_at = $2, code_verifier = NULL WHERE id = $3`,
      [encrypted, expires, session.rows[0].id]
    );
    const front = (process.env.FRONTEND_URL || 'http://127.0.0.1:43123').replace(/\/$/, '');
    res.redirect(`${front}/prescricoes?assinatura=nuvem`);
  } catch {
    res.status(400).send('Não foi possível concluir a autorização do certificado em nuvem.');
  }
});

async function loadA1(professionalId) {
  const { rows } = await pool.query(
    'SELECT pfx_encrypted, passphrase_encrypted FROM prescriber_certificates WHERE professional_id = $1 ORDER BY created_at DESC LIMIT 1',
    [professionalId]
  );
  if (!rows.length) return null;
  return {
    pfx: icp.decryptBuffer(rows[0].pfx_encrypted),
    passphrase: icp.decryptBuffer(rows[0].passphrase_encrypted).toString('utf8'),
  };
}

router.post('/documents', authenticate, async (req, res) => {
  try {
    if (!PRESCRIBERS.includes(req.user.role)) return res.status(403).json({ error: 'Somente o médico assina este documento.' });
    await ensurePlatformSchema();
    const { kind, patient_id, title, body, mode } = req.body;
    if (!icp.KINDS[kind]) return res.status(400).json({ error: 'Tipo de documento inválido.' });
    const prof = await professionalIdFor(req.user);
    if (!prof) return res.status(400).json({ error: 'Cadastro de profissional não encontrado.' });
    const patient = patient_id
      ? await pool.query('SELECT full_name FROM patients WHERE id = $1', [patient_id])
      : { rows: [] };

    let pfx;
    let passphrase;
    let testOnly = false;
    let signatureMode = 'a1';
    if (mode === 'test') {
      if (!(process.env.NODE_ENV !== 'production' || process.env.ICP_ALLOW_TEST === 'true')) {
        return res.status(403).json({ error: 'Documento de teste desligado em produção.' });
      }
      const generated = icp.createTestP12();
      pfx = generated.pfx;
      passphrase = generated.passphrase;
      testOnly = true;
      signatureMode = 'teste';
    } else {
      const stored = await loadA1(prof.id);
      if (!stored) return res.status(400).json({ error: 'Nenhum certificado A1 guardado. Envie o .pfx ou use a assinatura em nuvem.' });
      pfx = stored.pfx;
      passphrase = stored.passphrase;
    }

    const signed = await icp.signDocument({
      kind,
      title: title || icp.KINDS[kind],
      body: body || '',
      patientName: patient.rows[0]?.full_name || 'Paciente fictício',
      professionalName: prof.full_name,
      signerName: prof.full_name,
      pfx,
      passphrase,
      testOnly,
    });
    const saved = await pool.query(
      `INSERT INTO signed_documents (patient_id, professional_id, created_by, kind, title, status, signature_mode, test_only, policy_oid, validation_url, sha256, pdf)
       VALUES ($1,$2,$3,$4,$5,'assinado',$6,$7,$8,$9,$10,$11) RETURNING id`,
      [patient_id || null, prof.id, req.user.id, kind, title || icp.KINDS[kind], signatureMode, testOnly, signed.policy_oid, signed.validation_url, signed.sha256, signed.pdf]
    );
    if (patient_id) {
      await pool.query(
        `INSERT INTO ehr_entries (patient_id, entry_type, title, description, metadata)
         VALUES ($1,'documento',$2,$3,$4)`,
        [patient_id, title || icp.KINDS[kind], testOnly ? 'Documento de teste assinado. Não é ICP-Brasil.' : 'Documento assinado no VivaS.', JSON.stringify({ document_id: saved.rows[0].id, test_only: testOnly })]
      );
    }
    await logAudit({ actorId: req.user.id, action: 'signature.document', entityType: 'signed_document', entityId: saved.rows[0].id, detail: { kind, test_only: testOnly }, ip: req.ip });
    res.status(201).json({ id: saved.rows[0].id, test_only: testOnly, validation_url: signed.validation_url, sha256: signed.sha256 });
  } catch (err) {
    console.error('[signature]', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Não foi possível assinar o documento.' });
  }
});

router.get('/documents/:id/file', authenticate, async (req, res) => {
  const { rows } = await pool.query('SELECT title, pdf, test_only FROM signed_documents WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Documento não encontrado' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${rows[0].test_only ? 'teste-' : ''}${rows[0].title || 'documento'}.pdf"`);
  res.send(rows[0].pdf);
});

module.exports = router;
