/**
 * Threshold alerts.
 *
 * A reading raises an alert once it has stayed at or above its threshold for
 * the rule's `sustainMs`, so a short spike does not notify anyone. The alert
 * stays active, without repeating, until the reading drops `clearMargin`
 * below the threshold, and then a "cleared" event is recorded.
 */

const RULES = Object.freeze({
  cpu: { label: 'CPU usage', unit: '%', sustainMs: 30_000, clearMargin: 5 },
  ram: { label: 'Memory usage', unit: '%', sustainMs: 30_000, clearMargin: 5 },
  gpuTemp: { label: 'GPU temperature', unit: ' °C', sustainMs: 30_000, clearMargin: 5 },
  disk: { label: 'Disk', unit: '%', sustainMs: 0, clearMargin: 1 },
});

const MAX_EVENTS = 50;

function createAlertMonitor({ firstId = Date.now() } = {}) {
  // key -> { since, active }
  const states = new Map();
  let events = [];
  let nextId = firstId;

  function record(type, reading, threshold, now) {
    const rule = RULES[reading.rule];
    const name = reading.name ? `${rule.label} ${reading.name}` : rule.label;
    const value = Math.round(reading.value);
    const event = {
      id: nextId++,
      type,
      key: reading.key || reading.rule,
      rule: reading.rule,
      value,
      threshold,
      time: now,
      message:
        type === 'raised'
          ? `${name} is at ${value}${rule.unit} (limit ${threshold}${rule.unit}).`
          : `${name} is back to ${value}${rule.unit}.`,
    };
    events.push(event);
    if (events.length > MAX_EVENTS) events = events.slice(-MAX_EVENTS);
    return event;
  }

  return {
    /**
     * Check a set of readings, each { rule, key?, name?, value }, against
     * the thresholds. Returns the events this check produced.
     */
    evaluate(readings, thresholds, now = Date.now()) {
      if (!thresholds || !thresholds.enabled) {
        states.clear();
        return [];
      }
      const produced = [];
      for (const reading of readings) {
        const rule = RULES[reading.rule];
        const threshold = thresholds[reading.rule];
        if (!rule || typeof threshold !== 'number' || typeof reading.value !== 'number') continue;
        if (!Number.isFinite(reading.value)) continue;

        const key = reading.key || reading.rule;
        const state = states.get(key) || { since: null, active: false };
        states.set(key, state);

        if (reading.value >= threshold) {
          if (state.since === null) state.since = now;
          if (!state.active && now - state.since >= rule.sustainMs) {
            state.active = true;
            state.message = record('raised', reading, threshold, now).message;
            produced.push(events[events.length - 1]);
          }
        } else if (state.active) {
          if (reading.value < threshold - rule.clearMargin) {
            state.active = false;
            state.since = null;
            produced.push(record('cleared', reading, threshold, now));
          }
        } else {
          state.since = null;
        }
      }
      return produced;
    },

    /** Alerts that are raised and not yet cleared. */
    active() {
      return [...states.entries()]
        .filter(([, state]) => state.active)
        .map(([key, state]) => ({ key, message: state.message }));
    },

    /** Recorded events with an id above `sinceId`, oldest first. */
    eventsSince(sinceId = 0) {
      return events.filter((event) => event.id > sinceId);
    },

    /** The id of the newest event, or the id before the first one. */
    latestId() {
      return nextId - 1;
    },
  };
}

module.exports = { RULES, createAlertMonitor };
