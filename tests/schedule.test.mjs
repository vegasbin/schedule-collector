import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  KNOWN_STATES,
  SCHEMA_VERSION,
  attentionFromHtml,
  attentionText,
  buildAttention,
  extractAssigned,
  failureStatus,
  isUnpublished,
  okStatus,
  parseUpdate,
  sameFailure,
  validateFact,
} from '../scripts/lib/schedule.mjs';

const fact = JSON.parse(fs.readFileSync(new URL('./fixtures/fact.json', import.meta.url)));
const html = `<html><script>var DisconSchedule = {};
DisconSchedule.preset = {"a":1};
DisconSchedule.fact = ${JSON.stringify(fact)}; var x = "}{";</script></html>`;

test('extractAssigned достаёт fact и preset', () => {
  assert.deepEqual(extractAssigned(html, 'fact'), fact);
  assert.deepEqual(extractAssigned(html, 'preset'), { a: 1 });
});

test('extractAssigned: строки с фигурными скобками не ломают разбор', () => {
  const h = 'DisconSchedule.fact = {"a":"}{ \\" }","b":{"c":1}}; tail';
  assert.deepEqual(extractAssigned(h, 'fact'), { a: '}{ " }', b: { c: 1 } });
});

test('extractAssigned: заглушка без данных -> null', () => {
  assert.equal(extractAssigned('<html>blocked</html>', 'fact'), null);
});

test('validateFact принимает реальные данные', () => {
  assert.equal(validateFact(fact).ok, true);
});

test('validateFact отклоняет мусор', () => {
  assert.equal(validateFact(null).ok, false);
  assert.equal(validateFact({ update: '1', data: {} }).ok, false);
  const bad = structuredClone(fact);
  for (const d of Object.values(bad.data)) for (const g of Object.keys(d)) d[g]['3'] = 'weird';
  assert.equal(validateFact(bad).ok, false);
});

test('parseUpdate: точное значение и порядок', () => {
  assert.equal(parseUpdate('13.11.2026 21:44'), Date.UTC(2026, 10, 13, 21, 44) / 60000);
  assert.equal(parseUpdate('1.2.2026 3:05'), Date.UTC(2026, 1, 1, 3, 5) / 60000);
  assert.equal(parseUpdate('31.12.2026 23:59') - parseUpdate('01.01.2026 00:00'), 364 * 1440 + 1439);
  assert.ok(parseUpdate('13.11.2026 21:44') > parseUpdate('13.11.2026 18:39'));
});

test('parseUpdate: мусор, пусто и не строка -> null', () => {
  assert.equal(parseUpdate('мусор'), null);
  assert.equal(parseUpdate(''), null);
  assert.equal(parseUpdate(undefined), null);
  assert.equal(parseUpdate('13.11.2026'), null);
});

test('failureStatus: ok=false, сообщение обрезается до одной строки', () => {
  const s = failureStatus('первая строка\nвторая', '2026-01-01T00:00:00.000Z');
  assert.equal(s.ok, false);
  assert.equal(s.message, 'первая строка');
  assert.equal(s.at, '2026-01-01T00:00:00.000Z');
  assert.equal(failureStatus('x'.repeat(500)).message.length, 200);
});

test('sameFailure: повтор той же ошибки не считается новым', () => {
  const a = failureStatus('нет fact.update', 't1');
  const b = failureStatus('нет fact.update', 't2');
  assert.equal(sameFailure(a, b), true);
  assert.equal(sameFailure(a, failureStatus('другая', 't3')), false);
  assert.equal(sameFailure(okStatus('t0'), b), false);
  assert.equal(sameFailure(null, b), false);
});

test('okStatus и версия схемы', () => {
  assert.equal(okStatus().ok, true);
  assert.match(SCHEMA_VERSION, /^\d+\.\d+\.\d+$/);
});

test('attentionFromHtml: абзацы и переносы становятся строками, теги и сущности убираются', () => {
  const h = '<p>За наказом <b>НЕК</b>&nbsp;Укренерго</p>\n<p>11 грудня &amp; далі<br>Терміни  можуть<br/> бути подовжені</p><p> </p>';
  assert.equal(
    attentionFromHtml(h),
    'За наказом НЕК Укренерго\n11 грудня & далі\nТерміни можуть\nбути подовжені',
  );
});

test('attentionFromHtml: пусто или нет блока -> null', () => {
  assert.equal(attentionFromHtml(null), null);
  assert.equal(attentionFromHtml(undefined), null);
  assert.equal(attentionFromHtml(' <p>&nbsp;</p> <br> '), null);
});

test('buildAttention: новый текст получает since, тот же текст сохраняет прежний since', () => {
  const first = buildAttention('текст', null, 't1');
  assert.deepEqual(first, { text: 'текст', since: 't1' });
  assert.deepEqual(buildAttention('текст', first, 't2'), { text: 'текст', since: 't1' });
  assert.deepEqual(buildAttention('другой', first, 't3'), { text: 'другой', since: 't3' });
});

test('buildAttention: пустой текст -> null, attentionText читает безопасно', () => {
  assert.equal(buildAttention(null, { text: 'x', since: 't' }, 't2'), null);
  assert.equal(attentionText(null), null);
  assert.equal(attentionText({}), null);
  assert.equal(attentionText({ text: 'x', since: 't' }), 'x');
});

const hoursObj = (state = 'yes') => Object.fromEntries(Array.from({ length: 24 }, (_, i) => [String(i + 1), state]));
const mk = (day) => ({ update: '1.1.2026 00:00', data: { 1700000000: day } });

