// HashFarm — демо. Сервер: отдаёт мини-апп и админку, поднимает Telegram-бота,
// хранит пользователей/события/заявки в MySQL. Деньги в приложении игровые,
// админка меняет статусы заявок, но реальных средств никуда не отправляет.
const express = require('express');
const path = require('path');
const mysql = require('mysql2/promise');
const TelegramBot = require('node-telegram-bot-api');

const app = express();
app.use(express.json({ limit: '256kb' }));
app.use(express.static(__dirname));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Веб-сервер запущен на порту ' + PORT));

// ---------- База данных ----------
let pool = null;
const DB_URL = process.env.DATABASE_URL || process.env.MYSQL_URL;
async function initDb() {
  if (!DB_URL) { console.log('DATABASE_URL не задан — работаю без базы (данные не сохраняются).'); return; }
  pool = mysql.createPool(DB_URL + (DB_URL.includes('?') ? '&' : '?') + 'connectionLimit=5');
  await pool.query(`CREATE TABLE IF NOT EXISTS users(
    uid VARCHAR(64) PRIMARY KEY, uname VARCHAR(128), bal DECIMAL(14,2) DEFAULT 0,
    invested DECIMAL(14,2) DEFAULT 0, withdrawn DECIMAL(14,2) DEFAULT 0, miners INT DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS events(
    id BIGINT AUTO_INCREMENT PRIMARY KEY, uid VARCHAR(64), uname VARCHAR(128),
    type VARCHAR(32), amount DECIMAL(14,2) DEFAULT 0, label VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, INDEX(created_at))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS withdrawals(
    id BIGINT AUTO_INCREMENT PRIMARY KEY, uid VARCHAR(64), uname VARCHAR(128),
    amount DECIMAL(14,2), status VARCHAR(16) DEFAULT 'pending',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, decided_at TIMESTAMP NULL)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS adjustments(
    id BIGINT AUTO_INCREMENT PRIMARY KEY, uid VARCHAR(64), kind VARCHAR(16),
    value DECIMAL(14,2), applied TINYINT DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  // Новые колонки для существующей таблицы (ADD COLUMN IF NOT EXISTS в MySQL 8 нет — через try).
  for (const sql of [
    `ALTER TABLE users ADD COLUMN wallet VARCHAR(80)`,
    `ALTER TABLE users ADD COLUMN energy INT DEFAULT 100`,
    `ALTER TABLE users ADD COLUMN boost DECIMAL(5,1) DEFAULT 0`]) {
    try { await pool.query(sql); } catch (e) { /* колонка уже есть */ }
  }
  console.log('База MySQL подключена, таблицы готовы.');
}
initDb().catch((e) => { console.log('Ошибка базы:', e.message); pool = null; });

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

// ---------- API мини-аппа ----------
app.post('/api/sync', async (req, res) => {
  if (!pool) return res.json({ ok: false, db: false });
  try {
    const b = req.body || {};
    const uid = clip(b.uid, 64); if (!uid) return res.json({ ok: false });
    await pool.query(
      `INSERT INTO users(uid,uname,bal,invested,withdrawn,miners,wallet,energy,boost) VALUES(?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE uname=VALUES(uname),bal=VALUES(bal),invested=VALUES(invested),withdrawn=VALUES(withdrawn),miners=VALUES(miners),wallet=VALUES(wallet),energy=VALUES(energy),boost=VALUES(boost)`,
      [uid, clip(b.uname, 128), num(b.bal), num(b.invested), num(b.withdrawn), Math.trunc(num(b.miners)),
       clip(b.wallet, 80), Math.trunc(num(b.energy)), num(b.boost)]);
    res.json({ ok: true });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

app.post('/api/event', async (req, res) => {
  if (!pool) return res.json({ ok: false });
  try {
    const b = req.body || {};
    await pool.query(`INSERT INTO events(uid,uname,type,amount,label) VALUES(?,?,?,?,?)`,
      [clip(b.uid, 64), clip(b.uname, 128), clip(b.type, 32), num(b.amount), clip(b.label, 255)]);
    res.json({ ok: true });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

app.post('/api/withdraw', async (req, res) => {
  if (!pool) return res.json({ ok: false });
  try {
    const b = req.body || {};
    const uid = clip(b.uid, 64); const amount = num(b.amount);
    const [r] = await pool.query(`INSERT INTO withdrawals(uid,uname,amount) VALUES(?,?,?)`,
      [uid, clip(b.uname, 128), amount]);
    await pool.query(`INSERT INTO events(uid,uname,type,amount,label) VALUES(?,?,?,?,?)`,
      [uid, clip(b.uname, 128), 'withdraw', amount, 'Заявка на вывод']);
    res.json({ ok: true, id: r.insertId });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

// Клиент сверяет статусы своих заявок (для возврата баланса при отклонении)
app.get('/api/mywithdrawals', async (req, res) => {
  if (!pool) return res.json({ items: [] });
  try {
    const [rows] = await pool.query(
      `SELECT id,amount,status FROM withdrawals WHERE uid=? ORDER BY id DESC LIMIT 50`, [clip(req.query.uid, 64)]);
    res.json({ items: rows });
  } catch (e) { res.json({ items: [] }); }
});

// Клиент забирает корректировки от админа (баланс/буст/энергия) и применяет их
app.get('/api/adjustments', async (req, res) => {
  if (!pool) return res.json({ items: [] });
  try {
    const [rows] = await pool.query(
      `SELECT id,kind,value FROM adjustments WHERE uid=? AND applied=0 ORDER BY id ASC LIMIT 50`, [clip(req.query.uid, 64)]);
    res.json({ items: rows });
  } catch (e) { res.json({ items: [] }); }
});
app.post('/api/adjust-ack', async (req, res) => {
  if (!pool) return res.json({ ok: false });
  try {
    const ids = (req.body && req.body.ids || []).map((x) => Math.trunc(num(x))).filter(Boolean).slice(0, 50);
    if (ids.length) await pool.query(`UPDATE adjustments SET applied=1 WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    res.json({ ok: true });
  } catch (e) { res.json({ ok: false }); }
});

