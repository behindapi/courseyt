import { coverPresets, type CoverPresetId } from '../data/cover-presets';
import { coverImageHeight, coverImageWidth, type CourseCover } from './course-covers';

export type BackupCover = { preset: CoverPresetId } | { jpeg: string };

// Uploads are already resized to a 960 × 540 JPEG by the cover picker.
const maxCoverBytes = 3 * 1024 * 1024;
const maxEncodedCoverLength = 4 * Math.ceil(maxCoverBytes / 3);

export async function encodeBackupCover(cover: CourseCover): Promise<BackupCover> {
  if (!(cover instanceof Blob)) return cover;
  if (cover.type !== 'image/jpeg' || cover.size > maxCoverBytes) throw new Error('Invalid stored cover');
  const jpeg = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result.slice(reader.result.indexOf(',') + 1));
      else reject(new Error('Invalid stored cover'));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(cover);
  });
  return { jpeg };
}

export async function decodeBackupCover(value: unknown): Promise<CourseCover | undefined> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  if ('preset' in value && !('jpeg' in value)) {
    const preset = coverPresets.find(({ id }) => id === value.preset);
    if (preset) return { preset: preset.id };
    return;
  }
  if ('preset' in value || !('jpeg' in value) || typeof value.jpeg !== 'string' || value.jpeg.length > maxEncodedCoverLength) return;

  const data = atob(value.jpeg);
  if (data.length < 5 || data.length > maxCoverBytes || !data.startsWith('\xff\xd8\xff') || !data.endsWith('\xff\xd9')) return;
  const bytes = Uint8Array.from(data, (character) => character.charCodeAt(0));
  const cover = new Blob([bytes], { type: 'image/jpeg' });
  const image = await createImageBitmap(cover);
  try {
    if (image.width === coverImageWidth && image.height === coverImageHeight) return cover;
  } finally {
    image.close();
  }
}
