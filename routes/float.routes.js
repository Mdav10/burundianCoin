const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/float.controller');
const { authenticate, authorize } = require('../middleware/auth');
const upload = require('../middleware/upload');

router.use(authenticate);

// Proof image (accessible to owner/fm/agent who owns it)
router.get('/proof/:id', ctrl.getProofImage);

// Agent submits float request with proof file directly (multipart)
router.post('/requests', authorize('agent'), upload.single('proof'), ctrl.createFloatRequest);

router.get('/requests/my', authorize('agent'), ctrl.myFloatRequests);
router.get('/requests', authorize('owner', 'finance_manager'), ctrl.listFloatRequests);
router.post('/requests/:id/approve', authorize('owner', 'finance_manager'), ctrl.approveFloatRequest);
router.post('/requests/:id/reject', authorize('owner', 'finance_manager'), ctrl.rejectFloatRequest);

module.exports = router;