// ---------- Админка ----------
function adminOk(req) {
  const key = req.get('x-admin-key') || '';
  return process.env.ADMIN_PASSWORD && key === process.env.ADMIN_PASSWORD;
}
app.post('/api/admin/login', (req, res) => {
  const ok = process.env.ADMIN_PASSWORD && (req.body || {}).password === process.env.ADMIN_PASSWORD;
  res.json({ ok: !!ok });
});
app.get('/api/admin/data', async (req, res) => {
  if (!adminOk(req)) return res.status(401).json({ ok: false });
  if (!pool) return res.json({ ok: true, db: false, kpis: {}, users: [], withdrawals: [], feed: [] });
  try {
    const q = async (sql, p) => (await pool.query(sql, p || []))[0];
    const [users] = await pool.query(`SELECT uid,uname,bal,invested,withdrawn,miners,wallet,energy,boost,created_at,updated_at FROM users ORDER BY updated_at DESC LIMIT 200`);
    const [withdrawals] = await pool.query(`SELECT id,uid,uname,amount,status,created_at FROM withdrawals ORDER BY (status='pending') DESC, id DESC LIMIT 100`);
    const [feed] = await pool.query(`SELECT uid,uname,type,amount,label,created_at FROM events ORDER BY id DESC LIMIT 25`);
    const usersCount = (await q(`SELECT COUNT(*) c FROM users`))[0].c;
    const depToday = (await q(`SELECT COALESCE(SUM(amount),0) s FROM events WHERE type='deposit' AND created_at>=CURDATE()`))[0].s;
    const depTotal = (await q(`SELECT COALESCE(SUM(amount),0) s FROM events WHERE type='deposit'`))[0].s;
    const earnDay = (await q(`SELECT COALESCE(SUM(amount),0) s FROM events WHERE type='claim' AND created_at>=CURDATE()`))[0].s;
    const pend = (await q(`SELECT COUNT(*) c, COALESCE(SUM(amount),0) s FROM withdrawals WHERE status='pending'`))[0];
    const paid = (await q(`SELECT COALESCE(SUM(amount),0) s FROM withdrawals WHERE status='approved'`))[0].s;
    res.json({
      ok: true, db: true,
      kpis: { users: usersCount, depToday, earnDay, pendCount: pend.c, pendSum: pend.s, paid },
      cashbox: { depTotal, paid, pendSum: pend.s },
      users, withdrawals, feed
    });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});
app.post('/api/admin/withdraw', async (req, res) => {
  if (!adminOk(req)) return res.status(401).json({ ok: false });
  if (!pool) return res.json({ ok: false });
  try {
    const b = req.body || {};
    const status = b.action === 'approve' ? 'approved' : 'rejected';
    await pool.query(`UPDATE withdrawals SET status=?, decided_at=NOW() WHERE id=? AND status='pending'`, [status, num(b.id)]);
    res.json({ ok: true, status });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});
// Корректировка участника: kind = balance | boost | energy, value — число
app.post('/api/admin/adjust', async (req, res) => {
  if (!adminOk(req)) return res.status(401).json({ ok: false });
  if (!pool) return res.json({ ok: false });
  try {
    const b = req.body || {};
    const uid = clip(b.uid, 64); const kind = clip(b.kind, 16); const value = num(b.value);
    if (!uid || !['balance', 'boost', 'energy'].includes(kind)) return res.json({ ok: false });
    await pool.query(`INSERT INTO adjustments(uid,kind,value) VALUES(?,?,?)`, [uid, kind, value]);
    const lbl = kind === 'balance' ? 'Начисление баланса' : kind === 'boost' ? 'Буст от админа' : 'Энергия от админа';
    await pool.query(`INSERT INTO events(uid,uname,type,amount,label) VALUES(?,?,?,?,?)`,
      [uid, '', 'admin', kind === 'balance' ? value : 0, lbl + ' +' + value]);
    res.json({ ok: true });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

// ---------- Telegram-бот ----------
const token = process.env.BOT_TOKEN;
const publicUrl = process.env.PUBLIC_URL ||
  (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : null);
if (!token) {
  console.log('BOT_TOKEN не задан — работает только веб-страница, без бота.');
} else if (!publicUrl) {
  console.log('Нет публичного адреса — бот не знает, какой URL открывать.');
} else {
  const bot = new TelegramBot(token, { polling: true });
  const webApp = { url: publicUrl };
  bot.setChatMenuButton({ menu_button: { type: 'web_app', text: 'HashFarm', web_app: webApp } }).catch(() => {});
  bot.onText(/\/start/, (msg) => {
    bot.sendMessage(msg.chat.id,
      'Это демо-версия HashFarm. Все деньги игровые, ничего не списывается. Нажми кнопку, чтобы открыть приложение.',
      { reply_markup: { inline_keyboard: [[{ text: '🚀 Открыть HashFarm (демо)', web_app: webApp }]] } });
  });
  console.log('Бот запущен. Мини-апп: ' + publicUrl);
}
