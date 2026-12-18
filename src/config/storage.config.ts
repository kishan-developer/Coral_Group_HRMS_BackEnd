import axios from 'axios';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

export const UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads');

export interface StorageUploadResult {
  url: string;
  key: string;
  bucket: string;
  provider: 'cloudinary' | 'local';
}

interface CloudinaryConfig {
  cloudName?: string;
  apiKey?: string;
  apiSecret?: string;
  baseFolder: string;
}

const getCloudinaryConfig = (): CloudinaryConfig => {
  let cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  let apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  let apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  const baseFolder = process.env.CLOUDINARY_FOLDER?.trim() || 'hrms';

  const cloudinaryUrl = process.env.CLOUDINARY_URL?.trim();
  if ((!cloudName || !apiKey || !apiSecret) && cloudinaryUrl?.startsWith('cloudinary://')) {
    try {
      const parsed = new URL(cloudinaryUrl);
      apiKey = apiKey || decodeURIComponent(parsed.username);
      apiSecret = apiSecret || decodeURIComponent(parsed.password);
      cloudName = cloudName || parsed.hostname;
    } catch {
      // Ignore malformed CLOUDINARY_URL
    }
  }

  return { cloudName, apiKey, apiSecret, baseFolder };
};

export const isCloudinaryConfigured = (): boolean => {
  const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();
  if (!cloudName || !apiKey || !apiSecret) return false;
  if (
    cloudName.startsWith('your-') ||
    apiKey.startsWith('your-') ||
    apiSecret.startsWith('your-')
  ) {
    return false;
  }
  return true;
};

export const isStorageConfigured = (): boolean => true;

const getPublicBaseUrl = (): string => {
  const configured = process.env.BACKEND_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const port = process.env.PORT?.trim() || '3333';
  return `http://localhost:${port}`;
};

const sanitizeFileName = (fileName: string): string => {
  const ext = path.extname(fileName).toLowerCase();
  const base = path
    .basename(fileName, ext)
    .replace(/[^a-zA-Z0-9-_]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80);
  return `${base || 'file'}${ext}`;
};

const sanitizeFolder = (folder?: string): string => {
  if (!folder) return 'files';
  const cleaned = folder
    .replace(/\.\./g, '')
    .replace(/[^a-zA-Z0-9-_/]/g, '')
    .replace(/^\/+|\/+$/g, '');
  return cleaned || 'files';
};

const buildCloudinarySignature = (params: Record<string, string>, apiSecret: string): string => {
  const sortedString = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto.createHash('sha1').update(`${sortedString}${apiSecret}`).digest('hex');
};

