const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/auth.controller');
const { authenticate } = require('../middleware/auth');

router.post('/login', ctrl.login);
router.get('/me', authenticate, ctrl.me);

module.exports = router;
