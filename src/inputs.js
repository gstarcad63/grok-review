import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

function envKey(name) {
  return `INPUT_${String(name).replace(/ /g, '_').toUpperCase()}`;
}

export function getInput(name, { required = false, trim = true } = {}) {
  const raw = process.env[envKey(name)] ?? '';
  const value = trim ? raw.trim() : raw;
  if (required && !value) {
    throw new Error(`Input required and not supplied: ${name}`);
  }
  return value;
}

export function getBoolInput(name, defaultValue = false) {
  const raw = getInput(name);
  if (!raw) return defaultValue;

  const value = raw.toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(value)) return true;
  if (['false', '0', 'no', 'off'].includes(value)) return false;
  throw new Error(`Input "${name}" must be a boolean, got "${raw}"`);
}

export function getIntInput(name, { defaultValue, min = -Infinity, max = Infinity } = {}) {
  const raw = getInput(name);
  if (!raw) return defaultValue;

  const value = Number(raw);
  if (!Number.isInteger(value)) {
    throw new Error(`Input "${name}" must be an integer, got "${raw}"`);
  }
  if (value < min || value > max) {
    throw new Error(`Input "${name}" must be between ${min} and ${max}, got ${value}`);
  }
  return value;
}

export function setOutput(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  const text = String(value ?? '');

  if (!file) {
    console.log(`Output ${name}=${text}`);
    return;
  }

  const delimiter = `ghadelimiter_${randomUUID()}`;
  fs.appendFileSync(file, `${name}<<${delimiter}\n${text}\n${delimiter}\n`, 'utf8');
}

function escapeCommandData(value) {
  return String(value)
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');
}

export function notice(message) {
  console.log(`::notice::${escapeCommandData(message)}`);
}

export function warning(message) {
  console.log(`::warning::${escapeCommandData(message)}`);
}

export function error(message) {
  console.log(`::error::${escapeCommandData(message)}`);
}

export function appendSummary(markdown) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  fs.appendFileSync(file, `${markdown}\n`, 'utf8');
}
