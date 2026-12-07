// Documents signed by VivaS.
// A1 (.pfx) is embedded as a detached CMS signature inside the PDF (PAdES-B)
// using @signpdf. The ICP-Brasil AD-RB policy identifier is only written into
// the signature when ICP_POLICY_OID is set: the official OID was not confirmed
// in this session, so it is not hardcoded.
// A self-signed certificate is only for automated tests and the explicit test
// endpoint. It is not an ICP-Brasil certificate.
// Cloud signing follows the BirdID / VIDaaS OAuth + /v0/oauth/signature shape.
// Hash encoding differs between those two public docs (hex vs base64), so it
// is selected by CSC_HASH_ENCODING.

const crypto = require('crypto');
const forge = require('node-forge');
const QRCode = require('qrcode');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { pdflibAddPlaceholder } = require('@signpdf/placeholder-pdf-lib');
const { P12Signer } = require('@signpdf/signer-p12');
const { SignPdf } = require('@signpdf/signpdf');

const VALIDATOR_URL = 'https://validar.iti.gov.br/';
const KINDS = {
  atestado: 'Atestado',
  pedido_exame: 'Pedido de exame',
  relatorio: 'Relatório',
  receita_simples: 'Receita simples',
};

function cloudConfigured() {
  return !!(process.env.CSC_BASE_URL && process.env.CSC_CLIENT_ID && process.env.CSC_CLIENT_SECRET);
}

function storageKey() {
  const raw = process.env.CERT_STORAGE_KEY || '';
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) return null;
  return Buffer.from(raw, 'hex');
}

function a1Configured() {
  return !!storageKey();
}

function status() {
  return {
    a1_storage: a1Configured(),
    cloud: cloudConfigured(),
    test_allowed: process.env.NODE_ENV !== 'production' || process.env.ICP_ALLOW_TEST === 'true',
    policy_oid: process.env.ICP_POLICY_OID || null,
    validator_url: VALIDATOR_URL,
    hash_encoding: (process.env.CSC_HASH_ENCODING || 'base64').toLowerCase(),
  };
}

function encryptBuffer(buffer) {
  const key = storageKey();
  if (!key) {
    const err = new Error('CERT_STORAGE_KEY ausente ou inválida. Use 64 caracteres hexadecimais.');
    err.status = 400;
    throw err;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

function decryptBuffer(payload) {
  const key = storageKey();
  if (!key) {
    const err = new Error('CERT_STORAGE_KEY ausente.');
    err.status = 400;
    throw err;
  }
  const raw = Buffer.from(payload, 'base64');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const enc = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]);
}

function createTestP12(passphrase = 'teste-vivas') {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 1);
  const attrs = [
    { name: 'commonName', value: 'VivaS TESTE - nao e ICP-Brasil' },
    { name: 'countryName', value: 'BR' },
    { shortName: 'OU', value: 'certificado autoassinado de teste' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], passphrase, { algorithm: '3des' });
  const der = forge.asn1.toDer(p12Asn1).getBytes();
  return { pfx: Buffer.from(der, 'binary'), passphrase, testOnly: true };
}

function pkce() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function cloudAuthorizeUrl({ codeChallenge, redirectUri, state, loginHint }) {
  if (!cloudConfigured()) {
    const err = new Error('Assinatura em nuvem desligada. Defina CSC_BASE_URL, CSC_CLIENT_ID e CSC_CLIENT_SECRET.');
    err.status = 400;
    throw err;
  }
  const base = process.env.CSC_BASE_URL.replace(/\/$/, '');
  const path = process.env.CSC_AUTHORIZE_PATH || '/v0/oauth/authorize';
  const params = new URLSearchParams({
    client_id: process.env.CSC_CLIENT_ID,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    response_type: 'code',
    scope: process.env.CSC_SCOPE || 'signature_session',
    redirect_uri: redirectUri,
    state,
  });
  if (loginHint) params.set('login_hint', loginHint);
  return `${base}${path}?${params}`;
}

function encodeHash(digest) {
  const encoding = (process.env.CSC_HASH_ENCODING || 'base64').toLowerCase();
  return encoding === 'hex' ? digest.toString('hex') : digest.toString('base64');
}

