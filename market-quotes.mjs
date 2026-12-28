const quoteOrigin = 'https://finance.yahoo.co.jp';
const instruments = [
  ['日経平均', '998407.O', '^N225'],
  ['TOPIX', '998405.T'],
  ['USD/JPY', 'USDJPY=X', 'USDJPY=X'],
  ['S&P 500', '^GSPC', '^GSPC'],
];

function optionalNumber(value) {
  if (typeof value !== 'string' || !/^[+-]?\d[\d,]*(?:\.\d+)?$/.test(value)) return undefined;
  return Number(value.replaceAll(',', ''));
}

async function fetchQuotePage(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error(`Quote page HTTP ${response.status}`);
  return response.text();
}

async function readQuote(symbol, url) {
  const html = await fetchQuotePage(symbol === 'USDJPY=X' ? `${url}/history` : url);
  // Decode the page's serialized data as JSON without executing its scripts.
  const chunks = html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g);
  const payload = Array.from(chunks, match => JSON.parse(match[1])).join('');
  for (const match of payload.matchAll(/"priceBoard":\{"code":"([^"]+)"[^{}]*"price":(\{[^{}]*\})/g)) {
    if (match[1] !== symbol) continue;
    const { value, updateDate, delayMinutes, changePrice, changePriceRate } = JSON.parse(match[2]);
    if (typeof value === 'string' && /^\d[\d,]*(?:\.\d+)?$/.test(value)) {
      if (symbol === 'USDJPY=X' && changePrice === undefined) {
        const session = new Intl.DateTimeFormat('ja-JP', {
          year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Tokyo',
        }).format(new Date());
        const table = payload.match(/"historyTable":\{"items":(\[[^\]]*\])/);
        const rows = table ? JSON.parse(table[1]) : [];
        const dated = updateDate?.match(/^(\d{1,2})\/(\d{1,2})$/);
        const monthDay = dated ? `${dated[1].padStart(2, '0')}/${dated[2].padStart(2, '0')}` : session.slice(5);
        const year = Number(session.slice(0, 4)) - Number(monthDay > session.slice(5));
        const quoteDate = `${year}/${monthDay}`;
        const previous = optionalNumber(rows.find(row => row.date < quoteDate)?.closePrice);
        if (previous > 0) {
          const change = optionalNumber(value) - previous;
          return { value, updateDate, change, changePercent: change / previous * 100 };
        }
      }
      return { value, updateDate, delayMinutes, change: optionalNumber(changePrice), changePercent: optionalNumber(changePriceRate) };
    }
  }
  throw new Error('Quote value unavailable');
}

async function readBackupQuote(symbol, chartSymbol) {
  if (!chartSymbol) {
    const html = await fetchQuotePage(`${quoteOrigin}/stocks`);
    const quote = [...html.matchAll(/\{"indexCode":"([^"]+)","name":"[^"]+"[^{}]*?"price":"([\d,.]+)","priceChange":"([^"]*)","priceChangeRate":"([^"]*)"/g)]
      .find(match => match[1] === symbol);
    if (!quote) throw new Error('Index summary value unavailable');
    return { value: quote[2], change: optionalNumber(quote[3]), changePercent: optionalNumber(quote[4]) };
  }
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(chartSymbol)}?range=1d&interval=5m`;
  const chart = JSON.parse(await fetchQuotePage(url)).chart?.result?.[0]?.meta;
  const matchesSymbol = chart?.symbol === chartSymbol || (chartSymbol === 'USDJPY=X' && chart?.symbol === 'JPY=X');
  if (!matchesSymbol || !Number.isFinite(chart.regularMarketPrice) || !Number.isFinite(chart.regularMarketTime)) {
    throw new Error('Yahoo Finance chart value unavailable');
  }
  const digits = symbol === 'USDJPY=X' ? 4 : 2;
  const previous = chart.previousClose ?? chart.chartPreviousClose;
  const change = Number.isFinite(previous) && previous > 0 ? chart.regularMarketPrice - previous : undefined;
  return {
    value: new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
      .format(chart.regularMarketPrice),
    updateDate: new Intl.DateTimeFormat('ja-JP', {
      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo',
    }).format(chart.regularMarketTime * 1000),
    change,
    changePercent: change === undefined ? undefined : change / previous * 100,
  };
}

export async function getMarketQuotes() {
  return Promise.all(instruments.map(async ([name, symbol, chartSymbol]) => {
    const url = `${quoteOrigin}/quote/${encodeURIComponent(symbol)}`;
    try {
      const quote = symbol === 'USDJPY=X' ? await readBackupQuote(symbol, chartSymbol) : await readQuote(symbol, url);
      return { name, url, ...quote };
    } catch (error) {
      console.warn(`Primary quote ${symbol}: ${error.message}`);
    }
    try {
      const quote = symbol === 'USDJPY=X' ? await readQuote(symbol, url) : await readBackupQuote(symbol, chartSymbol);
      return { name, url, ...quote };
    } catch (error) {
      console.warn(`Backup quote ${symbol}: ${error.message}`);
      return { name, url, value: null };
    }
  }));
}
