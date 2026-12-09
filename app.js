// KnowMe — API (Express + MongoDB). Локалд server.js, Vercel дээр api/index.js ачаална.
require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { connect } = require('./db');

const ADMIN_KEY = process.env.ADMIN_KEY || '';
const ONLINE_MS = 70 * 1000; // сүүлийн 70 секундэд идэвхтэй байвал "онлайн"

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
// Frontend өөр хаяг дээр байрлах үед (жишээ нь GitHub Pages) хүсэлтийг зөвшөөрнө
app.use('/api', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Key');
  res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

let db = null;
const col = (n) => db.col(n);

/* ---------------- туслах функцууд ---------------- */
const ALPH = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // андуурагдах 0/O, 1/I/L байхгүй
const randCode = (n) => { const b = crypto.randomBytes(n); let s = ''; for (let i = 0; i < n; i++) s += ALPH[b[i] % ALPH.length]; return s; };
const newId = () => crypto.randomBytes(12).toString('hex');
const newToken = () => crypto.randomBytes(24).toString('hex');
const normCode = (s) => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const nameKey = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const bool = (v) => !!v;
const int = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };
const color = (v, d) => (/^#[0-9a-fA-F]{3,8}$/.test(String(v || '')) ? String(v) : d);
const pick = (v, list, d) => (list.includes(v) ? v : d);
const HAIR = ['short', 'long', 'spiky', 'bob', 'bun'];

function cleanLook(c) {
  c = c || {};
  return {
    gender: pick(c.gender, ['m', 'f'], 'm'), hairS: pick(c.hairS, HAIR, 'short'),
    hairC: color(c.hairC, '#2b2b3a'), eyeC: color(c.eyeC, '#14141f'), skinC: color(c.skinC, '#f1c9a8'),
    glasses: bool(c.glasses), phones: bool(c.phones), cap: bool(c.cap),
    gC: color(c.gC, '#3de0ff'), pC: color(c.pC, '#ff3d81'), capC: color(c.capC, '#2f5d9a')
  };
}
function cleanTeacherLook(t) {
  t = t || {};
  return {
    tPick: int(t.tPick, 17, 21, 17), tHairS: pick(t.tHairS, HAIR, 'short'), tHairC: color(t.tHairC, '#2b2b3a'),
    tEyeC: color(t.tEyeC, '#14141f'), tSkinC: color(t.tSkinC, '#f1c9a8'), tTieC: color(t.tTieC, '#1f9a78'),
    tGlOn: bool(t.tGlOn), tGlC: color(t.tGlC, '#d9b765'), tOutfit: pick(t.tOutfit, ['blazer', 'polo', 'sweater'], 'blazer'),
    tOutC: color(t.tOutC, '#1b2340'), tCapOn: bool(t.tCapOn), tCapC: color(t.tCapC, '#2f5d9a'),
    tPhOn: bool(t.tPhOn), tPhC: color(t.tPhC, '#ff3d81')
  };
}
// Багшийн дүрийг нийтлэл/чатад харуулах "c" хэлбэрт хувиргана
const teacherAsLook = (l) => ({ gender: 'm', hairS: l.tHairS, hairC: l.tHairC, eyeC: l.tEyeC, skinC: l.tSkinC, glasses: l.tGlOn, phones: l.tPhOn, cap: l.tCapOn, gC: l.tGlC, pC: l.tPhC, capC: l.tCapC });
const avatarOf = (u) => (u.role === 'teacher' ? (u.look ? u.look.tPick : 17) : u.pick);
const lookOf = (u) => (u.role === 'teacher' ? teacherAsLook(u.look || cleanTeacherLook({})) : u.c || cleanLook({}));
const isOnline = (u) => !!u.online && Date.now() - (u.lastSeen || 0) < ONLINE_MS;
const pairKey = (a, b) => [a, b].sort().join(':');

async function uniqueCode(field, len) {
  for (let i = 0; i < 20; i++) { const c = randCode(len); if (!(await col('users').findOne({ [field]: c }))) return c; }
  throw new Error('code generation failed');
}
const fmtLogin = (c) => c.slice(0, 4) + '-' + c.slice(4);

// Сурагчийн бичсэн "багш" талбараас багшийг олно: ангийн код → нэр
async function resolveTeacher(input) {
  const raw = String(input || '').trim();
  if (!raw) return { status: 'empty', teacher: null };
  const code = normCode(raw);
  if (code.length >= 4) {
    const t = await col('users').findOne({ role: 'teacher', classCode: code });
    if (t) return { status: 'ok', teacher: t };
  }
  const list = await col('users').find({ role: 'teacher', nameKey: nameKey(raw) }).toArray();
  if (list.length === 1) return { status: 'ok', teacher: list[0] };
  if (list.length > 1) return { status: 'ambiguous', teacher: null };
  return { status: 'notfound', teacher: null };
}

// Хэрэглэгчийн өөрт нь харагдах бүрэн мэдээлэл
async function selfView(u) {
  const base = { id: u._id, role: u.role, token: u.token, loginCode: fmtLogin(u.loginCode), name: u.name };
  if (u.role === 'teacher') {
    const count = await col('users').countDocuments({ role: 'student', teacherId: u._id });
    return Object.assign(base, { birth: u.birth || '', subject: u.subject || '', classCode: u.classCode, look: u.look, studentCount: count });
  }
  let teacher = null;
  if (u.teacherId) { const t = await col('users').findOne({ _id: u.teacherId, role: 'teacher' }); if (t) teacher = { id: t._id, name: t.name, subject: t.subject || '' }; }
  return Object.assign(base, { ans: u.ans || ['', '', '', '', ''], tname: u.tname || '', share: u.share !== false, pick: u.pick, c: u.c, teacher, linkStatus: teacher ? 'ok' : (u.tname ? (u.linkStatus || 'notfound') : 'empty') });
}
const publicView = (u) => ({ id: u._id, name: u.name, role: u.role === 'teacher' ? 'Багш' : 'Сурагч', av: avatarOf(u), c: lookOf(u), online: isOnline(u) });

/* ---------------- хамгаалалт ---------------- */
const hits = new Map();
function limit(key, max, windowMs) {
  const now = Date.now(); const h = hits.get(key) || { n: 0, t: now };
  if (now - h.t > windowMs) { h.n = 0; h.t = now; }
  h.n++; hits.set(key, h);
  return h.n <= max;
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (now - h.t > 600000) hits.delete(k); }, 600000).unref();
const ip = (req) => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