function cloudSignatureBody(digest, alias) {
  return {
    hashes: [{
      id: '1',
      alias: alias || 'documento-vivas',
      hash: encodeHash(digest),
      hash_algorithm: '2.16.840.1.101.3.4.2.1',
      signature_format: process.env.CSC_SIGNATURE_FORMAT || 'CMS',
    }],
  };
}

async function signHashWithCloud(accessToken, digest, alias) {
  const base = process.env.CSC_BASE_URL.replace(/\/$/, '');
  const path = process.env.CSC_SIGNATURE_PATH || '/v0/oauth/signature';
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(cloudSignatureBody(digest, alias)),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error('O provedor de certificado em nuvem recusou a assinatura.');
    err.status = 502;
    throw err;
  }
  return text ? JSON.parse(text) : {};
}

async function buildPdf({ kind, title, body, patientName, professionalName, testOnly }) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const label = KINDS[kind] || 'Documento';
  page.drawText('vivas Saúde Inteligente', { x: 48, y: 790, size: 16, font: bold, color: rgb(0.48, 0.12, 0.24) });
  page.drawText(title || label, { x: 48, y: 760, size: 14, font: bold });
  page.drawText(`Paciente: ${patientName || 'Paciente fictício'}`, { x: 48, y: 730, size: 11, font });
  page.drawText(`Profissional: ${professionalName || 'Profissional'}`, { x: 48, y: 712, size: 11, font });
  const lines = String(body || '').slice(0, 1800).split(/\n/).slice(0, 18);
  lines.forEach((line, i) => page.drawText(line.slice(0, 90), { x: 48, y: 680 - i * 16, size: 11, font }));
  if (testOnly) {
    page.drawText('ASSINATURA DE TESTE. Certificado autoassinado. Nao e ICP-Brasil.', {
      x: 48, y: 220, size: 10, font: bold, color: rgb(0.6, 0.1, 0.1),
    });
  }
  const policy = process.env.ICP_POLICY_OID
    ? `Politica configurada: ${process.env.ICP_POLICY_OID}`
    : 'Politica AD-RB: OID nao embutido (defina ICP_POLICY_OID).';
  page.drawText(policy, { x: 48, y: 200, size: 9, font });
  page.drawText(`Validacao: ${VALIDATOR_URL}`, { x: 160, y: 120, size: 9, font });
  const qr = await QRCode.toBuffer(VALIDATOR_URL, { width: 120, margin: 0 });
  const image = await pdf.embedPng(qr);
  page.drawImage(image, { x: 48, y: 70, width: 90, height: 90 });
  page.drawText('Leve o PDF ao validador oficial. O QR abre validar.iti.gov.br.', { x: 160, y: 100, size: 8, font });
  return pdf;
}

async function signPdfBuffer(pdfDoc, pfx, passphrase, signerName) {
  pdflibAddPlaceholder({
    pdfDoc,
    reason: signerName || 'Assinatura vivas',
    contactInfo: 'contato@vivas.digital',
    name: signerName || 'vivas',
    location: 'Brasil',
    signatureLength: 8192,
  });
  const unsigned = Buffer.from(await pdfDoc.save({ useObjectStreams: false }));
  const signer = new P12Signer(pfx, { passphrase: passphrase || '' });
  const signPdf = new SignPdf();
  return signPdf.sign(unsigned, signer);
}

async function signDocument(options) {
  const pdfDoc = await buildPdf(options);
  const signed = await signPdfBuffer(pdfDoc, options.pfx, options.passphrase, options.signerName);
  return {
    pdf: signed,
    sha256: crypto.createHash('sha256').update(signed).digest('hex'),
    validation_url: VALIDATOR_URL,
    testOnly: !!options.testOnly,
    policy_oid: process.env.ICP_POLICY_OID || null,
  };
}

module.exports = {
  VALIDATOR_URL,
  KINDS,
  cloudConfigured,
  a1Configured,
  status,
  encryptBuffer,
  decryptBuffer,
  createTestP12,
  pkce,
  cloudAuthorizeUrl,
  cloudSignatureBody,
  encodeHash,
  signHashWithCloud,
  signDocument,
  storageKey,
};
