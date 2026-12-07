require('dotenv').config();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const pool = require('../config/database');
const { ensurePlatformSchema } = require('../config/ensureSchema');
const { createResetToken } = require('../services/passwordReset');

const EMAIL = 'laudares@pucminas.br';

async function seedSuperadmin() {
  await ensurePlatformSchema();
  const existing = await pool.query('SELECT id, active FROM users WHERE email = $1', [EMAIL]);
  let userId = existing.rows[0]?.id || null;
  const password = process.env.SUPERADMIN_PASSWORD;

  if (!userId) {
    const hash = await bcrypt.hash(password || crypto.randomBytes(24).toString('hex'), 10);
    const created = await pool.query(
      `INSERT INTO users (email, password_hash, full_name, role, avatar_color, active)
       VALUES ($1,$2,'Sandro Laudares','admin','#7B1E3C', true) RETURNING id`,
      [EMAIL, hash]
    );
    userId = created.rows[0].id;
    console.log(`Superadmin criado: ${EMAIL}`);
  } else if (password && process.env.SUPERADMIN_RESET === '1') {
    const hash = await bcrypt.hash(password, 10);
    await pool.query('UPDATE users SET role = $1, active = true, password_hash = $2, updated_at = NOW() WHERE id = $3', ['admin', hash, userId]);
    console.log('Senha do superadmin atualizada a partir de SUPERADMIN_PASSWORD.');
  } else {
    await pool.query(`UPDATE users SET role = 'admin', active = true, updated_at = NOW() WHERE id = $1`, [userId]);
    console.log(`Superadmin já existia: ${EMAIL}`);
  }

  if (!password) {
    const link = await createResetToken(userId, 72);
    console.log('Nenhuma SUPERADMIN_PASSWORD definida. Use o link de definição de senha (48-72h):');
    console.log(link.url);
  } else {
    console.log('Senha inicial lida de SUPERADMIN_PASSWORD. Ela não foi gravada no repositório.');
  }
  await pool.end();
}

seedSuperadmin().catch((err) => {
  console.error(err);
  process.exit(1);
});
