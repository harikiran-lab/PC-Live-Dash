const test = require('node:test');
const assert = require('node:assert/strict');
const { createAlertMonitor } = require('../lib/alerts');

const LIMITS = { enabled: true, notify: true, cpu: 90, ram: 85, gpuTemp: 85, disk: 95 };

test('a short spike does not raise an alert', () => {
  const monitor = createAlertMonitor();
  assert.deepEqual(monitor.evaluate([{ rule: 'cpu', value: 99 }], LIMITS, 0), []);
  assert.deepEqual(monitor.evaluate([{ rule: 'cpu', value: 99 }], LIMITS, 10_000), []);
  assert.deepEqual(monitor.evaluate([{ rule: 'cpu', value: 20 }], LIMITS, 20_000), []);
  // The spike ended, so the 30 seconds start again.
  assert.deepEqual(monitor.evaluate([{ rule: 'cpu', value: 99 }], LIMITS, 30_000), []);
  assert.deepEqual(monitor.active(), []);
});

test('a sustained reading raises one alert and clears with a margin', () => {
  const monitor = createAlertMonitor({ firstId: 1 });
  monitor.evaluate([{ rule: 'cpu', value: 95 }], LIMITS, 0);
  const raised = monitor.evaluate([{ rule: 'cpu', value: 96.4 }], LIMITS, 30_000);
  assert.equal(raised.length, 1);
  assert.equal(raised[0].type, 'raised');
  assert.equal(raised[0].message, 'CPU usage is at 96% (limit 90%).');
  assert.deepEqual(monitor.active(), [{ key: 'cpu', message: raised[0].message }]);

  // Still high, then just under the limit: no repeat and not yet cleared.
  assert.deepEqual(monitor.evaluate([{ rule: 'cpu', value: 99 }], LIMITS, 40_000), []);
  assert.deepEqual(monitor.evaluate([{ rule: 'cpu', value: 88 }], LIMITS, 50_000), []);
  assert.equal(monitor.active().length, 1);

  const cleared = monitor.evaluate([{ rule: 'cpu', value: 60 }], LIMITS, 60_000);
  assert.equal(cleared[0].type, 'cleared');
  assert.equal(cleared[0].message, 'CPU usage is back to 60%.');
  assert.deepEqual(monitor.active(), []);
});

test('a full disk alerts at once, and each volume is tracked on its own', () => {
  const monitor = createAlertMonitor();
  const events = monitor.evaluate(
    [
      { rule: 'disk', key: 'disk:C:', name: 'C:', value: 97 },
      { rule: 'disk', key: 'disk:D:', name: 'D:', value: 40 },
    ],
    LIMITS,
    0
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].message, 'Disk C: is at 97% (limit 95%).');
  assert.deepEqual(monitor.active().map((alert) => alert.key), ['disk:C:']);
});

test('readings that are missing are skipped', () => {
  const monitor = createAlertMonitor();
  const readings = [
    { rule: 'gpuTemp', value: null },
    { rule: 'ram', value: NaN },
    { rule: 'nonsense', value: 100 },
  ];
  assert.deepEqual(monitor.evaluate(readings, LIMITS, 0), []);
  assert.deepEqual(monitor.evaluate(readings, LIMITS, 60_000), []);
});

test('turning alerts off clears them and raises nothing', () => {
  const monitor = createAlertMonitor();
  monitor.evaluate([{ rule: 'disk', key: 'disk:C:', name: 'C:', value: 99 }], LIMITS, 0);
  assert.equal(monitor.active().length, 1);
  const off = { ...LIMITS, enabled: false };
  assert.deepEqual(monitor.evaluate([{ rule: 'disk', key: 'disk:C:', name: 'C:', value: 99 }], off, 10_000), []);
  assert.deepEqual(monitor.active(), []);
});

test('events can be read from a given id onwards', () => {
  const monitor = createAlertMonitor({ firstId: 100 });
  assert.equal(monitor.latestId(), 99);
  monitor.evaluate([{ rule: 'disk', key: 'disk:C:', name: 'C:', value: 99 }], LIMITS, 0);
  monitor.evaluate([{ rule: 'disk', key: 'disk:C:', name: 'C:', value: 50 }], LIMITS, 10_000);
  assert.equal(monitor.latestId(), 101);
  assert.deepEqual(monitor.eventsSince(99).map((event) => event.type), ['raised', 'cleared']);
  assert.deepEqual(monitor.eventsSince(100).map((event) => event.type), ['cleared']);
  assert.deepEqual(monitor.eventsSince(101), []);
});
