const quoteOrigin = 'https://finance.yahoo.co.jp';
const instruments = [
  ['日経平均', '998407.O'],
  ['TOPIX', '998405.T'],
  ['USD/JPY', 'USDJPY=X'],
  ['S&P 500', '^GSPC'],
];

async function readQuote(symbol, url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error('Quote page unavailable');
  const html = await response.text();
  // Decode the page's serialized data as JSON without executing its scripts.
  const chunks = html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g);
  const payload = Array.from(chunks, match => JSON.parse(match[1])).join('');
  for (const match of payload.matchAll(/"priceBoard":\{"code":"([^"]+)"[^{}]*"price":(\{[^{}]*\})/g)) {
    if (match[1] !== symbol) continue;
    const { value, updateDate, delayMinutes } = JSON.parse(match[2]);
    if (typeof value === 'string' && /^\d[\d,]*(?:\.\d+)?$/.test(value)) {
      return { value, updateDate, delayMinutes };
    }
  }
  throw new Error('Quote value unavailable');
}

export async function getMarketQuotes() {
  return Promise.all(instruments.map(async ([name, symbol]) => {
    const url = `${quoteOrigin}/quote/${encodeURIComponent(symbol)}`;
    try {
      return { name, url, ...await readQuote(symbol, url) };
    } catch {
      console.warn(`Could not fetch market quote: ${symbol}`);
      return { name, url, value: null };
    }
  }));
}
