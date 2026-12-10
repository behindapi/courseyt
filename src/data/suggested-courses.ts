import { course } from './course';

export const builtInPlaylistId = new URL(course.playlistUrl).searchParams.get('list')!;

export const suggestedCourses = [
  {
    playlistId: 'PLQEaRBV9gAFvzp6XhcNFpk1WdOcyVo9qT',
    title: 'System Design Full Course',
    cover: '/images/suggested-courses/system-design-full.webp',
  },
  {
    playlistId: 'PLM5baECqolo6kvjPXCFr1b-V6Z2XCmU08',
    title: 'Don’t Call Yourself Developer, if you don’t know these',
    cover: '/images/suggested-courses/developer-fundamentals.webp',
  },
  {
    playlistId: 'PLui3EUkuMTPgZcV0QhQrOcwMPcBCcd_Q1',
    title: 'Backend from first principles',
    cover: '/images/suggested-courses/backend-first-principles.webp',
  },
  {
    playlistId: 'PLKnIA16_RmvbAlyx4_rdtR66B7EHX5k3z',
    title: 'CampusX Data Science Mentorship Program 2022–23',
    cover: '/images/suggested-courses/data-science-mentorship.webp',
  },
  {
    playlistId: 'PLKnIA16_RmvaYH3poI0oJvbDF4zEvpq8W',
    title: 'Agentic Coding using Claude Code',
    cover: '/images/suggested-courses/agentic-coding.webp',
  },
  {
    playlistId: 'PLTCrU9sGyburBw9wNOHebv9SjlE4Elv5a',
    title: 'System Design Primer Course',
    cover: '/images/suggested-courses/system-design-primer.webp',
  },
  {
    playlistId: 'PLUhY5ME1VdItcTMnzYakPdYJWorU6IdKk',
    title: 'GenAI with Python & LangChain',
    cover: '/images/suggested-courses/genai-python.webp',
  },
  {
    playlistId: 'PLM5baECqolo5yKz8wxTlzuQW1_-PNH5qZ',
    title: 'Backend – instaFinds',
    cover: '/images/suggested-courses/backend-instafinds.webp',
  },
  {
    playlistId: builtInPlaylistId,
    title: course.title,
    cover: course.cover.src,
  },
];
