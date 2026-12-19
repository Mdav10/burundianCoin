const multer = require('multer');

function fileFilter(req, file, cb) {
  const ok = /image\/(jpeg|jpg|png|webp|gif)/.test(file.mimetype);
  if (!ok) return cb(new Error('Only image files (jpg, png, webp, gif) are allowed'));
  cb(null, true);
}

const upload = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 }
});

module.exports = upload;
