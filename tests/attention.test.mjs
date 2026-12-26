import { test } from 'node:test';
import assert from 'node:assert/strict';
import { announcementText } from '../scripts/lib/attention.mjs';

test('текст объявления очищается от ссылки на графики', () => {
  const html = '<p>Діють відключення.</p><p>Ознайомитись з графіком відключень можна <a href="#"><strong>тут</strong></a>.</p>';
  assert.equal(announcementText({ html, loaded: true }), 'Діють відключення.');
});

test('на загруженной странице без объявления возвращается null', () => {
  assert.equal(announcementText({ html: null, loaded: true }), null);
});

test('незагруженная страница не стирает прежнее объявление', () => {
  assert.throws(() => announcementText({ html: null, loaded: false }));
});
