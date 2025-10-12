var fs = require('fs'),
    https = require('https'),
    http = require('http'),
    express = require('express'),
    Database = require('better-sqlite3'),
    path = require('path'),
    app = express();

// CORS middleware
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  if (req.method === 'OPTIONS') {
    res.sendStatus(200);
  } else {
    next();
  }
});

// JSON parsing middleware
app.use(express.json());

// SQLite veritabanı bağlantısı
const dbPath = path.join(__dirname, 'dizibox.sqlite');
let db;
try {
  db = new Database(dbPath);
  console.log('SQLite veritabanına bağlandı:', dbPath);
} catch (err) {
  console.error('SQLite bağlantı hatası:', err);
  process.exit(1);
}

// API Routes

// Tüm dizileri getir
app.get('/api/diziler', (req, res) => {
  const { page = 1, limit = 20, search, tur, yil, sort, order } = req.query;
  const offset = (page - 1) * limit;
  
  // Debug log
  console.log('=== API Request ===');
  console.log('Params:', { page, limit, search, tur, yil, sort, order });
  
  let query = `
    SELECT d.*, 
           COUNT(DISTINCT s.id) as sezon_sayisi,
           COUNT(DISTINCT b.id) as bolum_sayisi
    FROM diziler d
    LEFT JOIN sezonlar s ON d.id = s.dizi_id
    LEFT JOIN bolumler b ON s.id = b.sezon_id
  `;
  
  const conditions = [];
  const params = [];
  
  if (search) {
    conditions.push('d.ad LIKE ?');
    params.push(`%${search}%`);
  }
  
  if (tur) {
    conditions.push('d.tur = ?');
    params.push(tur);
  }
  
  if (yil) {
    conditions.push('d.yil = ?');
    params.push(parseInt(yil));
  }
  
  if (conditions.length > 0) {
    query += ' WHERE ' + conditions.join(' AND ');
  }
  
  // Sıralama
  let orderBy = 'd.yil DESC, d.ad ASC'; // Varsayılan
  if (sort && order) {
    const validSorts = ['ad', 'yil', 'tur'];
    const validOrders = ['asc', 'desc'];
    
    if (validSorts.includes(sort) && validOrders.includes(order.toLowerCase())) {
      orderBy = `d.${sort} ${order.toUpperCase()}`;
    }
  }
  
  query += `
    GROUP BY d.id
    ORDER BY ${orderBy}
    LIMIT ? OFFSET ?
  `;
  
  params.push(parseInt(limit), offset);
  
  // Debug log
  console.log('SQL Query:', query);
  console.log('SQL Params:', params);
  console.log('Order By:', orderBy);
  
  try {
    const stmt = db.prepare(query);
    const rows = stmt.all(params);
    
    // Debug log
    console.log('Result count:', rows.length);
    if (rows.length > 0) {
      console.log('First result:', rows[0].ad, rows[0].yil, rows[0].tur);
      console.log('Last result:', rows[rows.length-1].ad, rows[rows.length-1].yil, rows[rows.length-1].tur);
    }
    console.log('=== End API Request ===\n');
    
    // Toplam sayıyı al
    let countQuery = 'SELECT COUNT(DISTINCT d.id) as total FROM diziler d';
    if (conditions.length > 0) {
      countQuery += ' WHERE ' + conditions.join(' AND ');
    }
    
    const countStmt = db.prepare(countQuery);
    const countRow = countStmt.get(params.slice(0, -2));
    
    res.json({
      data: rows,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: countRow.total,
        totalPages: Math.ceil(countRow.total / limit)
      }
    });
  } catch (err) {
    console.error('Diziler getirme hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// Tek dizi detayını getir (sezonlar ve bölümlerle birlikte)
app.get('/api/dizi/:id', (req, res) => {
  const diziId = req.params.id;
  
  try {
    // Dizi bilgilerini al
    const diziStmt = db.prepare('SELECT * FROM diziler WHERE id = ?');
    const dizi = diziStmt.get(diziId);
    
    if (!dizi) {
      res.status(404).json({ error: 'Dizi bulunamadı' });
      return;
    }
    
    // Sezonları ve bölümleri al
    const query = `
      SELECT s.*, 
             json_group_array(
               json_object(
                 'id', b.id,
                 'bolum_adi', b.bolum_adi,
                 'bolum_url', b.bolum_url,
                 'tarih', b.tarih,
                 'ozet', b.ozet,
                 'gorsel', b.gorsel,
                 'video_embed_odnok', b.video_embed_odnok,
                 'video_embed_moly', b.video_embed_moly,
                 'bolum_no', b.bolum_no
               )
             ) as bolumler
      FROM sezonlar s
      LEFT JOIN bolumler b ON s.id = b.sezon_id
      WHERE s.dizi_id = ?
      GROUP BY s.id
      ORDER BY s.sezon_no ASC
    `;
    
    const sezonStmt = db.prepare(query);
    const sezonlar = sezonStmt.all(diziId);
    
    // JSON parse et
    sezonlar.forEach(sezon => {
      try {
        sezon.bolumler = JSON.parse(sezon.bolumler).filter(b => b.id !== null);
      } catch (e) {
        sezon.bolumler = [];
      }
    });
    
    res.json({
      ...dizi,
      sezonlar: sezonlar
    });
  } catch (err) {
    console.error('Dizi getirme hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// Dizi slug ile getir
app.get('/api/dizi/slug/:slug', (req, res) => {
  const slug = req.params.slug;
  
  try {
    // First try to match by URL slug (most reliable)
    const urlSlug = `%/${slug}/%`;
    let diziStmt = db.prepare('SELECT * FROM diziler WHERE diziurl LIKE ?');
    let dizi = diziStmt.get(urlSlug);
    
    // If no URL match, try name-based search
    if (!dizi) {
      const diziAdi = slug.replace(/-/g, ' ');
      const keyWords = diziAdi.toLowerCase().split(' ').filter(word => word.length > 2);
      const searchPattern = `%${keyWords.join('%')}%`;
      
      diziStmt = db.prepare('SELECT * FROM diziler WHERE LOWER(ad) LIKE ?');
      dizi = diziStmt.get(searchPattern);
    }
    
    if (!dizi) {
      res.status(404).json({ error: 'Dizi bulunamadı' });
      return;
    }
    
    // Sezonları ve bölümleri al
    const query = `
      SELECT s.*, 
             json_group_array(
               json_object(
                 'id', b.id,
                 'bolum_adi', b.bolum_adi,
                 'bolum_url', b.bolum_url,
                 'tarih', b.tarih,
                 'ozet', b.ozet,
                 'gorsel', b.gorsel,
                 'video_embed_odnok', b.video_embed_odnok,
                 'video_embed_moly', b.video_embed_moly,
                 'bolum_no', b.bolum_no
               )
             ) as bolumler
      FROM sezonlar s
      LEFT JOIN bolumler b ON s.id = b.sezon_id
      WHERE s.dizi_id = ?
      GROUP BY s.id
      ORDER BY s.sezon_no ASC
    `;
    
    const sezonStmt = db.prepare(query);
    const sezonlar = sezonStmt.all(dizi.id);
    
    sezonlar.forEach(sezon => {
      try {
        sezon.bolumler = JSON.parse(sezon.bolumler).filter(b => b.id !== null);
      } catch (e) {
        sezon.bolumler = [];
      }
    });
    
    res.json({
      ...dizi,
      sezonlar: sezonlar
    });
  } catch (err) {
    console.error('Dizi getirme hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// Bölüm detayını getir
app.get('/api/bolum/:id', (req, res) => {
  const bolumId = req.params.id;
  
  try {
    const query = `
      SELECT b.*, s.sezon_adi, s.sezon_no, d.ad as dizi_adi, d.id as dizi_id
      FROM bolumler b
      JOIN sezonlar s ON b.sezon_id = s.id
      JOIN diziler d ON s.dizi_id = d.id
      WHERE b.id = ?
    `;
    
    const stmt = db.prepare(query);
    const bolum = stmt.get(bolumId);
    
    if (!bolum) {
      res.status(404).json({ error: 'Bölüm bulunamadı' });
      return;
    }
    
    res.json(bolum);
  } catch (err) {
    console.error('Bölüm getirme hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// Hero için random dizi
app.get('/api/diziler/hero', (req, res) => {
  try {
    // Toplam dizi sayısını al
    const countStmt = db.prepare('SELECT COUNT(*) as total FROM diziler');
    const countResult = countStmt.get();
    const totalCount = countResult.total;
    
    if (totalCount === 0) {
      res.status(404).json({ error: 'Hiç dizi bulunamadı' });
      return;
    }
    
    // Random ID üret
    const randomId = Math.floor(Math.random() * totalCount) + 1;
    
    // Random dizi getir
    const diziStmt = db.prepare('SELECT * FROM diziler WHERE id = ?');
    let dizi = diziStmt.get(randomId);
    
    // Eğer o ID yoksa, mevcut ID'lerden random seç
    if (!dizi) {
      const allIdsStmt = db.prepare('SELECT id FROM diziler ORDER BY RANDOM() LIMIT 1');
      const randomRow = allIdsStmt.get();
      if (randomRow) {
        dizi = diziStmt.get(randomRow.id);
      }
    }
    
    if (!dizi) {
      res.status(404).json({ error: 'Random dizi bulunamadı' });
      return;
    }
    
    res.json(dizi);
  } catch (err) {
    console.error('Hero dizi hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// ID bazlı dizi getirme (basit)
app.get('/api/diziler/:id', (req, res) => {
  const diziId = req.params.id;
  
  try {
    const diziStmt = db.prepare('SELECT * FROM diziler WHERE id = ?');
    const dizi = diziStmt.get(diziId);
    
    if (!dizi) {
      res.status(404).json({ error: 'Dizi bulunamadı' });
      return;
    }
    
    res.json(dizi);
  } catch (err) {
    console.error('Dizi getirme hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});


// Popüler diziler (en çok bölümü olan)
app.get('/api/diziler/popular', (req, res) => {
  const { limit = 10 } = req.query;
  
  try {
    const query = `
      SELECT d.*, COUNT(b.id) as bolum_sayisi
      FROM diziler d
      LEFT JOIN sezonlar s ON d.id = s.dizi_id
      LEFT JOIN bolumler b ON s.id = b.sezon_id
      GROUP BY d.id
      ORDER BY bolum_sayisi DESC, d.yil DESC
      LIMIT ?
    `;
    
    const stmt = db.prepare(query);
    const rows = stmt.all(parseInt(limit));
    
    res.json({
      data: rows,
      pagination: {
        limit: parseInt(limit),
        total: rows.length
      }
    });
  } catch (err) {
    console.error('Popüler diziler hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// Yeni diziler (son eklenenler)
app.get('/api/diziler/recent', (req, res) => {
  const { limit = 10 } = req.query;
  
  try {
    const query = `
      SELECT d.*, COUNT(DISTINCT s.id) as sezon_sayisi
      FROM diziler d
      LEFT JOIN sezonlar s ON d.id = s.dizi_id
      GROUP BY d.id
      ORDER BY d.id DESC
      LIMIT ?
    `;
    
    const stmt = db.prepare(query);
    const rows = stmt.all(parseInt(limit));
    
    res.json({
      data: rows,
      pagination: {
        limit: parseInt(limit),
        total: rows.length
      }
    });
  } catch (err) {
    console.error('Yeni diziler hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// Türe göre diziler
app.get('/api/diziler/tur/:tur', (req, res) => {
  const { tur } = req.params;
  const { page = 1, limit = 20 } = req.query;
  const offset = (page - 1) * limit;
  
  try {
    const query = `
      SELECT d.*, COUNT(DISTINCT s.id) as sezon_sayisi
      FROM diziler d
      LEFT JOIN sezonlar s ON d.id = s.dizi_id
      WHERE d.tur = ?
      GROUP BY d.id
      ORDER BY d.yil DESC, d.ad ASC
      LIMIT ? OFFSET ?
    `;
    
    const stmt = db.prepare(query);
    const rows = stmt.all(tur, parseInt(limit), offset);
    
    // Toplam sayı
    const countStmt = db.prepare('SELECT COUNT(*) as total FROM diziler WHERE tur = ?');
    const countResult = countStmt.get(tur);
    
    res.json({
      data: rows,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: countResult.total,
        totalPages: Math.ceil(countResult.total / limit)
      }
    });
  } catch (err) {
    console.error('Tür dizileri hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// Yıla göre diziler
app.get('/api/diziler/yil/:yil', (req, res) => {
  const { yil } = req.params;
  const { page = 1, limit = 20 } = req.query;
  const offset = (page - 1) * limit;
  
  try {
    const query = `
      SELECT d.*, COUNT(DISTINCT s.id) as sezon_sayisi
      FROM diziler d
      LEFT JOIN sezonlar s ON d.id = s.dizi_id
      WHERE d.yil = ?
      GROUP BY d.id
      ORDER BY d.ad ASC
      LIMIT ? OFFSET ?
    `;
    
    const stmt = db.prepare(query);
    const rows = stmt.all(parseInt(yil), parseInt(limit), offset);
    
    // Toplam sayı
    const countStmt = db.prepare('SELECT COUNT(*) as total FROM diziler WHERE yil = ?');
    const countResult = countStmt.get(parseInt(yil));
    
    res.json({
      data: rows,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: countResult.total,
        totalPages: Math.ceil(countResult.total / limit)
      }
    });
  } catch (err) {
    console.error('Yıl dizileri hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// Tüm türleri getir
app.get('/api/turler', (req, res) => {
  try {
    const query = `
      SELECT tur, COUNT(*) as dizi_sayisi
      FROM diziler 
      WHERE tur IS NOT NULL AND tur != ''
      GROUP BY tur
      ORDER BY dizi_sayisi DESC, tur ASC
    `;
    
    const stmt = db.prepare(query);
    const rows = stmt.all();
    
    res.json({
      data: rows,
      total: rows.length
    });
  } catch (err) {
    console.error('Türler hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// Tüm yılları getir
app.get('/api/yillar', (req, res) => {
  try {
    const query = `
      SELECT yil, COUNT(*) as dizi_sayisi
      FROM diziler 
      WHERE yil IS NOT NULL AND yil > 0
      GROUP BY yil
      ORDER BY yil DESC
    `;
    
    const stmt = db.prepare(query);
    const rows = stmt.all();
    
    res.json({
      data: rows,
      total: rows.length
    });
  } catch (err) {
    console.error('Yıllar hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// İstatistikler
app.get('/api/stats', (req, res) => {
  try {
    const dizilerStmt = db.prepare('SELECT COUNT(*) as total FROM diziler');
    const sezonlarStmt = db.prepare('SELECT COUNT(*) as total FROM sezonlar');
    const bolumlerStmt = db.prepare('SELECT COUNT(*) as total FROM bolumler');
    const turlerStmt = db.prepare('SELECT COUNT(DISTINCT tur) as total FROM diziler WHERE tur IS NOT NULL');
    const yilStmt = db.prepare('SELECT MIN(yil) as min_year, MAX(yil) as max_year FROM diziler WHERE yil IS NOT NULL');
    
    const diziler = dizilerStmt.get();
    const sezonlar = sezonlarStmt.get();
    const bolumler = bolumlerStmt.get();
    const turler = turlerStmt.get();
    const yil = yilStmt.get();
    
    res.json({
      diziler: diziler.total,
      sezonlar: sezonlar.total,
      bolumler: bolumler.total,
      turler: turler.total,
      yil_araligi: {
        min: yil.min_year,
        max: yil.max_year
      }
    });
  } catch (err) {
    console.error('İstatistik hatası:', err);
    res.status(500).json({ error: 'Veritabanı hatası' });
  }
});

// Eski route'lar (compatibility)
    app.get('/', function (req, res) {
      res.header('Content-type', 'text/html');
      return res.end('<script src="/script"></script>');
    });

    app.get('/script', function (req, res) {
      res.header('Content-type', 'application/javascript');
      return res.end(fs.readFileSync('script.js'));
    });

// HTTP server (Android TV için)
const PORT = process.env.PORT || 8008;
const HOST = process.env.HOST || '0.0.0.0';

http.createServer(app).listen(PORT, HOST, () => {
  console.log(`Server Started at: http://${HOST}:${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
});

// HTTPS server (opsiyonel)
// https.createServer({
//   key: fs.readFileSync('key.pem'),
//   cert: fs.readFileSync('cert.pem')
// }, app).listen(8443);
// console.log("HTTPS Server Started at: https://10.0.0.116:8443");
console.log("API Endpoints:");
console.log("  GET /api/diziler - Tüm diziler (pagination, search, filter)");
console.log("  GET /api/diziler/:id - ID bazlı dizi getirme");
console.log("  GET /api/diziler/hero - Hero için random dizi");
console.log("  GET /api/diziler/popular - Popüler diziler");
console.log("  GET /api/diziler/recent - Yeni diziler");
console.log("  GET /api/diziler/tur/:tur - Türe göre diziler");
console.log("  GET /api/diziler/yil/:yil - Yıla göre diziler");
console.log("  GET /api/turler - Tüm türler");
console.log("  GET /api/yillar - Tüm yıllar");
console.log("  GET /api/dizi/:id - Dizi detayı (sezonlar ve bölümlerle)");
console.log("  GET /api/dizi/slug/:slug - Dizi slug ile");
console.log("  GET /api/bolum/:id - Bölüm detayı");
console.log("  GET /api/stats - İstatistikler");
