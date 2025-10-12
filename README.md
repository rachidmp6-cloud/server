# Dizibox API Server

Bu klasör Dizibox uygulamasının backend API sunucusunu içerir.

## Dosyalar

- `server.js` - Ana Express.js sunucu dosyası
- `dizibox.sqlite` - SQLite veritabanı
- `package.json` - Node.js bağımlılıkları
- `railway.json` - Railway deploy konfigürasyonu
- `Procfile` - Railway process tanımı

## Kurulum

```bash
cd backend
npm install
```

## Çalıştırma

```bash
# Development
npm run dev

# Production
npm run prod

# Railway deploy
npm start
```

## API Endpoints

- `GET /api/diziler` - Tüm diziler
- `GET /api/diziler/:id` - ID bazlı dizi
- `GET /api/diziler/hero` - Hero için random dizi
- `GET /api/diziler/popular` - Popüler diziler
- `GET /api/diziler/recent` - Yeni diziler
- `GET /api/diziler/tur/:tur` - Türe göre diziler
- `GET /api/diziler/yil/:yil` - Yıla göre diziler
- `GET /api/turler` - Tüm türler
- `GET /api/yillar` - Tüm yıllar
- `GET /api/dizi/:id` - Dizi detayı
- `GET /api/dizi/slug/:slug` - Dizi slug ile
- `GET /api/bolum/:id` - Bölüm detayı
- `GET /api/stats` - İstatistikler

## Railway Deploy

1. GitHub'a yükle
2. Railway'de repo'yu bağla
3. Otomatik deploy
