import { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { AppError } from '../middleware/error.middleware';
import {
  uploadFileToS3,
  deleteFromS3,
  getSignedUrl,
  verifyS3Connection,
} from '../config/s3.config';

const ALLOWED_MIME_TYPES = new Set([
  // Images
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  // Documents
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/csv',
  'text/plain',
  // Archives / general files
  'application/zip',
  'application/x-zip-compressed',
  'application/json',
]);

export const s3MulterUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB per file
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(
        new AppError(
          `Unsupported file type: ${file.mimetype}. Allowed: images, PDF, Word, Excel, PowerPoint, CSV, TXT, ZIP.`,
          400,
          'INVALID_FILE_TYPE'
        ) as any
      );
    }
  },
});

const resolveFolder = (req: Request, mimetype: string): string => {
  const requested = (req.body?.folder || req.query?.folder) as string | undefined;
  if (requested && typeof requested === 'string' && requested.trim()) {
    return requested.trim();
  }
  if (mimetype.startsWith('image/')) return 'images';
  if (
    mimetype === 'application/pdf' ||
    mimetype.includes('word') ||
    mimetype.includes('excel') ||
    mimetype.includes('spreadsheet') ||
    mimetype.includes('presentation') ||
    mimetype === 'text/csv' ||
    mimetype === 'text/plain'
  ) {
    return 'documents';
  }
  return 'files';
};

// GET /api/v1/uploads/verify-s3
export const verifyS3 = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const status = await verifyS3Connection();
    res.status(status.connected ? 200 : 503).json({
      success: status.connected,
      data: status,
      message: status.connected
        ? `Connected to AWS S3 bucket "${status.bucket}" (${status.region})`
        : `Failed to connect to AWS S3: ${status.error}`,
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/v1/uploads/single
export const uploadSingleFile = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.file) {
      throw new AppError('No file provided. Send file in multipart field "file".', 400, 'NO_FILE');
    }

    const folder = resolveFolder(req, req.file.mimetype);
    const uploaded = await uploadFileToS3(
      req.file.buffer,
      req.file.originalname,
      req.file.mimetype,
      folder
    );

    res.status(201).json({
      success: true,
      data: {
        name: req.file.originalname,
        url: uploaded.url,
        key: uploaded.key,
        bucket: uploaded.bucket,
        type: req.file.mimetype,
        size: req.file.size,
        folder,
        uploadedAt: new Date(),
      },
      message: 'File uploaded to AWS S3 successfully',
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/v1/uploads/multiple
export const uploadMultipleFiles = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const files = req.files as Express.Multer.File[] | undefined;
    if (!files || files.length === 0) {
      throw new AppError('No files provided. Send files in multipart field "files".', 400, 'NO_FILES');
    }

    const uploadedFiles = await Promise.all(
      files.map(async (file) => {
        const folder = resolveFolder(req, file.mimetype);
        const uploaded = await uploadFileToS3(
          file.buffer,
          file.originalname,
          file.mimetype,
          folder
        );
        return {
          name: file.originalname,
          url: uploaded.url,
          key: uploaded.key,
          bucket: uploaded.bucket,
          type: file.mimetype,
          size: file.size,
          folder,
          uploadedAt: new Date(),
        };
      })
    );

    res.status(201).json({
      success: true,
      data: uploadedFiles,
      message: `${uploadedFiles.length} file(s) uploaded to AWS S3 successfully`,
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/v1/uploads/signed-url
export const createSignedFileUrl = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const target = req.body?.key || req.body?.url;
    const expiresIn = Number(req.body?.expiresIn) || 3600;

    if (!target || typeof target !== 'string') {
      throw new AppError('File "url" or "key" is required', 400, 'MISSING_FILE_TARGET');
    }

    const signedUrl = await getSignedUrl(target, expiresIn);

    res.status(200).json({
      success: true,
      data: {
        signedUrl,
        expiresIn,
      },
      message: 'Signed URL generated successfully',
    });
  } catch (error) {
    next(error);
  }
};

// DELETE /api/v1/uploads
export const deleteUploadedFile = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const target = req.body?.key || req.body?.url;
    if (!target || typeof target !== 'string') {
      throw new AppError('File "url" or "key" is required', 400, 'MISSING_FILE_TARGET');
    }

    await deleteFromS3(target);

    res.status(200).json({
      success: true,
      message: 'File deleted from AWS S3 successfully',
    });
  } catch (error) {
    next(error);
  }
};
