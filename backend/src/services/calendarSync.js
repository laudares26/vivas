// Google Calendar two-way sync and optional Outlook push/pull.
// Both stay off until the matching client id and secret are set.

const pool = require('../config/database');
const { ensurePlatformSchema } = require('../config/ensureSchema');

function googleEnabled() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function outlookEnabled() {
  return !!(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET);
}

function status() {
  return {
    google: { enabled: googleEnabled() },
    outlook: { enabled: outlookEnabled() },
    whatsapp: { enabled: String(process.env.WHATSAPP_ENABLED || '').toLowerCase() === 'true' },
  };
}

function apiBase() {
  return (process.env.APP_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3001}`).replace(/\/$/, '');
}

function googleRedirect() {
  return process.env.GOOGLE_REDIRECT_URI || `${apiBase()}/api/calendar/google/callback`;
}

function outlookRedirect() {
  return process.env.MICROSOFT_REDIRECT_URI || `${apiBase()}/api/calendar/outlook/callback`;
}

function googleAuthUrl(state) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: googleRedirect(),
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: 'https://www.googleapis.com/auth/calendar.events openid email',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

function outlookAuthUrl(state) {
  const tenant = process.env.MICROSOFT_TENANT || 'common';
  const params = new URLSearchParams({
    client_id: process.env.MICROSOFT_CLIENT_ID,
    redirect_uri: outlookRedirect(),
    response_type: 'code',
    response_mode: 'query',
    scope: 'offline_access Calendars.ReadWrite User.Read',
    state,
  });
  return `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize?${params}`;
}

async function saveAccount(professionalId, userId, provider, tokens) {
  await ensurePlatformSchema();
  const expires = tokens.expires_in ? new Date(Date.now() + Number(tokens.expires_in) * 1000) : null;
  await pool.query(
    `INSERT INTO calendar_accounts (professional_id, user_id, provider, access_token, refresh_token, expires_at, email)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (professional_id, provider) DO UPDATE SET
       access_token = EXCLUDED.access_token,
       refresh_token = COALESCE(EXCLUDED.refresh_token, calendar_accounts.refresh_token),
       expires_at = EXCLUDED.expires_at,
       email = COALESCE(EXCLUDED.email, calendar_accounts.email),
       user_id = EXCLUDED.user_id`,
    [professionalId, userId, provider, tokens.access_token, tokens.refresh_token || null, expires, tokens.email || null]
  );
}

async function exchangeGoogle(code) {
  const body = new URLSearchParams({
    code,
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: googleRedirect(),
    grant_type: 'authorization_code',
  });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw new Error('Falha ao conectar o Google Calendar.');
  return res.json();
}

async function exchangeOutlook(code) {
  const tenant = process.env.MICROSOFT_TENANT || 'common';
  const body = new URLSearchParams({
    code,
    client_id: process.env.MICROSOFT_CLIENT_ID,
    client_secret: process.env.MICROSOFT_CLIENT_SECRET,
    redirect_uri: outlookRedirect(),
    grant_type: 'authorization_code',
    scope: 'offline_access Calendars.ReadWrite User.Read',
  });
  const res = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw new Error('Falha ao conectar o Outlook.');
  return res.json();
}

async function accountFor(professionalId, provider) {
  await ensurePlatformSchema();
  const { rows } = await pool.query(
    'SELECT * FROM calendar_accounts WHERE professional_id = $1 AND provider = $2',
    [professionalId, provider]
  );
  return rows[0] || null;
}

async function refreshIfNeeded(account) {
  if (!account) return null;
  if (account.expires_at && new Date(account.expires_at).getTime() > Date.now() + 60000) return account;
  if (!account.refresh_token) return account;
  if (account.provider === 'google' && googleEnabled()) {
    const body = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: account.refresh_token,
      grant_type: 'refresh_token',
    });
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) return account;
    const tokens = await res.json();
    await saveAccount(account.professional_id, account.user_id, 'google', { ...tokens, refresh_token: account.refresh_token });
    return accountFor(account.professional_id, 'google');
  }
  if (account.provider === 'outlook' && outlookEnabled()) {
    const tenant = process.env.MICROSOFT_TENANT || 'common';
    const body = new URLSearchParams({
      client_id: process.env.MICROSOFT_CLIENT_ID,
      client_secret: process.env.MICROSOFT_CLIENT_SECRET,
      refresh_token: account.refresh_token,
      grant_type: 'refresh_token',
      scope: 'offline_access Calendars.ReadWrite User.Read',
    });
    const res = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) return account;
    const tokens = await res.json();
    await saveAccount(account.professional_id, account.user_id, 'outlook', tokens);
    return accountFor(account.professional_id, 'outlook');
  }
  return account;
}

function eventBody(appointment) {
  const start = new Date(appointment.date_time);
  const end = new Date(start.getTime() + (appointment.duration_minutes || 30) * 60000);
  const summary = appointment.type === 'bloqueio'
    ? 'Bloqueio vivas'
    : `vivas: ${appointment.type || 'consulta'}${appointment.patient_name ? ` - ${appointment.patient_name}` : ''}`;
  return {
    summary,
    description: 'Compromisso criado pela agenda vivas. Apoio operacional, sem conteúdo clínico.',
    start: { dateTime: start.toISOString() },
    end: { dateTime: end.toISOString() },
  };
}

async function pushOne(appointment) {
  if (!appointment || !appointment.professional_id) return;
  const google = googleEnabled() ? await refreshIfNeeded(await accountFor(appointment.professional_id, 'google')) : null;
  const outlook = outlookEnabled() ? await refreshIfNeeded(await accountFor(appointment.professional_id, 'outlook')) : null;
  const body = eventBody(appointment);
  if (google && google.access_token) {
    const payload = {
      ...body,
      extendedProperties: { private: { vivasAppointmentId: appointment.id } },
    };
    const existing = appointment.google_event_id;
    const url = existing
      ? `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(existing)}`
      : 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
    const res = await fetch(url, {
      method: existing ? 'PATCH' : 'POST',
      headers: { Authorization: `Bearer ${google.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.id && data.id !== existing) {
        await pool.query('UPDATE appointments SET google_event_id = $1 WHERE id = $2', [data.id, appointment.id]);
      }
    }
  }
  if (outlook && outlook.access_token) {
    const payload = {
      subject: body.summary,
      body: { contentType: 'text', content: body.description },
      start: { dateTime: body.start.dateTime, timeZone: 'UTC' },
      end: { dateTime: body.end.dateTime, timeZone: 'UTC' },
      transactionId: appointment.id,
    };
    const existing = appointment.outlook_event_id;
    const url = existing
      ? `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(existing)}`
      : 'https://graph.microsoft.com/v1.0/me/events';
    const res = await fetch(url, {
      method: existing ? 'PATCH' : 'POST',
      headers: { Authorization: `Bearer ${outlook.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.id && data.id !== existing) {
        await pool.query('UPDATE appointments SET outlook_event_id = $1 WHERE id = $2', [data.id, appointment.id]);
      }
    }
  }
}

async function pullGoogle(professionalId) {
  const account = await refreshIfNeeded(await accountFor(professionalId, 'google'));
  if (!account || !account.access_token) return { updated: 0 };
  const timeMin = new Date();
  timeMin.setDate(timeMin.getDate() - 7);
  const timeMax = new Date();
  timeMax.setDate(timeMax.getDate() + 60);
  const params = new URLSearchParams({
    timeMin: timeMin.toISOString(),
    timeMax: timeMax.toISOString(),
    privateExtendedProperty: 'vivasAppointmentId',
    singleEvents: 'true',
  });
  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`, {
    headers: { Authorization: `Bearer ${account.access_token}` },
  });
  if (!res.ok) return { updated: 0 };
  const data = await res.json();
  let updated = 0;
  for (const event of data.items || []) {
    const id = event.extendedProperties?.private?.vivasAppointmentId;
    if (!id || !event.start?.dateTime) continue;
    if (event.status === 'cancelled') {
      await pool.query(`UPDATE appointments SET status = 'cancelado', updated_at = NOW() WHERE id = $1 AND status <> 'cancelado'`, [id]);
      updated += 1;
      continue;
    }
    const result = await pool.query(
      `UPDATE appointments SET date_time = $1, updated_at = NOW()
       WHERE id = $2 AND professional_id = $3 AND date_time <> $1
       RETURNING id`,
      [event.start.dateTime, id, professionalId]
    );
    updated += result.rowCount;
  }
  return { updated };
}

async function syncProfessional(professionalId) {
  const result = { google: { enabled: googleEnabled(), updated: 0 }, outlook: { enabled: outlookEnabled() } };
  if (googleEnabled()) {
    const pending = await pool.query(
      `SELECT a.*, p.full_name AS patient_name FROM appointments a
       LEFT JOIN patients p ON p.id = a.patient_id
       WHERE a.professional_id = $1 AND a.google_event_id IS NULL
         AND a.date_time > NOW() - INTERVAL '1 day' AND a.status <> 'cancelado'
       LIMIT 100`,
      [professionalId]
    );
    for (const row of pending.rows) {
      try { await pushOne(row); } catch (err) { console.warn('[calendar] push', err.message); }
    }
    try { result.google = { ...result.google, ...(await pullGoogle(professionalId)) }; } catch (err) {
      result.google.error = 'Não foi possível ler o Google Calendar.';
      console.warn('[calendar] pull', err.message);
    }
  }
  if (outlookEnabled()) {
    const pending = await pool.query(
      `SELECT a.*, p.full_name AS patient_name FROM appointments a
       LEFT JOIN patients p ON p.id = a.patient_id
       WHERE a.professional_id = $1 AND a.outlook_event_id IS NULL
         AND a.date_time > NOW() - INTERVAL '1 day' AND a.status <> 'cancelado'
       LIMIT 100`,
      [professionalId]
    );
    for (const row of pending.rows) {
      try { await pushOne(row); } catch (err) { console.warn('[calendar] outlook', err.message); }
    }
  }
  return result;
}

module.exports = {
  googleEnabled,
  outlookEnabled,
  status,
  googleAuthUrl,
  outlookAuthUrl,
  exchangeGoogle,
  exchangeOutlook,
  saveAccount,
  pushOne,
  syncProfessional,
};
