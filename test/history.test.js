const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { FIELDS, RANGES, createHistory } = require('../lib/history');

const HOUR = 60 * 60 * 1000;

function tempFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pcld-')), 'history.json');
}

test('samples are averaged into buckets and empty buckets are gaps', () => {
  const history = createHistory();
  const now = 10 * HOUR;
  // Two samples in the last of four 15 minute buckets, none before.
  history.add({ cpu: 20, ram: 50 }, now - 2 * 60 * 1000);
  history.add({ cpu: 40, ram: 50 }, now - 60 * 1000);

  const result = history.query(RANGES['1h'], 4, now);
  assert.equal(result.times.length, 4);
  assert.equal(result.times[3], now);
  assert.deepEqual(result.series.cpu, [null, null, null, 30]);
  assert.deepEqual(result.series.ram, [null, null, null, 50]);
  assert.deepEqual(Object.keys(result.series), FIELDS);
});

test('a reading that is missing stays a gap instead of becoming zero', () => {
  const history = createHistory();
  const now = 10 * HOUR;
  history.add({ cpu: 10, gpuTemp: null, cpuTemp: undefined, rx: NaN }, now - 1000);
  const { series } = history.query(RANGES['1h'], 1, now);
  assert.deepEqual(series.cpu, [10]);
  assert.deepEqual(series.gpuTemp, [null]);
  assert.deepEqual(series.cpuTemp, [null]);
  assert.deepEqual(series.rx, [null]);
});

test('samples older than the maximum age are dropped', () => {
  const history = createHistory({ maxAgeMs: HOUR });
  history.add({ cpu: 1 }, 0);
  history.add({ cpu: 2 }, 30 * 60 * 1000);
  history.add({ cpu: 3 }, HOUR + 1000);
  assert.equal(history.size(), 2);
});

test('a query only covers the range asked for', () => {
  const history = createHistory();
  const now = 30 * HOUR;
  history.add({ cpu: 90 }, now - 3 * HOUR);
  history.add({ cpu: 10 }, now - 60 * 1000);
  assert.deepEqual(history.query(RANGES['1h'], 1, now).series.cpu, [10]);
  assert.deepEqual(history.query(RANGES['6h'], 1, now).series.cpu, [50]);
});

test('history survives a restart through its file', () => {
  const file = tempFile();
  const now = 50 * HOUR;
  const first = createHistory({ filePath: file });
  first.add({ cpu: 12.5, rx: 1000 }, now - 5000);
  assert.equal(first.save(), true);

  const second = createHistory({ filePath: file });
  assert.equal(second.load(now), 1);
  assert.deepEqual(second.query(RANGES['1h'], 1, now).series.cpu, [12.5]);
});

test('a missing or damaged history file is ignored', () => {
  const file = tempFile();
  assert.equal(createHistory({ filePath: file }).load(), 0);
  fs.writeFileSync(file, '{ not json');
  assert.equal(createHistory({ filePath: file }).load(), 0);
  fs.writeFileSync(file, JSON.stringify({ version: 1, fields: FIELDS, rows: [['x'], [1, 2], null] }));
  assert.equal(createHistory({ filePath: file }).load(), 0);
});
