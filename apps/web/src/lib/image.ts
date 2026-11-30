/**
 * Phone photos are often 4-12 MB. Shrink to at most 2000 px on the long side
 * as JPEG before upload: the receipt text stays sharp, the upload is fast, and
 * the AI reads fewer image tokens (cheaper scans).
 */
const MAX_SIDE = 2000;
const QUALITY = 0.85;

export async function prepareImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('bad_image_type');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // A format the browser cannot decode (HEIC on some browsers): send it as is
    // when it is a type the server accepts, else refuse.
    if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) return file;
    throw new Error('bad_image_type');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.type === 'image/jpeg' && file.size < 1_500_000) {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (!context) return file;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob ?? file), 'image/jpeg', QUALITY));
}