test('validateFact: принимает все известные статусы', () => {
  for (const st of KNOWN_STATES) {
    assert.equal(validateFact(mk({ 'GPV1.1': hoursObj(st) })).ok, true, st);
  }
  assert.deepEqual([...KNOWN_STATES].sort(), ['first', 'maybe', 'mfirst', 'msecond', 'no', 'second', 'yes']);
});

test('validateFact: часы массивом принимаются, неверная длина отклоняется', () => {
  const arr = (n) => Array.from({ length: n }, () => 'yes');
  assert.equal(validateFact(mk({ 'GPV1.1': arr(24) })).ok, true);
  assert.equal(validateFact(mk({ 'GPV1.1': arr(23) })).ok, false);
  assert.equal(validateFact(mk({ 'GPV1.1': arr(25) })).ok, false);
});

test('validateFact: пропущенный или лишний час в объекте', () => {
  const missing = hoursObj();
  delete missing['5'];
  assert.equal(validateFact(mk({ 'GPV1.1': missing })).ok, false);
  assert.equal(validateFact(mk({ 'GPV1.1': { ...hoursObj(), 25: 'yes' } })).ok, true);
});

test('validateFact: одна битая очередь отклоняет весь график', () => {
  const r = validateFact(mk({ 'GPV1.1': hoursObj(), 'GPV1.2': hoursObj('weird') }));
  assert.equal(r.ok, false);
  assert.match(r.reason, /1 очеред/);
});

test('validateFact: посторонние ключи не считаются очередями', () => {
  const r = validateFact(mk({ 'GPV1.1': hoursObj(), GPVx: 'служебное' }));
  assert.equal(r.ok, true);
  assert.equal(r.goodGroups, 1);
});

test('validateFact: пустой день отклоняет график', () => {
  const f = { update: '1.1.2026 00:00', data: { 1: { 'GPV1.1': hoursObj() }, 2: {} } };
  assert.equal(validateFact(f).ok, false);
});

test('validateFact: ключ дня должен быть числом', () => {
  const f = { update: '1.1.2026 00:00', data: { abc: { 'GPV1.1': hoursObj() } } };
  assert.equal(validateFact(f).ok, false);
  assert.equal(validateFact({ update: '1.1.2026 00:00', data: { 1: null } }).ok, false);
});

test('validateFact: update обязателен', () => {
  const f = mk({ 'GPV1.1': hoursObj() });
  assert.equal(validateFact({ ...f, update: '' }).ok, false);
  assert.equal(validateFact({ ...f, update: '  ' }).ok, false);
  assert.equal(validateFact({ ...f, update: 5 }).ok, false);
  assert.equal(validateFact({ update: 'x' }).ok, false);
  assert.equal(validateFact('строка').ok, false);
});

test('extractAssigned: битый JSON, незакрытый объект, массив и чужое имя -> null', () => {
  assert.equal(extractAssigned('DisconSchedule.fact = {"a":};', 'fact'), null);
  assert.equal(extractAssigned('DisconSchedule.fact = {"a":{"b":1}', 'fact'), null);
  assert.equal(extractAssigned('DisconSchedule.fact = [1,2];', 'fact'), null);
  assert.equal(extractAssigned('DisconSchedule.preset = {"a":1};', 'fact'), null);
});

test('extractAssigned: пробелы вокруг присваивания и вложенность', () => {
  assert.deepEqual(extractAssigned('DisconSchedule.fact   =\n  {"a":{"b":{"c":[1,{"d":2}]}}};', 'fact'), {
    a: { b: { c: [1, { d: 2 }] } },
  });
});

test('failureStatus: пустое и отсутствующее сообщение', () => {
  assert.equal(failureStatus('').message, 'нет данных');
  assert.equal(failureStatus(null).message, 'нет данных');
  assert.equal(failureStatus('\nвторая').message, 'нет данных');
  assert.equal(failureStatus('  x  ').message, 'x');
});

test('okStatus и failureStatus ставят время по умолчанию', () => {
  assert.ok(!Number.isNaN(Date.parse(okStatus().at)));
  assert.ok(!Number.isNaN(Date.parse(failureStatus('x').at)));
  assert.equal(okStatus().message, null);
  assert.equal(failureStatus('x').status, 'failed');
});

test('attentionFromHtml: сущности не декодируются дважды', () => {
  assert.equal(attentionFromHtml('<p>&amp;lt;b&amp;gt;</p>'), '&lt;b&gt;');
});

test('extractAssigned: значение не объект, а объект дальше по тексту -> null', () => {
  assert.equal(extractAssigned('DisconSchedule.fact = null; var o = {"a":1};', 'fact'), null);
});

test('attentionFromHtml убирает ссылку на графики в конце', async () => {
  const { attentionFromHtml } = await import('../scripts/lib/schedule.mjs');
  const link = 'Ознайомитись з графіком відключень можна <a href="/ua/shutdowns">тут</a>.';
  assert.equal(attentionFromHtml(`<p>Увага!</p><p>${link}</p>`), 'Увага!');
  assert.equal(attentionFromHtml(`Увага!&nbsp;${link}`), 'Увага!');
  assert.equal(attentionFromHtml(`<p>${link}</p>`), null);
});

test('isUnpublished: пустой график отличается от битого', () => {
  assert.equal(isUnpublished({ update: 'x', data: {} }), true);
  assert.equal(isUnpublished({ update: 'x', data: [] }), true);
  assert.equal(isUnpublished({ data: { 1: {}, 2: [] } }), true);
  assert.equal(isUnpublished([]), true);
  assert.equal(isUnpublished(fact), false);
  assert.equal(isUnpublished({ update: 'x' }), false);
  assert.equal(isUnpublished(null), false);
});
