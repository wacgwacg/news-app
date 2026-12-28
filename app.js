const labels = {
  domestic: '国内', world: '国際', business: '経済', sports: 'スポーツ',
  entertainment: 'エンタメ', it: 'IT', science: '科学', local: '地域',
};
const storageKey = 'my-news-preferences-v1';
const snapshotKey = 'my-news-live-snapshot-v1';
const settings = document.querySelector('#settings');
const settingsButton = document.querySelector('#open-settings');
const pullStatus = document.querySelector('#pull-status');
const refreshEndpoint = document.querySelector('meta[name="refresh-endpoint"]').content;
const feed = document.querySelector('#feed');
const feedTabs = document.querySelector('#feed-tabs');
const statusText = document.querySelector('#status');
const articleList = document.querySelector('#articles');
const market = document.querySelector('#market');
const marketList = document.querySelector('#market-quotes');
const includeInput = document.querySelector('#include');
const excludeInput = document.querySelector('#exclude');
const topics = document.querySelector('#topics');
let preferences = { topics: [], include: '', exclude: '', hidden: [] };
let articles = [];
let searchableArticles = [];
let pending;
let failed = [];
let updatedAt = '';
let snapshot;
let trends = null;
let storageError = false;
let activeTopic = '';
let feedReady = false;
const tabScrollPositions = new Map();

try {
  const saved = JSON.parse(localStorage.getItem(storageKey));
  if (saved) preferences = saved;
} catch {
  storageError = true;
}

for (const [id, name] of Object.entries(labels)) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.value = id;
  input.checked = preferences.topics.includes(id);
  label.append(input, name);
  topics.append(label);
}
includeInput.value = preferences.include;
excludeInput.value = preferences.exclude;

for (const [topic, name] of [['', '主要'], ['x-trends', 'Xトレンド'], ...Object.entries(labels)]) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = name;
  button.setAttribute('aria-controls', 'articles');
  button.setAttribute('aria-pressed', String(topic === activeTopic));
  button.addEventListener('click', () => {
    if (topic === activeTopic) return;
    const scroll = Math.max(0, window.scrollY);
    const feedTop = feed.getBoundingClientRect().top + window.scrollY;
    tabScrollPositions.set(activeTopic, Math.max(0, scroll - feedTop));
    feedTabs.querySelector('[aria-pressed="true"]').setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    activeTopic = topic;
    if (feedReady) render();
    else if (!pending) load();
    const savedPosition = tabScrollPositions.get(topic);
    window.scrollTo(0, savedPosition ? feedTop + savedPosition : Math.min(scroll, feedTop));
  });
  feedTabs.append(button);
}
feedTabs.hidden = false;

const normalize = value => value.normalize('NFKC').toLowerCase();
const keywords = value => normalize(value).split(/[、,\n]/).map(word => word.trim()).filter(Boolean);
const hasPreferences = () => preferences.topics.length || keywords(preferences.include).length;

function showSettings(show) {
  settings.hidden = !show;
  settingsButton.setAttribute('aria-expanded', String(show));
}

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
    storageError = false;
  } catch {
    storageError = true;
  }
}

function setStatus(message) {
  const storage = storageError ? ' このブラウザでは設定を保存できません。' : '';
  statusText.textContent = message + storage;
}

function formatTimestamp(value) {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) ? new Intl.DateTimeFormat('ja-JP', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo',
  }).format(date) : '';
}

