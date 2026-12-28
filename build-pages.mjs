import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { getNews, getTrends } from './feeds.mjs';
import { getMarketQuotes } from './market-quotes.mjs';

async function readPublishedSnapshot() {
  const response = await fetch(process.env.PUBLISHED_NEWS_URL, {
    cache: 'no-store', signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(`Published snapshot HTTP ${response.status}`);
  const snapshot = await response.json();
  if (!Array.isArray(snapshot.articles) || !Date.parse(snapshot.updatedAt)) {
    throw new Error('Invalid published snapshot');
  }
  return snapshot;
}

async function collectSnapshot() {
  const [news, trends, market] = await Promise.all([getNews(), getTrends(), getMarketQuotes()]);
  if (!news.articles.length) throw new Error('No news available. Keep the previous deployment.');
  if (news.failed.length) console.warn('Could not fetch:', news.failed.join(', '));
  if (!trends) console.warn('Could not fetch X trends');
  if (market.some(quote => !quote.value) && process.env.PUBLISHED_NEWS_URL) {
    try {
      const previous = await readPublishedSnapshot();
      for (const [index, quote] of market.entries()) {
        if (quote.value) continue;
        const saved = previous.market?.find(item => item.url === quote.url && item.value);
        if (saved) market[index] = { ...saved, stale: true };
      }
    } catch (error) {
      console.warn(`Could not load previously published quotes: ${error.message}`);
    }
  }
  return { ...news, trends, market, updatedAt: new Date().toISOString() };
}

const snapshot = process.argv.includes('--reuse-published') ? await readPublishedSnapshot() : await collectSnapshot();

const output = new URL('./dist/', import.meta.url);
await mkdir(output, { recursive: true });
let html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
if (process.env.REFRESH_ENDPOINT) {
  const endpoint = new URL(process.env.REFRESH_ENDPOINT);
  if (endpoint.protocol !== 'https:' || !/^[a-z0-9.-]+$/i.test(endpoint.hostname) || endpoint.pathname !== '/api/refresh') {
    throw new Error('Invalid hosted refresh endpoint');
  }
  html = html.replace('content="./api/refresh"', `content="${endpoint.origin}/api/refresh"`);
}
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
