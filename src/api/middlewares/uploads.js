const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { DATA_DIR } = require('../../db');

const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const BRANDKIT_DIR = path.join(UPLOADS_DIR, 'brandkit');
fs.mkdirSync(BRANDKIT_DIR, { recursive: true });

function makeExtFilter(allowedExts, label) {
  return (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ext || allowedExts.includes(ext)) return cb(null, true);
    const err = new Error(`Formato "${ext}" não permitido para ${label}. Permitidos: ${allowedExts.join(', ')}`);
    err.status = 400;
    cb(err);
  };
}

const uploadMedia = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const safeId = String(req.params.id || 'common').replace(/[^a-zA-Z0-9_-]/g, '') || 'common';
      const dir = path.join(UPLOADS_DIR, 'projects', safeId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin';
      cb(null, `upload_${Date.now()}_${Math.random().toString(36).slice(2, 7)}${ext}`);
    }
  }),
  fileFilter: makeExtFilter(
    ['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.jpg', '.jpeg', '.png', '.webp', '.mp3', '.wav', '.m4a', '.ogg', '.aac'],
    'mídia de cena/áudio'
  ),
  limits: { fileSize: 120 * 1024 * 1024 }
});

const uploadLogo = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, BRANDKIT_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.png';
      cb(null, `brand_logo_${Date.now()}${ext}`);
    }
  }),
  fileFilter: makeExtFilter(['.png', '.jpg', '.jpeg', '.webp', '.svg'], 'logo da marca'),
  limits: { fileSize: 10 * 1024 * 1024 }
});

const uploadLongVideo = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(UPLOADS_DIR, 'autoclip');
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.mp4';
      cb(null, `long_${Date.now()}_${Math.random().toString(36).slice(2, 6)}${ext}`);
    }
  }),
  fileFilter: makeExtFilter(['.mp4', '.mov', '.webm', '.mkv', '.m4v'], 'vídeo'),
  limits: { fileSize: 300 * 1024 * 1024 }
});

module.exports = {
  UPLOADS_DIR,
  BRANDKIT_DIR,
  uploadMedia,
  uploadLogo,
  uploadLongVideo
};
