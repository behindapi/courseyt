export interface Chapter {
  title: string;
  seconds: number;
}

export function isChapter(value: unknown): value is Chapter {
  if (!value || typeof value !== 'object') return false;
  const { title, seconds } = value as Partial<Chapter>;
  return typeof title === 'string' && Boolean(title.trim()) && typeof seconds === 'number' &&
    Number.isSafeInteger(seconds) && seconds >= 0;
}

export function parseChapterLine(line: string): Chapter | undefined {
  const match = line.trim().match(/^(\d+(?::\d{2}){1,2})\s+(.+)$/);
  if (!match) return;
  const parts = match[1].split(':').map(Number);
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  const title = match[2].replace(/^[-–—](?:\s+|$)/, '').trim();
  if (title && Number.isSafeInteger(seconds) && parts.slice(1).every((part) => part < 60)) return { title, seconds };
}

export function chaptersFromDescription(description = '', duration?: number) {
  const chapters: Chapter[] = [];
  for (const line of description.split(/\r?\n/)) {
    const chapter = parseChapterLine(line.replace(/^\s*(?:[-*•]\s+)?\[(\d+(?::\d{2}){1,2})\]/, '$1 ')
      .replace(/^\s*[-*•]\s+/, ''));
    if (!chapter || (duration !== undefined && chapter.seconds >= duration)) continue;
    if (!chapters.length ? chapter.seconds === 0 : chapter.seconds > chapters[chapters.length - 1].seconds) {
      chapters.push(chapter);
    }
  }
  return chapters.length >= 2 ? chapters : [];
}