function renderMarket(quotes) {
  if (!quotes?.length) return;
  const items = quotes.map(quote => {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = quote.url;
    const name = document.createElement('span');
    name.className = 'market-name';
    name.textContent = quote.name;
    const value = document.createElement('strong');
    value.className = 'market-value';
    value.textContent = quote.value || '—';
    const change = document.createElement('span');
    change.className = 'market-change';
    if (Number.isFinite(quote.change)) {
      const format = (number, digits) => new Intl.NumberFormat('ja-JP', {
        signDisplay: 'exceptZero', minimumFractionDigits: digits, maximumFractionDigits: digits,
      }).format(number);
      const amount = document.createElement('span');
      amount.textContent = format(quote.change, quote.name === 'USD/JPY' ? 4 : 2);
      change.append(amount);
      if (Number.isFinite(quote.changePercent)) {
        const percent = document.createElement('span');
        percent.textContent = format(quote.changePercent, 2) + '%';
        change.append(percent);
      }
      if (quote.change > 0) change.classList.add('market-up');
      if (quote.change < 0) change.classList.add('market-down');
      change.setAttribute('aria-label', '前日比 ' + [...change.children].map(part => part.textContent).join('、'));
    }
    const time = document.createElement('span');
    time.className = 'market-time';
    time.textContent = quote.value ? [quote.updateDate, quote.stale && '前回の値'].filter(Boolean).join(' · ') : '取得できません';
    link.append(name, value, change, time);
    item.append(link);
    return item;
  });
  marketList.replaceChildren(...items);
  market.hidden = false;
}

