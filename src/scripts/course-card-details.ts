import { readCachedCourseMetadata } from './course-metadata';
import type { ImportedCourse } from './imported-courses';

const topics: [string, RegExp][] = [
  ['Generative AI', /\b(?:generative ai|genai|llms?|large language models?|rag|prompt engineering)\b/i],
  ['Machine Learning', /\b(?:machine learning|deep learning|neural networks?|artificial intelligence)\b/i],
  ['Software Engineering', /\b(?:system design|distributed systems?|microservices|software (?:architecture|engineering)|scalable systems?)\b/i],
  ['Web Development', /\b(?:web development|javascript|typescript|react|frontend|front.end|node\.js|next\.js)\b/i],
  ['Data and Analytics', /\b(?:data science|data analysis|data engineering|sql|analytics|databases?)\b/i],
  ['Cloud and DevOps', /\b(?:devops|kubernetes|docker|aws|cloud computing|terraform)\b/i],
  ['Programming', /\b(?:programming|python|java|coding|algorithms?|data structures?)\b/i],
  ['Mathematics', /\b(?:calculus|algebra|mathematics|geometry|statistics)\b/i],
];

function shorten(text: string, limit: number) {
  if (text.length <= limit) return text;
  const lastSpace = text.lastIndexOf(' ', limit - 1);
  return text.slice(0, lastSpace >= limit / 2 ? lastSpace : limit - 1).trimEnd() + '…';
}

function descriptionExcerpt(description?: string) {
  const line = description?.split(/\r?\n/).map((item) => item.trim()).find((item) =>
    item.length >= 35 && !/^(?:https?:\/\/|www\.|[#@]|\d{1,3}:\d{2}\b|(?:subscribe|follow|join|check out|support|sponsor|download|use code)\b)/i.test(item));
  if (!line) return;
  const clean = line.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
  if (clean.length >= 35) return shorten(clean, 180);
}

export function importedCardDetails(course: ImportedCourse) {
  const cached = readCachedCourseMetadata(course.id);
  const playlist = course.kind === 'playlist' ? cached.playlist : undefined;
  const videos = course.videos?.map((video) => {
    const details = cached.videos.get(video.videoId);
    return {
      title: video.title ?? details?.title,
      duration: video.duration ?? details?.duration,
      description: details?.description,
    };
  });
  const titles = [...new Set(videos?.flatMap(({ title }) => title ? [title] : []))];
  const sourceTitle = playlist?.title;
  const courseTopic = topics.find(([, pattern]) => pattern.test(course.title) || Boolean(sourceTitle && pattern.test(sourceTitle)));
  const videoTopic = topics.map(([label, pattern]) => ({
    label, count: titles.filter((title) => pattern.test(title)).length,
  })).sort((a, b) => b.count - a.count)[0];
  const description = descriptionExcerpt(playlist?.description) ??
    (videos?.length === 1 ? descriptionExcerpt(videos[0].description) : undefined);
  const descriptionTopic = description && topics.find(([, pattern]) => pattern.test(description));
  const topic = courseTopic?.[0] || (videoTopic.count ? videoTopic.label : undefined) ||
    (descriptionTopic ? descriptionTopic[0] : 'Imported course');
  const sourceLabel = sourceTitle && sourceTitle.toLowerCase() !== course.title.toLowerCase() ? shorten(sourceTitle, 155) : undefined;
  const distinctTitles = titles.filter((title) => title.toLowerCase() !== course.title.toLowerCase());
  const lessonSummary = distinctTitles.length && `Lessons include ${distinctTitles.slice(0, 2).map((title) => shorten(title, 75)).join(' · ')}`;
  const summary = description || lessonSummary || sourceLabel || '';

  if (!videos) return { topic, summary, meta: 'Playlist details pending' };
  const count = `${videos.length} ${videos.length === 1 ? 'lesson' : 'lessons'}`;
  if (!videos.length || videos.some(({ duration }) => !duration)) return { topic, summary, meta: count };
  const seconds = videos.reduce((total, video) => total + (video.duration ?? 0), 0);
  const minutes = Math.max(1, Math.round(seconds / 60));
  const runtime = [minutes >= 60 && `${Math.floor(minutes / 60)} hr`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(' ');
  return { topic, summary, meta: `${count} · About ${runtime}` };
}
