/**
 * Metric history kept on the server, so charts survive a page reload and
 * cover the time when no dashboard was open.
 *
 * One sample is stored every few seconds for up to 24 hours. Queries return
 * the samples averaged into a fixed number of buckets, so a 24 hour chart
 * costs the browser no more than a 1 hour chart. A bucket with no readings
 * is null, which the chart draws as a gap.
 */

const fs = require('fs');

const FIELDS = ['cpu', 'ram', 'gpu', 'cpuTemp', 'gpuTemp', 'rx', 'tx'];
const DAY_MS = 24 * 60 * 60 * 1000;
const RANGES = Object.freeze({
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '24h': DAY_MS,
});
const FILE_VERSION = 1;

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function createHistory({ filePath = null, maxAgeMs = DAY_MS } = {}) {
  // Each row is [time, ...FIELDS], oldest first.
  let rows = [];

  function prune(now) {
    const cutoff = now - maxAgeMs;
    let drop = 0;
    while (drop < rows.length && rows[drop][0] < cutoff) drop++;
    if (drop > 0) rows = rows.slice(drop);
  }

  return {
    /** Store one sample. Missing or non-numeric fields are stored as null. */
    add(sample, now = Date.now()) {
      rows.push([now, ...FIELDS.map((field) => (isNumber(sample[field]) ? sample[field] : null))]);
      prune(now);
    },

    size() {
      return rows.length;
    },

    /**
     * The last `rangeMs` of history as at most `maxPoints` averaged buckets.
     * Values are rounded to one decimal place.
     */
    query(rangeMs, maxPoints = 240, now = Date.now()) {
      const start = now - rangeMs;
      const stepMs = rangeMs / maxPoints;
      const sums = FIELDS.map(() => new Array(maxPoints).fill(0));
      const counts = FIELDS.map(() => new Array(maxPoints).fill(0));

      for (const row of rows) {
        const time = row[0];
        if (time < start || time > now) continue;
        const bucket = Math.min(maxPoints - 1, Math.floor((time - start) / stepMs));
        for (let f = 0; f < FIELDS.length; f++) {
          const value = row[f + 1];
          if (value === null) continue;
          sums[f][bucket] += value;
          counts[f][bucket]++;
        }
      }

      const result = { start, end: now, stepMs, times: [], series: {} };
      for (let i = 0; i < maxPoints; i++) result.times.push(Math.round(start + (i + 1) * stepMs));
      FIELDS.forEach((field, f) => {
        result.series[field] = sums[f].map((sum, i) =>
          counts[f][i] > 0 ? Math.round((sum / counts[f][i]) * 10) / 10 : null
        );
      });
      return result;
    },

    /** Write the history to disk. Returns false if it could not be written. */
    save() {
      if (!filePath) return false;
      try {
        const tmp = `${filePath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ version: FILE_VERSION, fields: FIELDS, rows }));
        fs.renameSync(tmp, filePath);
        return true;
      } catch (err) {
        console.error(`[history] Could not save ${filePath}: ${err.message}`);
        return false;
      }
    },

    /** Read saved history, ignoring a missing, damaged or out-of-date file. */
    load(now = Date.now()) {
      if (!filePath) return 0;
      try {
        const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (saved.version !== FILE_VERSION || !Array.isArray(saved.rows)) return 0;
        if (JSON.stringify(saved.fields) !== JSON.stringify(FIELDS)) return 0;
        rows = saved.rows
          .filter(
            (row) =>
              Array.isArray(row) &&
              row.length === FIELDS.length + 1 &&
              isNumber(row[0]) &&
              row[0] <= now &&
              row.slice(1).every((value) => value === null || isNumber(value))
          )
          .sort((a, b) => a[0] - b[0]);
        prune(now);
      } catch (err) {
        if (err.code !== 'ENOENT') console.error(`[history] Could not read ${filePath}: ${err.message}`);
        rows = [];
      }
      return rows.length;
    },
  };
}

module.exports = { FIELDS, RANGES, createHistory };
