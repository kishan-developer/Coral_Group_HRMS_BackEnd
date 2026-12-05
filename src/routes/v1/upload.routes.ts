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

// Verify AWS S3 bucket connection
router.get('/verify-s3', authMiddleware, verifyS3);

// Upload a single image, document, or file to AWS S3
router.post('/single', authMiddleware, s3MulterUpload.single('file'), uploadSingleFile);

// Upload multiple images, documents, or files to AWS S3 (up to 10)
router.post('/multiple', authMiddleware, s3MulterUpload.array('files', 10), uploadMultipleFiles);

// Generate temporary signed URL for private S3 objects
router.post('/signed-url', authMiddleware, createSignedFileUrl);

// Delete an object from AWS S3
router.delete('/', authMiddleware, deleteUploadedFile);

export default router;
