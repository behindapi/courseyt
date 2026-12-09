export const course = {
  path: '/courses/system-design/',
  cover: { src: '/images/system-design/course-cover.jpg', width: 612, height: 344 },
  title: 'System Design Foundations and Interview Practice',
  topic: 'Software engineering',
  description: 'Learn the building blocks of scalable systems, then apply them to a URL shortener, Kafka, and an end-to-end design.',
  playlistUrl: 'https://www.youtube.com/playlist?list=PLIZWEfpX7VMQ',
  lessons: [
    {
      slug: undefined,
      videoId: 'F2FmTdLtb_4',
      title: 'System Design Fundamentals',
      description: 'Learn how latency, throughput, and availability shape a design, then connect those trade-offs to networking, caching, and databases.',
      creator: 'freeCodeCamp.org',
      duration: 3218,
      chapters: [
        { title: 'Introduction', seconds: 0 },
        { title: 'Requirements and performance targets', seconds: 432 },
        { title: 'Networking basics', seconds: 880 },
        { title: 'Caching and content delivery', seconds: 1759 },
        { title: 'Scaling databases', seconds: 2885 },
      ],
    },
    {
      slug: 'scalable-systems',
      videoId: 'Vnm-ycSfJx4',
      title: 'Building Scalable Systems',
      description: 'Use a banking example to see how APIs, databases, caching, and load balancing work together as traffic and data grow.',
      creator: 'Telusko',
      duration: 18349,
      chapters: [
        { title: 'Course overview', seconds: 0 },
        { title: 'Designing a bank', seconds: 333 },
        { title: 'API fundamentals', seconds: 4105 },
        { title: 'How caches work', seconds: 8851 },
        { title: 'Distributed databases', seconds: 12025 },
      ],
    },
    {
      slug: 'design-a-url-shortener',
      videoId: 'iUU4O1sWtJA',
      title: 'Interview Walkthrough · Design a URL Shortener',
      description: 'Follow a Bitly design interview from requirements through short-link creation and redirects. Try outlining your own design before watching.',
      creator: 'Hello Interview',
      duration: 3570,
      chapters: [
        { title: 'Interview setup', seconds: 0 },
        { title: 'Scope and requirements', seconds: 215 },
        { title: 'API and data model', seconds: 828 },
        { title: 'High-level architecture', seconds: 1118 },
        { title: 'Design trade-offs', seconds: 1651 },
      ],
    },
    {
      slug: 'kafka-and-event-streaming',
      videoId: 'DU8o-OTeoCc',
      title: 'Kafka and Event Streaming',
      description: 'Explore how Kafka organizes event streams and how to reason about partitions, ordering, and consumer behavior in a design.',
      creator: 'Hello Interview',
      duration: 2611,
      chapters: [
        { title: 'Introduction', seconds: 0 },
        { title: 'An example use case', seconds: 113 },
        { title: 'How Kafka works', seconds: 489 },
        { title: 'When Kafka fits', seconds: 1121 },
        { title: 'Operational trade-offs', seconds: 1423 },
      ],
    },
    {
      slug: 'senior-system-design',
      videoId: 'soTfFFIQQ8U',
      title: 'Designing Systems as a Senior Engineer',
      description: 'Apply a five-step interview framework to real-world examples, including music streaming, booking, and messaging systems.',
      creator: 'freeCodeCamp.org',
      duration: 11808,
      chapters: [
        { title: 'Why system design matters', seconds: 0 },
        { title: 'A five-step design framework', seconds: 554 },
        { title: 'Requirements and capacity', seconds: 1435 },
        { title: 'Scaling architecture and data', seconds: 5684 },
        { title: 'Designing for failure', seconds: 10673 },
      ],
    },
  ],
} as const;

export type Lesson = (typeof course.lessons)[number];

export function lessonPath(lesson: Lesson) {
  return lesson.slug ? `${course.path}${lesson.slug}/` : course.path;
}

export function watchUrl(videoId: string) {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function posterUrl(lesson: Lesson) {
  return `/images/system-design/${lesson.videoId}.webp`;
}

export function formatDuration(seconds: number) {
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  const hours = Math.floor(seconds / 3600);
  if (hours) parts.unshift(hours);
  return parts.map((part, index) => index ? String(part).padStart(2, '0') : String(part)).join(':');
}