app.use('/api', async (req, res, next) => {
  try { await ensureDb(); } catch (e) {
    console.error('DB:', e.message);
    return res.status(503).json({ error: /alert number 80|whitelist|ECONNREFUSED|ETIMEDOUT|Server selection/i.test(e.message) ? 'Мэдээллийн сантай холбогдож чадсангүй. MongoDB Atlas → Network Access дээр 0.0.0.0/0 нэмсэн эсэхээ шалгана уу.' : (e.message || 'Мэдээллийн сангийн алдаа.') });
  }
  if (req.method !== 'GET' && !limit('w:' + ip(req), 240, 60000)) return res.status(429).json({ error: 'Хэт олон хүсэлт. Түр хүлээгээд дахин оролдоно уу.' });
  next();
});

async function auth(req, res, next) {
  const m = /^Bearer\s+([0-9a-f]{48})$/i.exec(req.headers.authorization || '');
  if (!m) return res.status(401).json({ error: 'Нэвтрээгүй байна.' });
  const u = await col('users').findOne({ token: m[1] });
  if (!u) return res.status(401).json({ error: 'Бүртгэл олдсонгүй.' });
  req.user = u; next();
}
function adminOnly(req, res, next) {
  const k = req.headers['x-admin-key'] || '';
  if (!ADMIN_KEY || k.length !== ADMIN_KEY.length || !crypto.timingSafeEqual(Buffer.from(k), Buffer.from(ADMIN_KEY))) return res.status(403).json({ error: 'Админ эрх хэрэгтэй.' });
  next();
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* ---------------- бүртгэл, профайл ---------------- */
app.get('/api/health', (req, res) => res.json({ ok: true, db: db ? db.kind : null }));

function studentFields(b) {
  const ans = Array.isArray(b.ans) ? b.ans : [];
  return { name: str(b.name, 60).trim(), ans: [0, 1, 2, 3, 4].map((i) => str(ans[i], 1500)), tname: str(b.tname, 80).trim(), share: b.share !== false, pick: int(b.pick, 0, 16, 0), c: cleanLook(b.c) };
}
function teacherFields(b) {
  return { name: str(b.name, 60).trim(), birth: /^\d{4}-\d{2}-\d{2}$/.test(b.birth || '') ? b.birth : '', subject: str(b.subject, 80).trim(), look: cleanTeacherLook(b.look) };
}

async function createUser(role, f, extra) {
  const now = Date.now();
  const doc = Object.assign({ _id: newId(), role, token: newToken(), loginCode: await uniqueCode('loginCode', 8), createdAt: now, updatedAt: now, lastSeen: now, online: true }, f, { nameKey: nameKey(f.name) }, extra || {});
  if (role === 'teacher') doc.classCode = await uniqueCode('classCode', 6);
  if (role === 'student') { const r = await resolveTeacher(f.tname); doc.teacherId = r.teacher ? r.teacher._id : null; doc.linkStatus = r.status; }
  await col('users').insertOne(doc);
  if (role === 'teacher') await relinkStudents(doc);
  return doc;
}
// Шинэ/өөрчлөгдсөн багшийг өмнө нь холбогдож чадаагүй сурагчидтай холбоно
async function relinkStudents(t) {
  const waiting = await col('users').find({ role: 'student', teacherId: null }).toArray();
  for (const s of waiting) {
    if (!s.tname) continue;
    const r = await resolveTeacher(s.tname);
    if (r.teacher) await col('users').updateOne({ _id: s._id }, { $set: { teacherId: r.teacher._id, linkStatus: 'ok' } });
  }
}

app.post('/api/students', wrap(async (req, res) => {
  if (!limit('reg:' + ip(req), 30, 3600000)) return res.status(429).json({ error: 'Хэт олон бүртгэл. Дараа дахин оролдоно уу.' });
  const f = studentFields(req.body || {});
  if (!f.name) return res.status(400).json({ error: 'Нэрээ бичнэ үү.' });
  const u = await createUser('student', f);
  res.json(await selfView(u));
}));
app.post('/api/teachers', wrap(async (req, res) => {
  if (!limit('reg:' + ip(req), 30, 3600000)) return res.status(429).json({ error: 'Хэт олон бүртгэл. Дараа дахин оролдоно уу.' });
  const f = teacherFields(req.body || {});
  if (!f.name) return res.status(400).json({ error: 'Нэрээ бичнэ үү.' });
  const u = await createUser('teacher', f);
  res.json(await selfView(u));
}));

app.get('/api/me', auth, wrap(async (req, res) => {
  const u = req.user;
  if (u.role === 'student' && !u.teacherId && u.tname) {
    const r = await resolveTeacher(u.tname);
    if (r.teacher) { await col('users').updateOne({ _id: u._id }, { $set: { teacherId: r.teacher._id, linkStatus: 'ok' } }); u.teacherId = r.teacher._id; }
  }
  res.json(await selfView(u));
}));

app.put('/api/me', auth, wrap(async (req, res) => {
  const u = req.user; const b = req.body || {};
  if (u.role === 'student') {
    const f = studentFields(b);
    if (!f.name) return res.status(400).json({ error: 'Нэрээ бичнэ үү.' });
    const set = Object.assign({}, f, { nameKey: nameKey(f.name), updatedAt: Date.now() });
    if (f.tname !== (u.tname || '') || !u.teacherId) { const r = await resolveTeacher(f.tname); set.teacherId = r.teacher ? r.teacher._id : null; set.linkStatus = r.status; }
    await col('users').updateOne({ _id: u._id }, { $set: set });
  } else {
    const f = teacherFields(b);
    if (!f.name) return res.status(400).json({ error: 'Нэрээ бичнэ үү.' });
    await col('users').updateOne({ _id: u._id }, { $set: Object.assign({}, f, { nameKey: nameKey(f.name), updatedAt: Date.now() }) });
    await col('posts').updateMany({ authorId: u._id }, { $set: { author: f.name } });
    await relinkStudents(u);
  }
  if (u.role === 'student') await col('posts').updateMany({ authorId: u._id }, { $set: { author: str(b.name, 60).trim() } });
  res.json(await selfView(await col('users').findOne({ _id: u._id })));
}));

async function removeUser(id) {
  await col('users').deleteOne({ _id: id });
  await col('posts').deleteMany({ authorId: id });
  await col('messages').deleteMany({ $or: [{ from: id }, { to: id }] });
  await col('friends').deleteMany({ $or: [{ a: id }, { b: id }] });
  await col('users').updateMany({ role: 'student', teacherId: id }, { $set: { teacherId: null, linkStatus: 'notfound' } });
}
app.delete('/api/me', auth, wrap(async (req, res) => { await removeUser(req.user._id); res.json({ ok: true }); }));

// Нэвтрэх кодоор өөр төхөөрөмжөөс нэвтрэх
app.post('/api/login', wrap(async (req, res) => {
  if (!limit('login:' + ip(req), 15, 600000)) return res.status(429).json({ error: 'Хэт олон оролдлого. 10 минутын дараа дахин оролдоно уу.' });
  const code = normCode((req.body || {}).code);
  if (code.length !== 8) return res.status(400).json({ error: 'Код 8 тэмдэгттэй байна (жишээ: AB12-CD34).' });
  const u = await col('users').findOne({ loginCode: code });
  if (!u) return res.status(404).json({ error: 'Ийм код олдсонгүй.' });
  res.json(await selfView(u));
}));

// Онлайн төлөв
app.post('/api/ping', wrap(async (req, res) => {
  const b = req.body || {}; const tokens = Array.isArray(b.tokens) ? b.tokens.slice(0, 10) : [];
  for (const t of tokens) if (/^[0-9a-f]{48}$/i.test(t)) await col('users').updateOne({ token: t }, { $set: { lastSeen: Date.now(), online: b.online !== false } });
  res.json({ ok: true });
}));

/* ---------------- багшийн самбар ---------------- */
app.get('/api/teacher/students', auth, wrap(async (req, res) => {
  if (req.user.role !== 'teacher') return res.status(403).json({ error: 'Зөвхөн багш.' });
  const list = await col('users').find({ role: 'student', teacherId: req.user._id }).sort({ updatedAt: -1 }).toArray();
  res.json({
    hidden: list.filter((s) => s.share === false).length,
    students: list.filter((s) => s.share !== false).map((s) => ({ id: s._id, name: s.name, pick: s.pick, c: s.c, ans: s.ans, tname: s.tname, online: isOnline(s), updatedAt: s.updatedAt }))
  });
}));

/* ---------------- олон нийт (нийтлэл) ---------------- */
async function optionalUser(req) {
  const m = /^Bearer\s+([0-9a-f]{48})$/i.exec(req.headers.authorization || '');
  return m ? col('users').findOne({ token: m[1] }) : null;
}
const postView = (p, me) => ({ id: p._id, authorId: p.authorId, author: p.author, av: p.av, c: p.c, teacher: !!p.teacher, text: p.text, likes: (p.likes || []).length, liked: !!me && (p.likes || []).includes(me._id), at: p.at });

app.get('/api/posts', wrap(async (req, res) => {
  const me = await optionalUser(req);
  const list = await col('posts').find({}).sort({ at: -1 }).limit(100).toArray();
  res.json(list.map((p) => postView(p, me)));
}));
app.post('/api/posts', auth, wrap(async (req, res) => {
  const text = str((req.body || {}).text, 1000).trim();
  if (!text) return res.status(400).json({ error: 'Юм бичнэ үү.' });
  const u = req.user;
  const p = { _id: newId(), authorId: u._id, author: u.name, av: avatarOf(u), c: lookOf(u), teacher: u.role === 'teacher', text, likes: [], at: Date.now() };
  await col('posts').insertOne(p);
  res.json(postView(p, u));
}));
app.post('/api/posts/:id/like', auth, wrap(async (req, res) => {
  const p = await col('posts').findOne({ _id: String(req.params.id) });
  if (!p) return res.status(404).json({ error: 'Олдсонгүй.' });
  const liked = (p.likes || []).includes(req.user._id);
  await col('posts').updateOne({ _id: p._id }, liked ? { $pull: { likes: req.user._id } } : { $addToSet: { likes: req.user._id } });
  res.json(postView(await col('posts').findOne({ _id: p._id }), req.user));
}));
app.delete('/api/posts/:id', auth, wrap(async (req, res) => {
  const r = await col('posts').deleteOne({ _id: String(req.params.id), authorId: req.user._id });
  res.json({ ok: r.deletedCount === 1 });
}));

/* ---------------- найз, чат ---------------- */
async function relation(me, other) {
  // Багш ба түүнд холбогдсон сурагч автоматаар найзууд
  if ((me.role === 'student' && me.teacherId === other._id) || (other.role === 'student' && other.teacherId === me._id)) return 'friend';
  const f = await col('friends').findOne({ _id: pairKey(me._id, other._id) });
  if (!f) return 'none';
  if (f.status === 'friend') return 'friend';
  return f.from === me._id ? 'pending' : 'incoming';
}

app.get('/api/chat', auth, wrap(async (req, res) => {
  const me = req.user;
  const others = await col('users').find({ _id: { $ne: me._id } }).sort({ lastSeen: -1 }).limit(300).toArray();
  const fr = await col('friends').find({ $or: [{ a: me._id }, { b: me._id }] }).toArray();
  const frMap = {}; fr.forEach((f) => { frMap[f._id] = f; });
  const people = others.map((o) => {
    let rel = 'none';
    if ((me.role === 'student' && me.teacherId === o._id) || (o.role === 'student' && o.teacherId === me._id)) rel = 'friend';
    else { const f = frMap[pairKey(me._id, o._id)]; if (f) rel = f.status === 'friend' ? 'friend' : (f.from === me._id ? 'pending' : 'incoming'); }
    const v = publicView(o); v.rel = rel; v.mine = (me.role === 'student' && me.teacherId === o._id) || o.teacherId === me._id;
    return v;
  });
  const order = { incoming: 0, friend: 1, pending: 2, none: 3 };
  people.sort((a, b) => (b.mine - a.mine) || (order[a.rel] - order[b.rel]) || (b.online - a.online));
  let msgs = [];
  const withId = String(req.query.with || '');
  if (withId) {
    const other = others.find((o) => o._id === withId);
    if (other && (await relation(me, other)) === 'friend') {
      const list = await col('messages').find({ pair: pairKey(me._id, withId) }).sort({ at: -1 }).limit(200).toArray();
      msgs = list.reverse().map((m) => ({ id: m._id, from: m.from === me._id ? 'me' : 'them', text: m.text, at: m.at }));
    }
  }
  res.json({ people, msgs });
}));

app.post('/api/friends/:id', auth, wrap(async (req, res) => {
  const me = req.user; const other = await col('users').findOne({ _id: String(req.params.id) });
  if (!other || other._id === me._id) return res.status(404).json({ error: 'Олдсонгүй.' });
  const key = pairKey(me._id, other._id);
  const f = await col('friends').findOne({ _id: key });
  if (!f) await col('friends').insertOne({ _id: key, a: me._id, b: other._id, from: me._id, to: other._id, status: 'pending', at: Date.now() });
  else if (f.status === 'pending' && f.to === me._id) await col('friends').updateOne({ _id: key }, { $set: { status: 'friend', at: Date.now() } });
  res.json({ rel: await relation(me, other) });
}));
app.delete('/api/friends/:id', auth, wrap(async (req, res) => {
  await col('friends').deleteOne({ _id: pairKey(req.user._id, String(req.params.id)) });
  res.json({ ok: true });
}));

app.post('/api/messages/:id', auth, wrap(async (req, res) => {
  if (!limit('msg:' + req.user._id, 60, 60000)) return res.status(429).json({ error: 'Хэт хурдан бичиж байна.' });
  const me = req.user; const other = await col('users').findOne({ _id: String(req.params.id) });
  if (!other) return res.status(404).json({ error: 'Олдсонгүй.' });
  if ((await relation(me, other)) !== 'friend') return res.status(403).json({ error: 'Эхлээд найз болно уу.' });
  const text = str((req.body || {}).text, 1000).trim();
  if (!text) return res.status(400).json({ error: 'Хоосон мессеж.' });
  const m = { _id: newId(), pair: pairKey(me._id, other._id), from: me._id, to: other._id, text, at: Date.now() };
  await col('messages').insertOne(m);
  res.json({ ok: true });
}));

/* ---------------- санал хүсэлт ---------------- */
app.post('/api/feedback', wrap(async (req, res) => {
  if (!limit('fb:' + ip(req), 10, 600000)) return res.status(429).json({ error: 'Хэт олон санал. Түр хүлээнэ үү.' });
  const text = str((req.body || {}).text, 2000).trim();
  if (!text) return res.status(400).json({ error: 'Санал хүсэлтээ бичнэ үү.' });
  await col('feedback').insertOne({ _id: newId(), name: str((req.body || {}).name, 60).trim(), text, at: Date.now() });
  res.json({ ok: true });
}));

/* ---------------- админ ---------------- */
app.get('/api/admin/check', adminOnly, (req, res) => res.json({ ok: true }));
app.get('/api/admin/users', adminOnly, wrap(async (req, res) => {
  const list = await col('users').find({}).sort({ createdAt: -1 }).limit(500).toArray();
  res.json(list.map((u) => Object.assign(publicView(u), { loginCode: fmtLogin(u.loginCode), classCode: u.classCode || '', flag: !!u.online })));
}));
app.post('/api/admin/users', adminOnly, wrap(async (req, res) => {
  const b = req.body || {}; const role = b.role === 'teacher' ? 'teacher' : 'student';
  const name = str(b.name, 60).trim(); if (!name) return res.status(400).json({ error: 'Нэрээ бичнэ үү.' });
  const u = role === 'teacher'
    ? await createUser('teacher', teacherFields({ name, look: { tPick: b.av } }))
    : await createUser('student', studentFields({ name, pick: b.av, share: true }));
  await col('users').updateOne({ _id: u._id }, { $set: { online: b.online !== false } });
  res.json({ ok: true, loginCode: fmtLogin(u.loginCode) });
}));
app.patch('/api/admin/users/:id', adminOnly, wrap(async (req, res) => {
  await col('users').updateOne({ _id: String(req.params.id) }, { $set: { online: !!(req.body || {}).online, lastSeen: Date.now() } });
  res.json({ ok: true });
}));
app.delete('/api/admin/users/:id', adminOnly, wrap(async (req, res) => { await removeUser(String(req.params.id)); res.json({ ok: true }); }));
app.get('/api/admin/feedback', adminOnly, wrap(async (req, res) => {
  const list = await col('feedback').find({}).sort({ at: -1 }).limit(200).toArray();
  res.json(list.map((f) => ({ id: f._id, name: f.name, text: f.text, at: f.at })));
}));
app.delete('/api/admin/feedback/:id', adminOnly, wrap(async (req, res) => { await col('feedback').deleteOne({ _id: String(req.params.id) }); res.json({ ok: true }); }));

/* ---------------- статик файлууд ---------------- */
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: '1h' }));
app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Серверийн алдаа.' }); });