const uploadImageToCloudinary = async (
  file: Buffer,
  fileName: string,
  contentType: string,
  folder: string
): Promise<StorageUploadResult> => {
  const { cloudName, apiKey, apiSecret, baseFolder } = getCloudinaryConfig();
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error('Cloudinary credentials are not configured');
  }

  const safeFolder = `${sanitizeFolder(baseFolder)}/${sanitizeFolder(folder)}`;
  const ext = path.extname(fileName);
  const publicIdBase = sanitizeFileName(path.basename(fileName, ext)).slice(0, 50);
  const publicId = `${uuidv4()}-${publicIdBase}`;
  const timestamp = String(Math.floor(Date.now() / 1000));

  const paramsToSign: Record<string, string> = {
    folder: safeFolder,
    public_id: publicId,
    timestamp,
  };
  const signature = buildCloudinarySignature(paramsToSign, apiSecret);

  const dataUri = `data:${contentType || 'image/jpeg'};base64,${file.toString('base64')}`;

  const formBody = new URLSearchParams({
    file: dataUri,
    api_key: apiKey,
    timestamp,
    folder: safeFolder,
    public_id: publicId,
    signature,
  });

  const response = await axios.post(
    `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
    formBody.toString(),
    {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 30000,
    }
  );

  return {
    url: response.data.secure_url,
    key: response.data.public_id,
    bucket: `cloudinary:${cloudName}`,
    provider: 'cloudinary',
  };
};

const saveFileLocally = async (
  file: Buffer,
  fileName: string,
  folder: string
): Promise<StorageUploadResult> => {
  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const safeFolder = sanitizeFolder(folder);
  const safeName = sanitizeFileName(fileName);
  const relativeKey = path.posix.join(safeFolder, year, month, `${uuidv4()}-${safeName}`);
  const targetPath = path.resolve(UPLOADS_ROOT, relativeKey);

  if (!targetPath.startsWith(UPLOADS_ROOT + path.sep)) {
    throw new Error('Invalid upload destination path');
  }

  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.promises.writeFile(targetPath, file);

  const url = `${getPublicBaseUrl()}/uploads/${relativeKey}`;
  return {
    url,
    key: relativeKey,
    bucket: 'local:/uploads',
    provider: 'local',
  };
};

export const extractStorageKey = (fileUrlOrKey: string): string => {
  if (!fileUrlOrKey) return '';
  if (!fileUrlOrKey.startsWith('http://') && !fileUrlOrKey.startsWith('https://')) {
    return fileUrlOrKey.replace(/^\/?(uploads|upload)\//, '').replace(/^\/+/, '');
  }

  try {
    const parsed = new URL(fileUrlOrKey);
    const pathname = decodeURIComponent(parsed.pathname);

    if (parsed.hostname.includes('res.cloudinary.com')) {
      const match = pathname.match(/\/upload\/(?:v\d+\/)?(.+?)(?:\.[a-zA-Z0-9]+)?$/);
      if (match?.[1]) return match[1];
    }

    const uploadsIdx = pathname.indexOf('/uploads/');
    if (uploadsIdx !== -1) {
      return pathname.slice(uploadsIdx + '/uploads/'.length);
    }

    const uploadIdx = pathname.indexOf('/upload/');
    if (uploadIdx !== -1) {
      return pathname.slice(uploadIdx + '/upload/'.length);
    }

    return pathname.replace(/^\/+/, '');
  } catch {
    return fileUrlOrKey.replace(/^\/?(uploads|upload)\//, '');
  }
};

export const uploadFile = async (
  file: Buffer,
  fileName: string,
  contentType: string,
  folder: string = 'files'
): Promise<StorageUploadResult> => {
  const isImage = Boolean(contentType && contentType.toLowerCase().startsWith('image/'));

  if (isImage && isCloudinaryConfigured()) {
    try {
      return await uploadImageToCloudinary(file, fileName, contentType, folder);
    } catch (err) {
      console.warn(
        '⚠️ Cloudinary upload failed, falling back to local /uploads folder:',
        (err as Error).message
      );
    }
  }

  return saveFileLocally(file, fileName, folder);
};

export const uploadBase64File = async (
  dataUri: string,
  folder: string = 'images',
  filePrefix: string = 'image'
): Promise<StorageUploadResult> => {
  const match = dataUri.match(/^data:([^;]+);base64,(.+)$/);
  const contentType = match ? match[1] : 'image/jpeg';
  const base64Payload = match ? match[2] : dataUri;
  const ext = contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
  const buffer = Buffer.from(base64Payload, 'base64');

  return uploadFile(buffer, `${filePrefix}.${ext}`, contentType, folder);
};

export const deleteStoredFile = async (fileUrlOrKey: string): Promise<void> => {
  if (!fileUrlOrKey) return;

  const isCloudinaryAsset =
    fileUrlOrKey.includes('res.cloudinary.com') || fileUrlOrKey.startsWith('cloudinary:');

  if (isCloudinaryAsset && isCloudinaryConfigured()) {
    const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();
    if (cloudName && apiKey && apiSecret) {
      const publicId = extractStorageKey(fileUrlOrKey.replace(/^cloudinary:/, ''));
      if (publicId) {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const signature = buildCloudinarySignature({ public_id: publicId, timestamp }, apiSecret);
        const formBody = new URLSearchParams({
          public_id: publicId,
          api_key: apiKey,
          timestamp,
          signature,
        });
        await axios.post(
          `https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`,
          formBody.toString(),
          {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 15000,
          }
        );
      }
    }
    return;
  }

  const relativeKey = extractStorageKey(fileUrlOrKey);
  if (!relativeKey) return;

  const targetPath = path.resolve(UPLOADS_ROOT, relativeKey);
  if (!targetPath.startsWith(UPLOADS_ROOT + path.sep)) {
    return;
  }

  try {
    await fs.promises.unlink(targetPath);
  } catch (err: any) {
    if (err?.code !== 'ENOENT') {
      throw err;
    }
  }
};

export const getStoredFileUrl = async (fileUrlOrKey: string): Promise<string> => {
  if (!fileUrlOrKey) {
    throw new Error('Valid file URL or key is required');
  }
  if (fileUrlOrKey.startsWith('http://') || fileUrlOrKey.startsWith('https://')) {
    return fileUrlOrKey;
  }
  const key = extractStorageKey(fileUrlOrKey);
  return `${getPublicBaseUrl()}/uploads/${key}`;
};

export const verifyStorageConnection = async (): Promise<{
  connected: boolean;
  provider: 'cloudinary+local' | 'local';
  cloudinaryConfigured: boolean;
  cloudinaryCloudName?: string;
  localUploadsPath: string;
  bucket: string;
  region: string;
  error?: string;
}> => {
  const { cloudName } = getCloudinaryConfig();
  const cloudinaryReady = isCloudinaryConfigured();

  try {
    await fs.promises.mkdir(UPLOADS_ROOT, { recursive: true });
    await fs.promises.access(UPLOADS_ROOT, fs.constants.W_OK);

    return {
      connected: true,
      provider: cloudinaryReady ? 'cloudinary+local' : 'local',
      cloudinaryConfigured: cloudinaryReady,
      cloudinaryCloudName: cloudinaryReady ? cloudName : undefined,
      localUploadsPath: UPLOADS_ROOT,
      bucket: cloudinaryReady ? `cloudinary:${cloudName} + local:/uploads` : 'local:/uploads',
      region: 'local',
    };
  } catch (err: any) {
    return {
      connected: false,
      provider: cloudinaryReady ? 'cloudinary+local' : 'local',
      cloudinaryConfigured: cloudinaryReady,
      cloudinaryCloudName: cloudinaryReady ? cloudName : undefined,
      localUploadsPath: UPLOADS_ROOT,
      bucket: 'local:/uploads',
      region: 'local',
      error: err?.message || 'Unable to access local /uploads directory',
    };
  }
};
