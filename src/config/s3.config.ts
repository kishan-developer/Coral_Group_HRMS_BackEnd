import AWS from 'aws-sdk';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

const getS3Config = () => {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim();
  const region = process.env.AWS_REGION?.trim() || 'ap-south-1';
  const bucketName = process.env.S3_BUCKET?.trim();

  return { accessKeyId, secretAccessKey, region, bucketName };
};

export const isS3Configured = (): boolean => {
  const { accessKeyId, secretAccessKey, bucketName } = getS3Config();
  if (!accessKeyId || !secretAccessKey || !bucketName) return false;
  if (
    accessKeyId.startsWith('your-') ||
    secretAccessKey.startsWith('your-') ||
    secretAccessKey.startsWith('arn:aws:')
  ) {
    return false;
  }
  return true;
};

const getS3Client = (): { s3: AWS.S3; bucketName: string; region: string } => {
  const { accessKeyId, secretAccessKey, region, bucketName } = getS3Config();

  if (!bucketName) {
    throw new Error('S3_BUCKET is not configured in environment variables');
  }
  if (!accessKeyId || !secretAccessKey) {
    throw new Error('AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be configured in environment variables');
  }

  const s3 = new AWS.S3({
    accessKeyId,
    secretAccessKey,
    region,
    signatureVersion: 'v4',
  });

  return { s3, bucketName, region };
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
  return folder
    .replace(/[^a-zA-Z0-9-_/]/g, '')
    .replace(/^\/+|\/+$/g, '') || 'files';
};

export const extractS3Key = (fileUrlOrKey: string): string => {
  if (!fileUrlOrKey) return '';
  if (!fileUrlOrKey.startsWith('http://') && !fileUrlOrKey.startsWith('https://')) {
    return fileUrlOrKey.replace(/^\/+/, '');
  }

  try {
    const parsed = new URL(fileUrlOrKey);
    let key = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
    const bucketName = process.env.S3_BUCKET?.trim();
    if (bucketName && key.startsWith(`${bucketName}/`)) {
      key = key.slice(bucketName.length + 1);
    }
    return key;
  } catch {
    return fileUrlOrKey.split('/').slice(-3).join('/');
  }
};

export interface S3UploadResult {
  url: string;
  key: string;
  bucket: string;
}

export const uploadFileToS3 = async (
  file: Buffer,
  fileName: string,
  contentType: string,
  folder: string = 'files'
): Promise<S3UploadResult> => {
  const { s3, bucketName } = getS3Client();
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const safeFolder = sanitizeFolder(folder);
  const safeName = sanitizeFileName(fileName);
  const key = `${safeFolder}/${year}/${month}/${uuidv4()}-${safeName}`;

  const params: AWS.S3.PutObjectRequest = {
    Bucket: bucketName,
    Key: key,
    Body: file,
    ContentType: contentType || 'application/octet-stream',
  };

  const result = await s3.upload(params).promise();
  return {
    url: result.Location,
    key: result.Key,
    bucket: bucketName,
  };
};

export const uploadToS3 = async (
  file: Buffer,
  fileName: string,
  contentType: string,
  folder: string = 'files'
): Promise<string> => {
  const { url } = await uploadFileToS3(file, fileName, contentType, folder);
  return url;
};

export const uploadBase64ToS3 = async (
  dataUri: string,
  folder: string = 'images',
  filePrefix: string = 'image'
): Promise<S3UploadResult> => {
  const match = dataUri.match(/^data:([^;]+);base64,(.+)$/);
  const contentType = match ? match[1] : 'image/jpeg';
  const base64Payload = match ? match[2] : dataUri;
  const ext = contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
  const buffer = Buffer.from(base64Payload, 'base64');

  return uploadFileToS3(buffer, `${filePrefix}.${ext}`, contentType, folder);
};

export const deleteFromS3 = async (fileUrlOrKey: string): Promise<void> => {
  const { s3, bucketName } = getS3Client();
  const key = extractS3Key(fileUrlOrKey);
  if (!key) return;

  await s3.deleteObject({ Bucket: bucketName, Key: key }).promise();
};

export const getSignedUrl = async (
  fileUrlOrKey: string,
  expiry: number = 3600
): Promise<string> => {
  const { s3, bucketName } = getS3Client();
  const key = extractS3Key(fileUrlOrKey);
  if (!key) {
    throw new Error('Valid S3 file URL or key is required');
  }

  const params = {
    Bucket: bucketName,
    Key: key,
    Expires: expiry,
  };

  return s3.getSignedUrlPromise('getObject', params);
};

export const verifyS3Connection = async (): Promise<{
  connected: boolean;
  bucket?: string;
  region?: string;
  error?: string;
}> => {
  const { bucketName, region } = getS3Config();
  try {
    const { s3 } = getS3Client();
    await s3.headBucket({ Bucket: bucketName! }).promise();
    return { connected: true, bucket: bucketName, region };
  } catch (err: any) {
    return {
      connected: false,
      bucket: bucketName,
      region,
      error: err?.code ? `${err.code}: ${err.message}` : err?.message || 'Unknown S3 error',
    };
  }
};
