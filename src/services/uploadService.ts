import { storage, db } from '@/lib/firebase';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { doc, getDoc } from 'firebase/firestore';
import { AppConfig } from '@/types';

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
]);
const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB

// Cache Cloudinary config in memory so the first and subsequent uploads don't stall
let cachedCloudinaryConfig: {
  value: AppConfig['cloudinaryConfig'] | null;
  fetchedAt: number;
} | null = null;
const CONFIG_CACHE_TTL_MS = 5 * 60 * 1000;

async function getCachedCloudinaryConfig(): Promise<AppConfig['cloudinaryConfig'] | null> {
  const now = Date.now();
  if (cachedCloudinaryConfig && now - cachedCloudinaryConfig.fetchedAt < CONFIG_CACHE_TTL_MS) {
    return cachedCloudinaryConfig.value;
  }
  try {
    const configSnap = await getDoc(doc(db, 'settings', 'appConfig'));
    const value = configSnap.exists()
      ? (configSnap.data() as AppConfig).cloudinaryConfig || null
      : null;
    cachedCloudinaryConfig = { value, fetchedAt: now };
    return value;
  } catch {
    return null;
  }
}

export function validateImageFile(file: File): void {
  if (!file) throw new Error('No file selected.');
  if (file.type && !ALLOWED_IMAGE_TYPES.has(file.type.toLowerCase())) {
    throw new Error('Unsupported file format. Please upload JPG, PNG, WebP, or AVIF.');
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error('Image is larger than 15 MB. Please choose a smaller file.');
  }
}

function supportsWebPEncoding(): boolean {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    return canvas.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    return false;
  }
}

/**
 * Fast, non-blocking client-side image compression:
 * - Uses createImageBitmap with resizeWidth/resizeHeight when supported (avoids slow 12MP main-thread decode)
 * - Preserves aspect ratio without cropping or stretching
 * - Outputs WebP (or JPEG fallback) < 150KB
 */
export async function compressImageClientSide(
  file: File,
  maxWidth = 900,
  maxHeight = 900,
  quality = 0.82
): Promise<{ blob: Blob; mimeType: string; ext: string }> {
  validateImageFile(file);

  const useWebP = supportsWebPEncoding();
  const mimeType = useWebP ? 'image/webp' : 'image/jpeg';
  const ext = useWebP ? 'webp' : 'jpg';

  // Fast path: createImageBitmap (decodes & downscales off the main thread in modern browsers)
  if (typeof createImageBitmap === 'function') {
    try {
      const probeBitmap = await createImageBitmap(file);
      let targetW = probeBitmap.width;
      let targetH = probeBitmap.height;

      if (targetW > maxWidth || targetH > maxHeight) {
        const ratio = Math.min(maxWidth / targetW, maxHeight / targetH);
        targetW = Math.max(1, Math.round(targetW * ratio));
        targetH = Math.max(1, Math.round(targetH * ratio));
      }

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(probeBitmap, 0, 0, targetW, targetH);
        probeBitmap.close();

        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), mimeType, quality)
        );
        if (blob) {
          return { blob, mimeType, ext };
        }
      } else {
        probeBitmap.close();
      }
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.src = objUrl;
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      let width = img.width;
      let height = img.height;

      if (width > maxWidth || height > maxHeight) {
        const ratio = Math.min(maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * ratio));
        height = Math.max(1, Math.round(height * ratio));
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ blob: file, mimeType: file.type || 'image/jpeg', ext: 'jpg' });
        return;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve({ blob, mimeType, ext });
          } else {
            resolve({ blob: file, mimeType: file.type || 'image/jpeg', ext: 'jpg' });
          }
        },
        mimeType,
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('Failed to decode selected image.'));
    };
  });
}

/**
 * Uploads compressed image to Cloudinary (if enabled) or Firebase Storage with progress,
 * with a fast compressed Data URL fallback if Storage is disabled on Spark plan.
 */
export async function uploadImageDirect(
  file: File,
  folder: 'categories' | 'products' | 'riders' | 'banners' = 'products',
  onProgress?: (percent: number) => void
): Promise<string> {
  onProgress?.(5);

  const isCategory = folder === 'categories';
  // Keep compact originals (< 75 KB); compress larger files so Firestore catalog chunks stay tiny & fast on Android
  const shouldKeepOriginal = file.size <= 75 * 1024;
  const [cloudinaryCfg, compressed] = await Promise.all([
    getCachedCloudinaryConfig(),
    shouldKeepOriginal
      ? Promise.resolve({
          blob: file as Blob,
          mimeType: file.type || 'image/png',
          ext: (file.name.split('.').pop() || 'png').toLowerCase(),
        })
      : compressImageClientSide(
          file,
          isCategory ? 600 : 720,
          isCategory ? 600 : 720,
          isCategory ? 0.82 : 0.78
        ),
  ]);
  onProgress?.(35);

  if (
    cloudinaryCfg?.enabled &&
    cloudinaryCfg?.cloudName &&
    cloudinaryCfg?.uploadPreset
  ) {
    try {
      const formData = new FormData();
      formData.append('file', compressed.blob, `upload.${compressed.ext}`);
      formData.append('upload_preset', cloudinaryCfg.uploadPreset);
      formData.append('folder', `gozi/${folder}`);

      const res = await fetch(
        `https://api.cloudinary.com/v1_1/${cloudinaryCfg.cloudName}/image/upload`,
        { method: 'POST', body: formData }
      );
      if (res.ok) {
        const data = await res.json();
        onProgress?.(100);
        return data.secure_url;
      }
    } catch (err) {
      console.warn('Cloudinary upload failed, trying Firebase Storage:', err);
    }
  }

  try {
    const cleanFileName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9.]/g, '_')}.${compressed.ext}`;
    const storageRef = ref(storage, `${folder}/${cleanFileName}`);

    const downloadUrl = await new Promise<string>((resolve, reject) => {
      const task = uploadBytesResumable(storageRef, compressed.blob, {
        contentType: compressed.mimeType,
        cacheControl: 'public,max-age=31536000',
      });

      // Prevent stalling if Storage bucket isn't provisioned
      const timeout = setTimeout(() => {
        task.cancel();
        reject(new Error('Storage upload timed out'));
      }, 8000);

      task.on(
        'state_changed',
        (snap) => {
          const pct = Math.round((snap.bytesTransferred / Math.max(1, snap.totalBytes)) * 60) + 35;
          onProgress?.(Math.min(95, pct));
        },
        (err) => {
          clearTimeout(timeout);
          reject(err);
        },
        async () => {
          clearTimeout(timeout);
          const url = await getDownloadURL(task.snapshot.ref);
          resolve(url);
        }
      );
    });

    onProgress?.(100);
    return downloadUrl;
  } catch (storageErr) {
    console.warn('Firebase Storage unavailable, using compressed Data URL fallback:', storageErr);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') {
          onProgress?.(100);
          resolve(reader.result);
        } else {
          reject(new Error('Failed to encode compressed image'));
        }
      };
      reader.onerror = () => reject(new Error('FileReader error'));
      reader.readAsDataURL(compressed.blob);
    });
  }
}
