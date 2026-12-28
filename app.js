const labels = {
  domestic: '国内', world: '国際', business: '経済', sports: 'スポーツ',
  entertainment: 'エンタメ', it: 'IT', science: '科学', local: '地域',
};
const storageKey = 'my-news-preferences-v1';
const settings = document.querySelector('#settings');
const settingsButton = document.querySelector('#open-settings');
const refreshButton = document.querySelector('#refresh');
const feedTabs = document.querySelector('#feed-tabs');
const statusText = document.querySelector('#status');
const articleList = document.querySelector('#articles');
const includeInput = document.querySelector('#include');
const excludeInput = document.querySelector('#exclude');
const topics = document.querySelector('#topics');
let preferences = { topics: [], include: '', exclude: '', hidden: [] };
let articles = [];
let pending;
let failed = [];
let updatedAt = '';
let storageError = false;
let activeTopic = '';
let feedReady = false;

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

for (const [topic, name] of [['', '主要'], ...Object.entries(labels)]) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = name;
  button.setAttribute('aria-controls', 'articles');
  button.setAttribute('aria-pressed', String(topic === activeTopic));
  button.addEventListener('click', () => {
    feedTabs.querySelector('[aria-pressed="true"]').setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    activeTopic = topic;
    if (feedReady) render();
  });
  feedTabs.append(button);
}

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
  statusText.textContent = storageError ? message + ' このブラウザでは設定を保存できません。' : message;
}

function render() {
  articleList.replaceChildren();
  if (activeTopic && preferences.topics.length && !preferences.topics.includes(activeTopic)) {
    setStatus(`「${labels[activeTopic]}」を読むには「好みを設定」でこのジャンルを選んでください。`);
    return;
  }
  if (activeTopic && failed.includes(activeTopic)) {
    setStatus(`「${labels[activeTopic]}」の記事を取得できませんでした。`);
    return;
  }
  const include = keywords(preferences.include);
  const exclude = keywords(preferences.exclude);
  const hidden = new Set(preferences.hidden);
  let count = 0;
  for (const article of articles) {
    if (activeTopic && article.topic !== activeTopic) continue;
    const content = normalize(article.title + '\n' + article.summary);
    if (hidden.has(article.url) || exclude.some(word => content.includes(word))) continue;
    if (include.length && !include.some(word => content.includes(word))) continue;
    hidden.add(article.url);
    count++;
    const card = document.createElement('article');
    const meta = document.createElement('p');
    meta.className = 'meta';
    const date = new Date(article.date);
    const published = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' });
    meta.textContent = [labels[article.topic], 'Yahoo!ニュース', published].filter(Boolean).join(' · ');
    const heading = document.createElement('h3');
    const link = document.createElement('a');
    link.href = article.url;
    link.textContent = article.title;
    heading.append(link);
    const hide = document.createElement('button');
    hide.type = 'button';
    hide.textContent = 'この記事を非表示';
    hide.setAttribute('aria-label', article.title + 'を非表示');
    hide.addEventListener('click', () => {
      preferences.hidden.push(article.url);
      save();
      render();
      (articleList.querySelector('button') || refreshButton).focus();
    });
    card.append(meta, heading, hide);
    articleList.append(card);
  }
  const message = count ? `${count}件の記事` : '条件に合う記事はありません。';
  const timestamp = updatedAt ? ` · 最終取得 ${updatedAt}` : '';
  setStatus(message + timestamp + (!activeTopic && failed.length ? ` 一部のジャンルを取得できませんでした（${failed.map(id => labels[id]).join('、')}）。` : ''));
}

async function load() {
  pending?.abort();
  feedReady = false;
  articleList.replaceChildren();
  articles = [];
  feedTabs.hidden = refreshButton.hidden = !hasPreferences();
  refreshButton.disabled = false;
  if (!hasPreferences()) {
    showSettings(true);
    setStatus('読みたいジャンルかキーワードを設定すると、記事が表示されます。');
    return;
  }
  const controller = new AbortController();
  pending = controller;
  refreshButton.disabled = true;
  setStatus('ニュースを取得しています…');
  const query = new URLSearchParams();
  preferences.topics.forEach(topic => query.append('topic', topic));
  query.set('refresh', String(Date.now()));
  try {
    const response = await fetch('./news.json?' + query, { signal: controller.signal, cache: 'no-cache' });
    if (!response.ok) throw new Error('Feed unavailable');
    const result = await response.json();
    if (controller.signal.aborted) return;
    const selected = new Set(preferences.topics);
    const matchesTopic = topic => !selected.size || selected.has(topic);
    articles = result.articles.filter(article => matchesTopic(article.topic))
      .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
    failed = result.failed.filter(matchesTopic);
    if (failed.length === (selected.size || Object.keys(labels).length)) throw new Error('Feed unavailable');
    const downloaded = new Date(result.updatedAt);
    updatedAt = Number.isNaN(downloaded.getTime()) ? '' : new Intl.DateTimeFormat('ja-JP', {
      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo',
    }).format(downloaded);
    feedReady = true;
    render();
  } catch {
    if (!controller.signal.aborted) setStatus('ニュースを取得できませんでした。接続を確認して「更新」を押してください。');
  } finally {
    if (!controller.signal.aborted) refreshButton.disabled = false;
  }
}

settingsButton.addEventListener('click', () => showSettings(settings.hidden));
refreshButton.addEventListener('click', load);
document.querySelector('#preferences').addEventListener('submit', event => {
  event.preventDefault();
  preferences.topics = Array.from(topics.querySelectorAll(':checked'), input => input.value);
  preferences.include = includeInput.value;
  preferences.exclude = excludeInput.value;
  save();
  showSettings(!hasPreferences());
  if (hasPreferences()) settingsButton.focus();
  load();
});

showSettings(!hasPreferences());
load();
