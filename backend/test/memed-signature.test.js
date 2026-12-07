const test = require('node:test');
const assert = require('node:assert/strict');

test('Memed fica desligada sem credencial e o corpo do prescritor segue o cadastro público', () => {
  const saved = {
    MEMED_ENABLED: process.env.MEMED_ENABLED,
    MEMED_API_KEY: process.env.MEMED_API_KEY,
    MEMED_SECRET_KEY: process.env.MEMED_SECRET_KEY,
    MEMED_ENV: process.env.MEMED_ENV,
    MEMED_API_BASE_URL: process.env.MEMED_API_BASE_URL,
  };
  delete process.env.MEMED_ENABLED;
  delete process.env.MEMED_API_KEY;
  delete process.env.MEMED_SECRET_KEY;
  delete process.env.MEMED_API_BASE_URL;
  process.env.MEMED_ENV = 'sandbox';
  delete require.cache[require.resolve('../src/services/memed')];
  const memed = require('../src/services/memed');
  assert.equal(memed.enabled(), false);
  assert.equal(memed.baseUrl(), 'https://integrations.api.memed.com.br');
  const body = memed.buildCreateBody({
    external_id: 'prof-1',
    full_name: 'Dra. Ana Fictícia',
    birth_date: '1980-05-02',
    cpf: '000.000.000-00',
    email: 'ana@example.com',
    crm_uf: 'mg',
    crm_number: 'CRM 12345',
  });
  assert.equal(body.data.type, 'usuarios');
  assert.equal(body.data.attributes.external_id, 'prof-1');
  assert.equal(body.data.attributes.nome, 'Dra.');
  assert.equal(body.data.attributes.data_nascimento, '02/05/1980');
  assert.equal(body.data.attributes.cpf, '00000000000');
  assert.equal(body.data.attributes.uf, 'MG');
  assert.equal(body.data.attributes.crm, '12345');
  assert.equal(JSON.stringify(body).includes('secret'), false);
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test('hash da nuvem respeita a codificação e a URL de autorização é a do provedor', () => {
  process.env.CSC_BASE_URL = 'https://psc.example.test';
  process.env.CSC_CLIENT_ID = 'client';
  process.env.CSC_CLIENT_SECRET = 'secret';
  process.env.CSC_HASH_ENCODING = 'base64';
  delete require.cache[require.resolve('../src/services/icpSignature')];
  const icp = require('../src/services/icpSignature');
  const digest = Buffer.from('abc');
  const body = icp.cloudSignatureBody(digest, 'doc');
  assert.equal(body.hashes[0].hash_algorithm, '2.16.840.1.101.3.4.2.1');
  assert.equal(body.hashes[0].hash, digest.toString('base64'));
  assert.equal(body.hashes[0].signature_format, 'CMS');
  const url = new URL(icp.cloudAuthorizeUrl({
    codeChallenge: 'chal',
    redirectUri: 'http://127.0.0.1/callback',
    state: 's',
    loginHint: '00000000000',
  }));
  assert.equal(url.origin + url.pathname, 'https://psc.example.test/v0/oauth/authorize');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('response_type'), 'code');
  delete process.env.CSC_BASE_URL;
  delete process.env.CSC_CLIENT_ID;
  delete process.env.CSC_CLIENT_SECRET;
  delete process.env.CSC_HASH_ENCODING;
});

test('PDF de teste é assinado com certificado autoassinado e não se apresenta como ICP real', async () => {
  delete require.cache[require.resolve('../src/services/icpSignature')];
  const icp = require('../src/services/icpSignature');
  process.env.CERT_STORAGE_KEY = '11'.repeat(32);
  const { pfx, passphrase } = icp.createTestP12('teste-vivas');
  const round = icp.decryptBuffer(icp.encryptBuffer(Buffer.from('segredo')));
  assert.equal(round.toString(), 'segredo');
  const signed = await icp.signDocument({
    kind: 'atestado',
    title: 'Atestado fictício',
    body: 'Texto fictício.\nSem paciente real.',
    patientName: 'Paciente Fictício',
    professionalName: 'Dra. Teste',
    signerName: 'Dra. Teste',
    pfx,
    passphrase,
    testOnly: true,
  });
  const text = signed.pdf.toString('latin1');
  assert.ok(text.includes('%PDF'));
  assert.ok(text.includes('/ByteRange'));
  assert.equal(signed.validation_url, 'https://validar.iti.gov.br/');
  assert.equal(signed.testOnly, true);
  assert.equal(signed.sha256.length, 64);
});
