import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { getNews } from './feeds.mjs';

const news = await getNews();
if (!news.articles.length) throw new Error('No news available. Keep the previous deployment.');
if (news.failed.length) console.warn('Could not fetch:', news.failed.join(', '));
const snapshot = { ...news, updatedAt: new Date().toISOString() };

const output = new URL('./dist/', import.meta.url);
await mkdir(output, { recursive: true });
await Promise.all([
  ...['index.html', 'app.js', 'style.css'].map(file =>
    copyFile(new URL(file, import.meta.url), new URL(file, output))),
  writeFile(new URL('news.json', output), JSON.stringify(snapshot)),
]);
