import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, parseConfig } from '../scripts/lib/config.mjs';

const valid = {
  baseUrl: 'https://source.example.test',
  routes: { schedule: '/ua/shutdowns', attention: '/ua' },
};

test('parseConfig: независимые маршруты строятся от baseUrl', () => {
  assert.deepEqual(parseConfig(JSON.stringify(valid)), {
    baseUrl: 'https://source.example.test',
    scheduleUrl: 'https://source.example.test/ua/shutdowns',
    attentionUrl: 'https://source.example.test/ua',
  });
});

test('parseConfig: одинаковые маршруты разрешены и дают один URL для двух парсеров', () => {
  const cfg = { baseUrl: 'https://example.com', routes: { schedule: '/same', attention: '/same' } };
  const parsed = parseConfig(JSON.stringify(cfg));
  assert.equal(parsed.scheduleUrl, parsed.attentionUrl);
});

test('parseConfig: относительные маршруты без начального слеша поддерживаются', () => {
  const cfg = { baseUrl: 'https://example.com/ua/', routes: { schedule: 'shutdowns', attention: '.' } };
  const parsed = parseConfig(JSON.stringify(cfg));
  assert.equal(parsed.scheduleUrl, 'https://example.com/ua/shutdowns');
  assert.equal(parsed.attentionUrl, 'https://example.com/ua/');
});

test('parseConfig: отклоняет некорректный JSON и обязательные поля', () => {
  assert.throws(() => parseConfig('{'), /некорректный JSON/);
  assert.throws(() => parseConfig(''), /не задан/);
  assert.throws(() => parseConfig(JSON.stringify({ ...valid, routes: { schedule: '/x' } })), /attention/);
});

test('parseConfig: запрещает увод маршрута на другой домен и credentials', () => {
  assert.throws(() => parseConfig(JSON.stringify({ ...valid, routes: { ...valid.routes, attention: 'https://evil.example/' } })), /тот же домен/);
  assert.throws(() => parseConfig(JSON.stringify({ ...valid, baseUrl: 'https://user:pass@example.com' })), /логин/);
});

test('parseConfig: запрещает query/hash в маршрутах', () => {
  assert.throws(() => parseConfig(JSON.stringify({ ...valid, routes: { ...valid.routes, schedule: '/ua/shutdowns?x=1' } })), /query/);
});

test('loadConfig: читает именно SOURCE_CONFIG', () => {
  assert.equal(loadConfig({ SOURCE_CONFIG: JSON.stringify(valid) }).scheduleUrl, 'https://source.example.test/ua/shutdowns');
  assert.throws(() => loadConfig({ SOURCE_URL: 'https://example.com' }), /SOURCE_CONFIG/);
});
