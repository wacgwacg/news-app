import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';

import { getNews, getTrends, topics } from './feeds.mjs';
import { getMarketQuotes } from './market-quotes.mjs';
import { refreshSnapshot } from './live-refresh.mjs';

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
]);

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/api/refresh') {
      if (request.method !== 'POST') {
        response.writeHead(405, { Allow: 'POST' }).end();
        return;
      }
      const snapshot = await refreshSnapshot();
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      }).end(JSON.stringify(snapshot));
      return;
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end();
      return;
    }
    if (url.pathname === '/api/news' || url.pathname === '/news.json') {
      const requested = new Set(url.searchParams.getAll('topic'));
      const selected = topics.filter(topic => !requested.size || requested.has(topic));
      const [{ articles, failed }, trends, market] = await Promise.all([
        getNews(selected),
        url.pathname === '/news.json' ? getTrends() : null,
        url.pathname === '/news.json' ? getMarketQuotes() : null,
      ]);
      response.writeHead(!trends && !market?.some(quote => quote.value) && failed.length && failed.length === selected.length ? 502 : 200, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      }).end(JSON.stringify({ articles, failed, trends, market }));
      return;
    }
    const file = files.get(url.pathname);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    const body = await readFile(new URL(`./${file[0]}`, import.meta.url));
    response.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8` }).end(body);
  } catch {
    response.writeHead(500).end();
  }
});

const port = Number(process.env.NEWS_PORT || 8787);
server.listen(port, '0.0.0.0', () => {
  const activePort = server.address().port;
  console.log(`PC: http://localhost:${activePort}`);
  for (const entry of Object.values(networkInterfaces()).flat()) {
    if (entry.family === 'IPv4' && !entry.internal) console.log(`iPhone: http://${entry.address}:${activePort}`);
  }
});

