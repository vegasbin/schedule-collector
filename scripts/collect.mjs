import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { loadConfig } from './lib/config.mjs';
import { announcementText, findAnnouncement } from './lib/attention.mjs';
import {
  extractAssigned,
  isUnpublished,
  validateFact,
} from './lib/schedule.mjs';
import { decideFailure, decideSuccess } from './lib/decide.mjs';

let config;

try {
  config = loadConfig();
} catch {
  console.error('::error::Не удалось загрузить SOURCE_CONFIG');
  process.exit(1);
}

const ATTENTION_URL = config.attentionUrl;
const SCHEDULE_URL = config.scheduleUrl;
const SAME_SOURCE = SCHEDULE_URL === ATTENTION_URL;

const ATTENTION_RETRY = Number(process.env.ATTENTION_RETRY || 3);
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const MIN_HTML_BYTES = Number(process.env.MIN_HTML_BYTES || 1500);
const MAX_RETRY = Number(process.env.MAX_RETRY || 4);
const OUT = process.env.OUT_FILE || path.join('data', 'state.json');

const secrets = new Set();

for (const address of [SCHEDULE_URL, ATTENTION_URL]) {
  const url = new URL(address);

  secrets.add(address);
  secrets.add(url.origin);
  secrets.add(url.host);
  secrets.add(url.hostname);

  if (url.pathname !== '/') {
    secrets.add(url.pathname);
  }
}

const SECRETS = [...secrets]
  .filter(Boolean)
  .sort((a, b) => b.length - a.length);

const redact = (value) =>
  SECRETS.reduce(
    (text, secret) => text.split(secret).join('***'),
    String(value),
  );

const log = (...args) =>
  console.log('[collect]', ...args.map(redact));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  return chromium.launch({
    headless: true,
    args: ['--disable-blink-features=AutomationControlled'],
  });
}

async function extractAttentionFromPage(page) {
  await page
    .waitForSelector('.m-attention__text', {
      state: 'attached',
      timeout: 10_000,
    })
    .catch(() => {});

  const found = await page.evaluate(findAnnouncement);
  const text = announcementText(found);

  if (found.source === 'popup') {
    console.warn('::warning::Объявление взято из запасного всплывающего окна, проверьте разметку сайта');
  } else if (!text) {
    log('объявления на странице нет');
  }

  return text;
}

async function fetchOnce(context, includeAttention = false) {
  const page = await context.newPage();

  try {
    const response = await page.goto(SCHEDULE_URL, {
      waitUntil: 'domcontentloaded',
      timeout: 45_000,
    });

    if (!response?.ok()) {
      throw new Error(`страница графика: HTTP ${response?.status() ?? 'нет ответа'}`);
    }

    await page
      .waitForLoadState('networkidle', { timeout: 20_000 })
      .catch(() => {});

    await page
      .waitForFunction(
        () => window.DisconSchedule && window.DisconSchedule.fact,
        null,
        { timeout: 15_000 },
      )
      .catch(() => {});

    let fact = null;

    try {
      ({ fact } = await page.evaluate(() => {
        const d = window.DisconSchedule || {};

        return JSON.parse(
          JSON.stringify({ fact: d.fact ?? null }),
        );
      }));
    } catch {}

    let hasPreset = false;

    if (!fact) {
      const html = await page.content();

      fact = extractAssigned(html, 'fact');

      if (!fact) {
        hasPreset = extractAssigned(html, 'preset') !== null;

        const markers = html.includes('DisconSchedule.fact')
          ? 'маркер есть'
          : 'маркера нет';

        const small =
          html.length < MIN_HTML_BYTES
            ? ', слишком короткий ответ'
            : '';

        log(
          `страница без данных, ${html.length} байт, ${markers}${small}`,
        );
      }
    }

    const unpublished = hasPreset || isUnpublished(fact);

    if (!includeAttention) return { fact, unpublished };

    let attention;
    try {
      attention = await extractAttentionFromPage(page);
    } catch (e) {
      log(`объявление на общей странице не получено: ${e.message.split('\n')[0]}`);
      attention = undefined;
    }

    return { fact, unpublished, attention };
  } finally {
    await page.close();
  }
}

