// Өөрийн компьютер дээр ажиллуулах: npm start
const { app, ensureDb } = require('./app');
const PORT = process.env.PORT || 3000;

ensureDb()
  .then((db) => app.listen(PORT, () => console.log(`KnowMe ажиллаж байна: http://localhost:${PORT}  (db: ${db.kind})`)))
  .catch((e) => {
    console.error('MongoDB-д холбогдож чадсангүй:', e.message);
    if (/alert number 80/.test(e.message)) console.error('→ Atlas таны IP-г зөвшөөрөөгүй байна. Atlas → Security → Network Access → Add IP Address → 0.0.0.0/0');
    else console.error('→ .env доторх MONGODB_URI болон Atlas → Network Access тохиргоог шалгана уу.');
    process.exit(1);
  });
