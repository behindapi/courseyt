export const course = {
  path: '/courses/webb-first-images/',
  title: 'Webb’s first images',
  topic: 'Astronomy',
  description: 'See the galaxies, nebulae, and stellar nurseries revealed by the James Webb Space Telescope.',
  videoId: '1C_zuHf6lP4',
  creator: 'NASA',
  chapters: [
    { title: 'The first images', seconds: 0, time: '0:00' },
    { title: 'More from Webb’s first look', seconds: 60, time: '1:00' },
  ],
} as const;

export function watchUrl(seconds = 0) {
  return `https://www.youtube.com/watch?v=${course.videoId}${seconds ? `&t=${seconds}s` : ''}`;
}
