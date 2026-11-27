import test from 'node:test';
import assert from 'node:assert/strict';
import { anniversaryDay, coupleDetails } from '../dist/js/couple.js';

test('couple identity defaults do not invent personal names or an anniversary', () => {
  const details = coupleDetails(null);
  assert.deepEqual(details.names, ['你', '我']);
  assert.equal(details.anniversary, null);
  assert.equal(details.days, null);
  assert.equal(details.dateText, '');
  assert.deepEqual(coupleDetails({ names: ['', ' 有光 '] }).names, ['你', '有光']);
  assert.deepEqual(coupleDetails({ names: 'Invalid names' }).names, ['你', '我']);
});

test('anniversaries reject malformed and impossible calendar dates', () => {
  for (const date of [null, '', '2026-2-01', '2026-02-29', '2026-04-31', '2026-13-01', '0000-01-01']) {
    assert.equal(anniversaryDay(date), null, String(date));
    assert.equal(coupleDetails({ anniversary: date }).dateText, '');
  }
  assert.notEqual(anniversaryDay('2024-02-29'), null);
});

test('day count includes the first day and uses local calendar days across DST', () => {
  const beforeTZ = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    assert.equal(coupleDetails({ anniversary: '2026-03-07' }, new Date(2026, 2, 7, 23, 59)).days, 1);
    assert.equal(coupleDetails({ anniversary: '2026-03-07' }, new Date(2026, 2, 9, 0, 1)).days, 3);
    assert.equal(coupleDetails({ anniversary: '2026-10-31' }, new Date(2026, 10, 2, 0, 1)).days, 3);
    assert.equal(coupleDetails({ anniversary: '2026-10-25' }, new Date(2026, 9, 24, 23, 59)).days, null);
  } finally {
    if (beforeTZ === undefined) delete process.env.TZ; else process.env.TZ = beforeTZ;
  }
});
