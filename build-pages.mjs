import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { getNews, getTrends } from './feeds.mjs';
import { getMarketQuotes } from './market-quotes.mjs';

const [news, trends, market] = await Promise.all([getNews(), getTrends(), getMarketQuotes()]);
if (!news.articles.length) throw new Error('No news available. Keep the previous deployment.');
if (news.failed.length) console.warn('Could not fetch:', news.failed.join(', '));
if (!trends) console.warn('Could not fetch X trends');
const snapshot = { ...news, trends, market, updatedAt: new Date().toISOString() };

const output = new URL('./dist/', import.meta.url);
await mkdir(output, { recursive: true });
let html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
const assets = await Promise.all(['app.js', 'style.css'].map(async file => {
  const body = await readFile(new URL(file, import.meta.url));
  const version = createHash('sha256').update(body).digest('hex').slice(0, 12);
  return { file, body, version };
}));
for (const { file, version } of assets) {
  html = html.replace(`"./${file}"`, `"./${file}?v=${version}"`);
}
await Promise.all([
  ...assets.map(({ file, body }) => writeFile(new URL(file, output), body)),
  writeFile(new URL('index.html', output), html),
  writeFile(new URL('news.json', output), JSON.stringify(snapshot)),
]);
