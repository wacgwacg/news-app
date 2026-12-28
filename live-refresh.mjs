import { getNews, getTrends } from './feeds.mjs';
import { getMarketQuotes } from './market-quotes.mjs';

const allowedOrigin = 'https://wacgwacg.github.io';

export async function refreshSnapshot() {
  const [news, trends, market] = await Promise.all([getNews(undefined, { fresh: true }), getTrends(), getMarketQuotes()]);
  if (!news.articles.length && !market.some(quote => quote.value) && !trends) {
    throw new Error('No source data available');
  }
  return { ...news, trends, market, updatedAt: new Date().toISOString() };
}

export default {
  async fetch(request) {
    if (new URL(request.url).pathname !== '/api/refresh') return new Response(null, { status: 404 });
    if (request.headers.get('Origin') !== allowedOrigin) return new Response(null, { status: 403 });
    const headers = {
      'Access-Control-Allow-Origin': allowedOrigin,
      'Cache-Control': 'no-store',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: {
        ...headers, 'Access-Control-Allow-Methods': 'POST',
      } });
    }
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...headers, Allow: 'POST' } });
    try {
      return Response.json(await refreshSnapshot(), { headers });
    } catch {
      return Response.json({ error: 'Source data unavailable' }, { status: 503, headers });
    }
  },
};
