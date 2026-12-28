export const topics = ['domestic', 'world', 'business', 'entertainment', 'sports', 'it', 'science', 'local'];
const cache = new Map();
function decode(value = '') {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, key) => {
      if (key.startsWith('#')) {
        const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
      }
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[key.toLowerCase()];
    }).trim();
}

async function readFeed(topic, fresh) {
  const saved = cache.get(topic);
  if (!fresh && saved && Date.now() - saved.time < 300_000) return saved.articles;
  const response = await fetch(`https://news.yahoo.co.jp/rss/categories/${topic}.xml`, {
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) throw new Error(`RSS ${response.status}`);
  const xml = await response.text();
  if (!/<rss[\s>]/i.test(xml)) throw new Error('Invalid RSS');
  const articles = [];
  for (const item of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const field = name => decode(item[1].match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'))?.[1]);
    const title = field('title');
    const url = field('link');
    const summary = field('description').replace(/<[^>]*>/g, ' ').trim();
    if (title && /^https:\/\//i.test(url)) articles.push({ title, url, summary, topic, date: field('pubDate') });
  }
  cache.set(topic, { time: Date.now(), articles });
  return articles;
}

export async function getNews(selected = topics, { fresh = false } = {}) {
  const feeds = await Promise.allSettled(selected.map(topic => readFeed(topic, fresh)));
  return {
    articles: feeds.flatMap(feed => feed.status === 'fulfilled' ? feed.value : []),
    failed: selected.filter((_, index) => feeds[index].status === 'rejected'),
  };
}

export async function getTrends() {
  try {
    const response = await fetch('https://search.yahoo.co.jp/realtime', {
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error('Trend source unavailable');
    const html = await response.text();
    const pageData = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!pageData) throw new Error('Trend list unavailable');
    const { buzzTimestamp, items: ranking } = JSON.parse(pageData[1]).props.pageProps.pageData.buzzTrend;
    const updatedAt = new Date(buzzTimestamp * 1000).toISOString();
    const items = [...new Set(ranking.map(item => item.query).filter(title => typeof title === 'string' && title.trim()))];
    if (!items.length) throw new Error('Trend list empty');
    return { updatedAt, items };
  } catch {
    return null;
  }
}
