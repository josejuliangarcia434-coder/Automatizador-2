import { DEFAULT_MEDIA_CATEGORIES, MediaCategory, MediaItem } from '../types/broadcast';

export function getItemCategoryLabel(item: MediaItem): string {
  if (item.categoryLabel && item.categoryLabel.trim()) {
    return item.categoryLabel.trim();
  }
  if (item.category === 'movie') return 'Películas';
  if (item.category === 'ad') return 'Publicidad';
  if (item.category === 'bumper') return 'Cortos';
  return 'Programas';
}

export function inferBaseCategoryFromLabel(label: string): MediaCategory {
  const norm = label.trim().toLowerCase();
  const preset = DEFAULT_MEDIA_CATEGORIES.find((c) => c.name.toLowerCase() === norm);
  if (preset) return preset.baseCategory;
  if (norm.includes('pelic') || norm.includes('cine')) return 'movie';
  if (norm.includes('publi') || norm.includes('spot') || norm.includes('comercial')) return 'ad';
  if (norm.includes('corto') || norm.includes('bumper') || norm.includes('cortin') || norm.includes('relleno')) return 'bumper';
  return 'program';
}