/* ---------------- өгөгдлийн сан ---------------- */
let dbPromise = null;
async function initDb() {
  const uri = process.env.MONGODB_URI || '';
  if (!uri && process.env.VERCEL) throw new Error('Vercel дээр MONGODB_URI тохируулаагүй байна (Settings → Environment Variables).');
  const d = await connect(uri, process.env.MONGODB_DB || 'knowme');
  if (d.kind === 'mongo') {
    const u = d.col('users');
    await Promise.all([
      u.createIndex({ token: 1 }, { unique: true }),
      u.createIndex({ loginCode: 1 }, { unique: true }),
      u.createIndex({ classCode: 1 }, { unique: true, partialFilterExpression: { classCode: { $type: 'string' } } }),
      u.createIndex({ role: 1, teacherId: 1 }),
      u.createIndex({ role: 1, nameKey: 1 }),
      d.col('messages').createIndex({ pair: 1, at: -1 }),
      d.col('posts').createIndex({ at: -1 }),
      d.col('friends').createIndex({ a: 1 }),
      d.col('friends').createIndex({ b: 1 })
    ]);
  } else {
    console.warn('⚠ MONGODB_URI тохируулаагүй тул туршилтын горимоор (data/dev-db.json) ажиллаж байна.');
  }
  db = d;
  return d;
}
function ensureDb() {
  if (!dbPromise) dbPromise = initDb().catch((e) => { dbPromise = null; throw e; });
  return dbPromise;
}

module.exports = { app, ensureDb };
