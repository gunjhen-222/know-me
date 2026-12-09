// Өгөгдлийн сангийн холболт.
// MONGODB_URI байвал MongoDB Atlas руу холбогдоно.
// Байхгүй бол (зөвхөн туршилтад) санах ойд + data/dev-db.json файлд хадгална.
const fs = require('fs');
const path = require('path');

async function connect(uri, dbName) {
  if (uri) {
    const { MongoClient } = require('mongodb');
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
    await client.connect();
    const db = client.db(dbName);
    await db.command({ ping: 1 });
    return { kind: 'mongo', col: (name) => db.collection(name), close: () => client.close() };
  }
  return memoryDb(path.join(__dirname, 'data', 'dev-db.json'));
}

/* ---------- Туршилтын санах ойн өгөгдлийн сан (MongoDB-ийн жижиг хэсгийг дуурайна) ---------- */
function getPath(o, k) { return k.split('.').reduce((v, p) => (v == null ? undefined : v[p]), o); }
function matchOne(val, cond) {
  if (cond && typeof cond === 'object' && !Array.isArray(cond) && Object.keys(cond).some((k) => k[0] === '$')) {
    return Object.entries(cond).every(([op, arg]) => {
      if (op === '$in') return arg.some((a) => (Array.isArray(val) ? val.includes(a) : val === a));
      if (op === '$nin') return !arg.some((a) => (Array.isArray(val) ? val.includes(a) : val === a));
      if (op === '$ne') return val !== arg;
      if (op === '$gt') return val > arg;
      if (op === '$gte') return val >= arg;
      if (op === '$lt') return val < arg;
      if (op === '$exists') return arg ? val !== undefined : val === undefined;
      throw new Error('unsupported op ' + op);
    });
  }
  if (Array.isArray(val) && !Array.isArray(cond)) return val.includes(cond);
  return val === cond || (val === undefined && cond === null);
}
function matches(doc, f) {
  return Object.entries(f || {}).every(([k, c]) => {
    if (k === '$or') return c.some((sub) => matches(doc, sub));
    if (k === '$and') return c.every((sub) => matches(doc, sub));
    return matchOne(getPath(doc, k), c);
  });
}
function applyUpdate(doc, u) {
  for (const [op, fields] of Object.entries(u)) {
    for (const [k, v] of Object.entries(fields)) {
      if (op === '$set') doc[k] = v;
      else if (op === '$unset') delete doc[k];
      else if (op === '$inc') doc[k] = (doc[k] || 0) + v;
      else if (op === '$addToSet') { doc[k] = doc[k] || []; if (!doc[k].includes(v)) doc[k].push(v); }
      else if (op === '$pull') { doc[k] = (doc[k] || []).filter((x) => x !== v); }
      else throw new Error('unsupported update ' + op);
    }
  }
}
const clone = (x) => JSON.parse(JSON.stringify(x));

function memoryDb(file) {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { data = {}; }
  let t = null;
  const save = () => { clearTimeout(t); t = setTimeout(() => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data)); } catch (e) { console.warn('dev-db хадгалж чадсангүй:', e.message); } }, 200); };
  const cols = {};
  const col = (name) => {
    if (cols[name]) return cols[name];
    data[name] = data[name] || [];
    const arr = () => data[name];
    const api = {
      async createIndex() {},
      async findOne(f) { const d = arr().find((x) => matches(x, f)); return d ? clone(d) : null; },
      find(f) {
        let sort = null, lim = 0;
        const cur = {
          sort(s) { sort = s; return cur; },
          limit(n) { lim = n; return cur; },
          async toArray() {
            let r = arr().filter((x) => matches(x, f)).map(clone);
            if (sort) { const [[k, dir]] = Object.entries(sort); r.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * dir); }
            if (lim) r = r.slice(0, lim);
            return r;
          }
        };
        return cur;
      },
      async countDocuments(f) { return arr().filter((x) => matches(x, f)).length; },
      async insertOne(doc) { if (arr().some((x) => x._id === doc._id)) throw new Error('duplicate'); arr().push(clone(doc)); save(); return { insertedId: doc._id }; },
      async updateOne(f, u, o) {
        const d = arr().find((x) => matches(x, f));
        if (!d) { if (o && o.upsert) { const n = {}; for (const [k, v] of Object.entries(f)) if (typeof v !== 'object') n[k] = v; applyUpdate(n, u); arr().push(n); save(); return { matchedCount: 0, upsertedCount: 1 }; } return { matchedCount: 0 }; }
        applyUpdate(d, u); save(); return { matchedCount: 1 };
      },
      async updateMany(f, u) { const ds = arr().filter((x) => matches(x, f)); ds.forEach((d) => applyUpdate(d, u)); save(); return { matchedCount: ds.length }; },
      async deleteOne(f) { const i = arr().findIndex((x) => matches(x, f)); if (i >= 0) { arr().splice(i, 1); save(); return { deletedCount: 1 }; } return { deletedCount: 0 }; },
      async deleteMany(f) { const before = arr().length; data[name] = arr().filter((x) => !matches(x, f)); save(); return { deletedCount: before - data[name].length }; }
    };
    cols[name] = api;
    return api;
  };
  return { kind: 'memory', col, close: async () => {} };
}

module.exports = { connect };
