// Atestados e pedidos de exame gerados a partir da consulta, salvos no prontuário.
const router = require('express').Router();
const pool = require('../config/database');
const { ensureClinicalSchema } = require('../config/ensureClinicalSchema');
const access = require('../services/clinicalAccess');
const { buildClinicalDocumentPdf } = require('../services/clinicalPdf');
const { logAudit } = require('../services/auditLog');

const KINDS = {
  atestado: { title: 'Atestado', roles: ['medico', 'psicologo'] },
  pedido_exame: { title: 'Pedido de exame', roles: ['medico'] },
};

router.use(async (req, res, next) => {
  try { await ensureClinicalSchema(); next(); } catch (e) { res.status(500).json({ error: 'Erro ao preparar documentos' }); }
});

const clip = (v, n) => (v === undefined || v === null ? '' : String(v).trim().slice(0, n));

// Dados do profissional para pré-preencher nome e conselho.
router.get('/professional-defaults', async (req, res) => {
  try {
    const prof = await access.resolveProfessional(req.user);
    const u = await pool.query('SELECT full_name, council_type, council_number, council_uf FROM users WHERE id = $1', [req.user.id]).catch(() => ({ rows: [] }));
    const user = u.rows[0] || {};
    res.json({
      name: prof?.full_name || user.full_name || req.user.full_name || '',
      council_type: user.council_type || (req.user.role === 'psicologo' ? 'CRP' : 'CRM'),
      council_number: user.council_number || prof?.crm_number || prof?.professional_id || '',
      council_uf: user.council_uf || prof?.crm_uf || '',
      specialty: prof?.specialty || '',
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao carregar dados do profissional' });
  }
});

router.get('/patient/:patientId', async (req, res) => {
  try {
    if (!(await access.canAccessPatient(req.user, req.params.patientId))) return res.status(403).json({ error: 'Acesso negado' });
    const r = await pool.query(
      `SELECT id, patient_id, kind, title, content, professional_name, council_type, council_number, council_uf, appointment_id, evolution_id, created_at
       FROM clinical_documents WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [req.params.patientId]
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar documentos' });
  }
});

router.post('/', async (req, res) => {
  try {
    const { kind, patient_id, appointment_id, evolution_id } = req.body || {};
    const meta = KINDS[kind];
    if (!meta) return res.status(400).json({ error: 'Tipo de documento inválido' });
    if (!meta.roles.includes(req.user.role)) return res.status(403).json({ error: 'Seu papel não emite este documento' });
    if (!(await access.canAccessPatient(req.user, patient_id))) return res.status(403).json({ error: 'Acesso negado a este paciente' });

    const professional = {
      name: clip(req.body.professional_name, 200),
      council_type: clip(req.body.council_type, 20).toUpperCase() || (req.user.role === 'psicologo' ? 'CRP' : 'CRM'),
      council_number: clip(req.body.council_number, 30),
      council_uf: clip(req.body.council_uf, 2).toUpperCase(),
      specialty: clip(req.body.specialty, 100),
    };
    if (!professional.name || !professional.council_number) return res.status(400).json({ error: 'Informe o nome e o número do conselho (CRM/CRP)' });

    const c = req.body.content || {};
    let content;
    if (kind === 'atestado') {
      const days = Math.max(0, Math.min(365, parseInt(c.days, 10) || 0));
      content = { days, start_date: clip(c.start_date, 10) || null, cid: clip(c.cid, 10) || null, purpose: clip(c.purpose, 200), text: clip(c.text, 3000), city: clip(c.city, 80) };
      if (content.cid && !c.cid_consent) return res.status(400).json({ error: 'Para incluir o CID marque a autorização do paciente' });
    } else {
      const exams = (Array.isArray(c.exams) ? c.exams : [])
        .map(e => ({ name: clip(e?.name, 200), code: clip(e?.code, 30) }))
        .filter(e => e.name).slice(0, 40);
      if (!exams.length) return res.status(400).json({ error: 'Inclua ao menos um exame' });
      content = { exams, indication: clip(c.indication, 1000), notes: clip(c.notes, 1000), city: clip(c.city, 80) };
    }

    const p = await pool.query('SELECT id, full_name, birth_date, cpf FROM patients WHERE id = $1', [patient_id]);
    const patient = p.rows[0];
    const prof = await access.resolveProfessional(req.user);
    const createdAt = new Date();
    const pdf = await buildClinicalDocumentPdf({ kind, title: meta.title, patient, professional, content, createdAt });

    const ins = await pool.query(
      `INSERT INTO clinical_documents (patient_id, professional_id, author_user_id, appointment_id, evolution_id, kind, title, content,
         professional_name, council_type, council_number, council_uf, pdf)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id, patient_id, kind, title, content, professional_name, council_type, council_number, council_uf, created_at`,
      [patient_id, prof?.id || null, req.user.id, appointment_id || null, evolution_id || null, kind, meta.title, JSON.stringify(content),
       professional.name, professional.council_type, professional.council_number, professional.council_uf || null, pdf]
    );

    // Pedido de exame também entra na lista de exames como "solicitado".
    if (kind === 'pedido_exame') {
      for (const e of content.exams) {
        await pool.query(
          `INSERT INTO exams (patient_id, professional_id, exam_name, loinc_code, category, status, notes)
           VALUES ($1,$2,$3,$4,$5,'solicitado',$6)`,
          [patient_id, prof?.id || null, e.name, e.code || null, 'Pedido', content.indication || null]
        ).catch(err => console.warn('[clinical-documents] exam row', err.message));
      }
    }
    logAudit({ actorId: req.user.id, action: 'clinical_document.create', entityType: 'clinical_document', entityId: ins.rows[0].id, detail: { kind, patient_id }, ip: access.clientIp(req) });
    res.status(201).json(ins.rows[0]);
  } catch (err) {
    console.error('[clinical-documents] create', err.message);
    res.status(500).json({ error: 'Erro ao gerar documento' });
  }
});

router.get('/:id/pdf', async (req, res) => {
  try {
    const r = await pool.query('SELECT id, patient_id, kind, pdf, created_at FROM clinical_documents WHERE id = $1', [req.params.id]).catch(() => ({ rows: [] }));
    const doc = r.rows[0];
    if (!doc || !doc.pdf) return res.status(404).json({ error: 'Documento não encontrado' });
    if (!(await access.canAccessPatient(req.user, doc.patient_id))) return res.status(403).json({ error: 'Acesso negado' });
    logAudit({ actorId: req.user.id, action: 'clinical_document.download', entityType: 'clinical_document', entityId: doc.id, ip: access.clientIp(req) });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${doc.kind}-${String(doc.id).slice(0, 8)}.pdf"`);
    res.send(doc.pdf);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao baixar documento' });
  }
});

module.exports = router;
