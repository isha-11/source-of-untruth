// Reads and writes one cached vector per file. A missing or damaged file is a miss, so it gets recomputed.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

/** The vector in `file`, or null if it is missing, not JSON, or not `dimensions` finite numbers. */
export function readVector(file, dimensions) {
  let vector;
  try {
    vector = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
  return Array.isArray(vector) && vector.length === dimensions && vector.every(Number.isFinite) ? vector : null;
}

/** Writes to a temporary file and renames it, so an interrupted run never leaves half a vector in `file`. */
export function writeVector(file, vector) {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(vector));
  renameSync(temporary, file);
}
