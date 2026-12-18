import { Router } from 'express';
import { authMiddleware } from '../../middleware/auth.middleware';
import {
  s3MulterUpload,
  verifyS3,
  uploadSingleFile,
  uploadMultipleFiles,
  createSignedFileUrl,
  deleteUploadedFile,
} from '../../controllers/upload.controller';

const router = Router();

// Verify storage status (Cloudinary + local /uploads folder)
router.get('/verify-storage', authMiddleware, verifyS3);
router.get('/verify-s3', authMiddleware, verifyS3);

// Upload a single image (Cloudinary or /uploads) or document (/uploads)
router.post('/single', authMiddleware, s3MulterUpload.single('file'), uploadSingleFile);

// Upload multiple images or documents (up to 10)
router.post('/multiple', authMiddleware, s3MulterUpload.array('files', 10), uploadMultipleFiles);

// Resolve file URL
router.post('/signed-url', authMiddleware, createSignedFileUrl);

// Delete an uploaded file from Cloudinary or /uploads
router.delete('/', authMiddleware, deleteUploadedFile);

export default router;