async function fetchAttentionOnce(context) {
  const page = await context.newPage();

  try {
    const response = await page.goto(ATTENTION_URL, {
      waitUntil: 'domcontentloaded',
      timeout: 45_000,
    });

    if (!response?.ok()) {
      throw new Error(`страница Attention: HTTP ${response?.status() ?? 'нет ответа'}`);
    }

    await page
      .waitForLoadState('networkidle', { timeout: 20_000 })
      .catch(() => {});

    return await extractAttentionFromPage(page);
  } finally {
    await page.close();
  }
}

async function fetchAttention(context) {
  for (let attempt = 1; attempt <= ATTENTION_RETRY; attempt++) {
    try {
      return await fetchAttentionOnce(context);
    } catch (e) {
      log(
        `объявление: попытка ${attempt}/${ATTENTION_RETRY}: ${e.message.split('\n')[0]}`,
      );

      if (attempt < ATTENTION_RETRY) {
        await sleep(2000 * attempt + Math.random() * 500);
      }
    }
  }

  console.warn(
    '::warning::Объявление не получено, оставлено прежнее',
  );

  return undefined;
}

async function readExisting() {
  try {
    return JSON.parse(await fs.readFile(OUT, 'utf8'));
  } catch {
    return null;
  }
}

let browser = null;
let context = null;
let result = null;
let lastReason = 'нет данных';

try {
  browser = await launch();

  context = await browser.newContext({
    userAgent: USER_AGENT,
    locale: 'uk-UA',
    timezoneId: 'Europe/Kyiv',
    viewport: { width: 1366, height: 900 },
  });
  log(SAME_SOURCE
    ? 'одинаковые маршруты: одна загрузка, два независимых извлечения'
    : 'разные маршруты: отдельная загрузка графика и Attention');
} catch (e) {
  lastReason = `браузер не запущен: ${e.message.split('\n')[0]}`;
}

for (
  let attempt = 1;
  context && attempt <= MAX_RETRY && !result;
  attempt++
) {
  try {
    log(`попытка ${attempt}/${MAX_RETRY}`);

    const fetched = await fetchOnce(context, SAME_SOURCE);
    const v = validateFact(fetched.fact);

    if (v.ok || fetched.unpublished) {
      const fact = v.ok ? fetched.fact : null;

      if (!fact) log('графики на сайте не опубликованы, прежний график сохранён');

      result = SAME_SOURCE
        ? { fact, attention: fetched.attention }
        : { fact };
    } else {
      lastReason = v.reason;
    }
  } catch (e) {
    lastReason = e.message.split('\n')[0];
  }

  if (!result) {
    log(`неудача: ${lastReason}`);

    if (attempt < MAX_RETRY) {
      await sleep(2000 * attempt + Math.random() * 500);
    }
  }
}

if (result && !SAME_SOURCE) {
  result.attention = await fetchAttention(context);
}

await browser?.close();

async function writeOut(obj) {
  await fs.mkdir(path.dirname(OUT), { recursive: true });

  const tmp = `${OUT}.tmp`;

  await fs.writeFile(
    tmp,
    JSON.stringify(obj, null, 2) + '\n',
  );

  await fs.rename(tmp, OUT);
}

const existing = await readExisting();

if (!result) {
  const message = redact(lastReason);

  console.warn(
    `::warning::Не удалось получить график после ${MAX_RETRY} попыток: ${message}`,
  );

  const failure = decideFailure(existing, message);

  if (failure.write) {
    await writeOut(failure.state);
    log('записан статус ошибки');
  }

  process.exit(1);
}

const decision = decideSuccess(existing, { ...result, sharedPage: SAME_SOURCE });
const { fact } = result;
const oldFact = existing?.fact;

if (decision.older) {
  log(
    `сайт отдал более старую версию (${fact.update} < ${oldFact.update}), пропускаю`,
  );
}

if (!decision.write) {
  log(`без изменений (update=${fact?.update ?? oldFact?.update ?? 'нет'})`);
  process.exit(0);
}

await writeOut(decision.state);

log(
  decision.changed
    ? `записано: update=${decision.state.fact?.update ?? 'нет'}${decision.attentionChanged ? ', attention изменён' : ''}`
    : decision.recovered
      ? `статус восстановлен (update=${oldFact?.update ?? 'нет'})`
      : `добавлена версия формата (update=${oldFact?.update ?? 'нет'})`,
);
