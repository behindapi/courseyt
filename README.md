# courseyt

Turn YouTube videos and playlists into courses and track your progress in your browser.

## Features

- Import a public YouTube playlist or a list of video links, or add a suggested course.
- Jump to chapters, mark videos complete, and resume where you left off.
- Organize courses and keep separate libraries and progress in local profiles.
- Export and restore a profile’s library and progress with a JSON backup.

## Tech stack

- Astro, TypeScript, and CSS, with Node.js and npm for local development.
- YouTube IFrame Player API for playback and YouTube Data API v3 for search and metadata.
- `localStorage` for profiles, courses, and progress, and IndexedDB for cover images.

## Run locally

Use Node.js 22.23.4 or later and npm 9.6.5 or later.

```sh
git clone https://github.com/behindapi/courseyt.git
cd courseyt
npm ci
npm run dev
```

Open `http://localhost:4321`.

Search and automatic titles and runtimes require a YouTube Data API v3 key. To enable them, add `YOUTUBE_API_KEY=your_key_here` to a `.env` file in the project root and restart the dev server. Manual imports, embedded playback, and progress tracking work without a key.

## Contributing

1. Fork the repository and create a branch for your change.
2. Try your change locally, then run `npm run check` and `npm run build`.
3. Open a pull request describing what changed and how you verified it.

[MIT License](LICENSE)
