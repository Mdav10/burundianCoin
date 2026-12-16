const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/float.controller');
const { authenticate, authorize } = require('../middleware/auth');
const upload = require('../middleware/upload');

router.use(authenticate);

// Upload proof image -> returns URL
router.post('/upload-proof', authorize('agent'), upload.single('proof'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No image uploaded' });
  res.json({ proof_url: `/uploads/${req.file.filename}` });
});

router.post('/requests', authorize('agent'), ctrl.createFloatRequest);
router.get('/requests/my', authorize('agent'), ctrl.myFloatRequests);
router.get('/requests', authorize('owner', 'finance_manager'), ctrl.listFloatRequests);
router.post('/requests/:id/approve', authorize('owner', 'finance_manager'), ctrl.approveFloatRequest);
router.post('/requests/:id/reject', authorize('owner', 'finance_manager'), ctrl.rejectFloatRequest);

module.exports = router;
