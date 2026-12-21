import { SeriesEpisode } from '../types/broadcast';

/**
 * Returns a new array of episodes strictly ordered for sequential TV playout:
 * season ascending -> episodeNumber ascending -> natural numeric title.
 */
export function sortSeriesEpisodes(episodes: SeriesEpisode[]): SeriesEpisode[] {
  return [...episodes].sort((a, b) => {
    const seasonDiff = (Number(a.season) || 1) - (Number(b.season) || 1);
    if (seasonDiff !== 0) return seasonDiff;

    const epDiff = (Number(a.episodeNumber) || 0) - (Number(b.episodeNumber) || 0);
    if (epDiff !== 0) return epDiff;

    return (a.title || '').localeCompare(b.title || '', undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });
}