function relatedNews(title, exclude, hidden) {
  const details = document.createElement('details');
  details.className = 'related-news';
  const summary = document.createElement('summary');
  summary.textContent = '関連記事を探す';
  details.append(summary);
  details.addEventListener('toggle', () => {
    if (!details.open) return;
    const term = normalize(title).replace(/^#/, '').trim();
    const matches = searchableArticles.filter(article => {
      const text = normalize(article.title + '\n' + article.summary);
      return term && text.includes(term) && !hidden.has(article.url) && !exclude.some(word => text.includes(word));
    }).slice(0, 6);
    const results = document.createElement(matches.length ? 'ul' : 'p');
    if (!matches.length) results.textContent = '取得済みのニュースに一致する記事がありません。';
    for (const article of matches) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = article.url;
      link.textContent = article.title;
      item.append(link);
      results.append(item);
    }
    const search = document.createElement('a');
    const query = new URLSearchParams({ q: title.replace(/^#/, ''), hl: 'ja', gl: 'JP', ceid: 'JP:ja' });
    search.href = 'https://news.google.com/search?' + query;
    search.textContent = 'Google ニュースでさらに探す';
    details.append(results, search);
  }, { once: true });
  return details;
}

function groupNews(entries) {
  const personnelChange = /辞任|辞表|更迭|後任|罷免|退任/;
  const officePattern = /文部科学|文科|厚生労働|厚労|財務|外務|防衛|経済産業|経産|総務|農林水産|農水|国土交通|国交|法務|環境/;
  const officeNames = { 文部科学: '文科', 厚生労働: '厚労', 経済産業: '経産', 農林水産: '農水', 国土交通: '国交' };
  const titledPerson = new RegExp(`([\\p{Script=Han}]{1,4}?)(${officePattern.source})(?:大臣|相)`, 'gu');
  const personOffices = new Map();
  const titles = entries.map(article => normalize(article.title).replace(/\s*\([^()]*\)$/, ''));
  for (const title of titles) {
    if (!personnelChange.test(title)) continue;
    for (const [, name, office] of title.matchAll(titledPerson)) {
      const key = officeNames[office] || office;
      const offices = personOffices.get(name) || new Set();
      offices.add(key);
      personOffices.set(name, offices);
    }
  }

  const groups = [];
  for (const [index, title] of titles.entries()) {
    let event = '';
    if (personnelChange.test(title)) {
      const office = title.match(officePattern)?.[0];
      const name = title.match(/([\p{Script=Han}]{1,4}?)(?:大臣|氏)/u)?.[1];
      const knownOffices = personOffices.get(name);
      event = office ? officeNames[office] || office : knownOffices?.size === 1 ? [...knownOffices][0] : '';
    }
    const chars = [...title.replace(/[\p{P}\s]/gu, '')];
    const pairs = new Set(chars.slice(1).map((char, index) => chars[index] + char));
    const match = groups.find(group => {
      if (event && group.event === event) return true;
      const overlap = [...pairs].filter(pair => group.pairs.has(pair)).length;
      return overlap >= 7 && 2 * overlap / (pairs.size + group.pairs.size) >= 0.6;
    });
    if (match) match.alternatives.push(entries[index]);
    else groups.push({ article: entries[index], event, pairs, alternatives: [] });
  }
  return groups;
}

function otherReports(alternatives) {
  const details = document.createElement('details');
  details.className = 'related-news';
  const summary = document.createElement('summary');
  summary.textContent = `同じ話題の記事 ${alternatives.length}件`;
  const list = document.createElement('ul');
  for (const alternative of alternatives) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = alternative.url;
    link.textContent = alternative.title;
    item.append(link);
    list.append(item);
  }
  details.append(summary, list);
  return details;
}

function render() {
  articleList.replaceChildren();
  const isTrends = activeTopic === 'x-trends';
  if (isTrends && !trends) {
    setStatus('Xトレンドを取得できませんでした。画面の上端から下に引いて再試行できます。');
    return;
  }
  if (!isTrends && !hasPreferences()) {
    setStatus('読みたいジャンルかキーワードを設定すると、記事が表示されます。');
    return;
  }
  if (!isTrends && activeTopic && preferences.topics.length && !preferences.topics.includes(activeTopic)) {
    setStatus(`「${labels[activeTopic]}」を読むには「好みを設定」でこのジャンルを選んでください。`);
    return;
  }
  if (activeTopic && failed.includes(activeTopic)) {
    setStatus(`「${labels[activeTopic]}」の記事を取得できませんでした。`);
    return;
  }
  if (!isTrends && failed.length === (preferences.topics.length || Object.keys(labels).length)) {
    setStatus('ニュースを取得できませんでした。画面の上端から下に引いて再試行できます。');
    return;
  }
  const include = keywords(preferences.include);
  const exclude = keywords(preferences.exclude);
  const hidden = new Set(preferences.hidden);
  const entries = isTrends ? trends.items.map(title => ({
    topic: 'x-trends', title, url: 'https://search.yahoo.co.jp/realtime/search?p=' + encodeURIComponent(title), summary: '',
  })) : articles;
  const visible = entries.filter(article => {
    if (activeTopic && article.topic !== activeTopic) return false;
    if (hidden.has(article.url)) return false;
    if (!isTrends) {
      const content = normalize(article.title + '\n' + article.summary);
      if (exclude.some(word => content.includes(word))) return false;
      if (include.length && !include.some(word => content.includes(word))) return false;
    }
    hidden.add(article.url);
    return true;
  });
  const groups = isTrends ? visible.map(article => ({ article, alternatives: [] })) : groupNews(visible);
  for (const { article, alternatives } of groups) {
    const card = document.createElement('article');
    if (!isTrends) {
      const meta = document.createElement('p');
      meta.className = 'meta';
      const date = new Date(article.date);
      const published = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' });
      meta.textContent = [labels[article.topic], 'Yahoo!ニュース', published].filter(Boolean).join(' · ');
      card.append(meta);
    }
    const heading = document.createElement('h3');
    const link = document.createElement('a');
    link.href = article.url;
    link.textContent = article.title;
    heading.append(link);
    const hide = document.createElement('button');
    hide.type = 'button';
    hide.textContent = isTrends ? 'この話題を非表示' : 'この記事を非表示';
    hide.setAttribute('aria-label', article.title + 'を非表示');
    hide.addEventListener('click', () => {
      preferences.hidden.push(article.url);
      save();
      render();
      (articleList.querySelector('button') || feedTabs.querySelector('[aria-pressed="true"]')).focus();
    });
    card.append(heading, hide);
    if (isTrends) card.append(relatedNews(article.title, exclude, hidden));
    if (alternatives.length) card.append(otherReports(alternatives));
    articleList.append(card);
  }
  const count = groups.length;
  if (isTrends) {
    const message = count ? `${count}件の話題` : '表示する話題はありません。';
    const timestamp = formatTimestamp(trends.updatedAt);
    setStatus(message + ' · 出典 Yahoo!リアルタイム検索' + (timestamp ? ` · ${timestamp}時点` : ''));
    return;
  }
  const message = count ? `${count}件の見出し` : '条件に合う記事はありません。';
  const timestamp = updatedAt ? ` · 最終取得 ${updatedAt}` : '';
  setStatus(message + timestamp + (!activeTopic && failed.length ? ` 一部のジャンルを取得できませんでした（${failed.map(id => labels[id]).join('、')}）。` : ''));
}

function showSnapshot(result) {
  snapshot = result;
  renderMarket(result.market);
  searchableArticles = [...result.articles].sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  updatedAt = formatTimestamp(result.updatedAt);
  trends = result.trends;
  feedReady = true;
  showFilteredNews();
}

function showFilteredNews() {
  const selected = new Set(preferences.topics);
  const matchesTopic = topic => !selected.size || selected.has(topic);
  articles = searchableArticles.filter(article => matchesTopic(article.topic));
  failed = snapshot.failed.filter(matchesTopic);
  render();
}

async function load(mode = 'initial') {
  if (pending) return;
  const controller = new AbortController();
  pending = controller;
  const refresh = mode === 'manual';
  setStatus(refresh ? 'ニュースとファイナンス情報を更新しています…' : 'データを取得しています…');
  try {
    const response = await fetch(refresh ? refreshEndpoint : './news.json', {
      method: refresh ? 'POST' : 'GET', signal: controller.signal, cache: 'no-cache',
    });
    if (!response.ok) throw new Error('Feed unavailable');
    const result = await response.json();
    if (!Array.isArray(result.articles) || !Array.isArray(result.failed)) throw new Error('Invalid update');
    if (snapshot && !refresh && Date.parse(result.updatedAt) <= Date.parse(snapshot.updatedAt)) {
      render();
      return;
    }
    if (refresh) {
      result.market = result.market?.map(quote => {
        const previous = snapshot?.market?.find(entry => entry.url === quote.url && entry.value);
        return !quote.value && previous ? { ...previous, stale: true } : quote;
      });
      try { localStorage.setItem(snapshotKey, JSON.stringify(result)); } catch { /* Display the response even if storage is full. */ }
    }
    showSnapshot(result);
  } catch {
    setStatus('データを取得できませんでした。画面の上端から下に引いて再試行できます。');
  } finally {
    pending = undefined;
  }
}

settingsButton.addEventListener('click', () => showSettings(settings.hidden));

let pull = null;
function endPull() {
  const ready = pull?.ready;
  pull = null;
  pullStatus.hidden = true;
  return ready;
}

window.addEventListener('touchstart', event => {
  endPull();
  if (window.scrollY > 0 || event.touches.length !== 1 || pending) return;
  if (event.target.closest('input, textarea, select')) return;
  const touch = event.touches[0];
  pull = { x: touch.clientX, y: touch.clientY, ready: false };
}, { passive: true });

window.addEventListener('touchmove', event => {
  if (!pull) return;
  const touch = event.touches[0];
  const dy = touch.clientY - pull.y;
  const dx = Math.abs(touch.clientX - pull.x);
  if (event.touches.length !== 1 || window.scrollY > 0 || dy < -10 || (dx > 12 && dx > dy)) {
    endPull();
    return;
  }
  if (dy > 12 && event.cancelable) event.preventDefault();
  pull.ready = dy >= 65;
  pullStatus.hidden = !pull.ready;
}, { passive: false });

window.addEventListener('touchend', () => {
  if (endPull()) load('manual');
}, { passive: true });
window.addEventListener('touchcancel', endPull, { passive: true });

document.querySelector('#preferences').addEventListener('submit', event => {
  event.preventDefault();
  preferences.topics = Array.from(topics.querySelectorAll(':checked'), input => input.value);
  preferences.include = includeInput.value;
  preferences.exclude = excludeInput.value;
  save();
  showSettings(!hasPreferences());
  if (hasPreferences()) settingsButton.focus();
  if (feedReady) showFilteredNews();
  else load();
});

showSettings(!hasPreferences());
try {
  const saved = JSON.parse(localStorage.getItem(snapshotKey));
  if (Date.parse(saved?.updatedAt) && Array.isArray(saved.articles) && Array.isArray(saved.failed)) showSnapshot(saved);
} catch { /* The published snapshot remains available if local storage is unavailable. */ }
if (!feedReady) load();
