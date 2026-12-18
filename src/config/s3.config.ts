import {
  StorageUploadResult,
  deleteStoredFile,
  extractStorageKey,
  getStoredFileUrl,
  isStorageConfigured,
  uploadBase64File,
  uploadFile,
  verifyStorageConnection,
} from './storage.config';

export type S3UploadResult = StorageUploadResult;

export const isS3Configured = isStorageConfigured;
export const extractS3Key = extractStorageKey;
export const uploadFileToS3 = uploadFile;
export const uploadBase64ToS3 = uploadBase64File;
export const deleteFromS3 = deleteStoredFile;

export const uploadToS3 = async (
  file: Buffer,
  fileName: string,
  contentType: string,
  folder: string = 'files'
): Promise<string> => {
  const { url } = await uploadFile(file, fileName, contentType, folder);
  return url;
};

export const getSignedUrl = async (
  fileUrlOrKey: string,
  _expiry: number = 3600
): Promise<string> => {
  return getStoredFileUrl(fileUrlOrKey);
};

export const verifyS3Connection = verifyStorageConnection;
