import { Router } from 'express';
import {
  register,
  completeRegistration,
  login,
  logout,
  refreshToken,
  verifyEmailOTP,
  resetPassword,
  resendOTP,
  changePassword,
} from '../../controllers/auth/auth.controller';
import { authMiddleware } from '../../middleware/auth.middleware';

const router = Router();

// Auth routes
router.post('/register', register);
router.post('/complete-registration', completeRegistration);
router.post('/login', login);
router.post('/logout', logout);
router.post('/refresh-token', refreshToken);
router.post('/verify-email', verifyEmailOTP);
router.post('/forgot-password', resetPassword);
router.post('/reset-password', resetPassword);
router.post('/resend-otp', resendOTP);
router.post('/change-password', authMiddleware, changePassword);

export default router;
