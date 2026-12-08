// CE Interview PWA encrypted local vault. This database and cryptographic
// associated-data namespace are isolated from the separate Master Interview PWA.
const DB_NAME = 'ce-interview-rev2-v1';
const ITERATIONS = 650000;
const E = new TextEncoder(), D = new TextDecoder();
// Convert large byte arrays to Base64 without spreading the entire array into
// String.fromCharCode arguments. Large private-guidance payloads can exceed the
// JavaScript argument/stack limit when encoded in one operation.
function b64(bytes) {
  const chunkSize = 0x8000; // 32 KiB; safely below engine argument limits
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}
const un64 = value => Uint8Array.from(atob(value), ch => ch.charCodeAt(0));
const random = n => crypto.getRandomValues(new Uint8Array(n));
const enc = value => E.encode(value);
const req = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const txDone = tx => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('Transaction aborted')); });
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const assert = (ok, message) => { if (!ok) throw new Error('Backup validation: ' + message); };
const questionId = id => typeof id === 'string' && /^CE-(?:0[1-9]|1[0-4])\.\d{2}$/.test(id);

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('sealed')) db.createObjectStore('sealed');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function derive(pin, salt, iterations = ITERATIONS) {
  const material = await crypto.subtle.importKey('raw', enc(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function seal(key, data, id) {
  const iv = random(12);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc('CE2:' + id) }, key, enc(JSON.stringify(data)));
  return { iv: b64(iv), ct: b64(new Uint8Array(ciphertext)) };
}

async function unseal(key, stored, id) {
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(stored.iv), additionalData: enc('CE2:' + id) }, key, un64(stored.ct));
  return JSON.parse(D.decode(plaintext));
}

async function getOne(db, store, key) {
  const tx = db.transaction(store, 'readonly');
  return req(tx.objectStore(store).get(key));
}

function validateInterview(record, expectedId) {
  assert(isObject(record) && typeof record.id === 'string' && record.id === expectedId, 'interview ID mismatch');
  assert(record.schemaVersion === 1 && (record.status === 'Draft' || record.status === 'Completed'), 'invalid interview status/schema');
  assert(isObject(record.candidate), 'missing candidate details');
  for (const key of ['date', 'vessel', 'rank', 'name', 'idNumber']) assert(typeof record.candidate[key] === 'string', `invalid candidate.${key}`);
  assert(Array.isArray(record.contracts) && record.contracts.length === 3, 'expected three previous contracts');
  for (const row of record.contracts) {
    assert(isObject(row), 'invalid contract row');
    for (const key of ['company', 'vessel', 'rankPeriod']) assert(typeof row[key] === 'string', `invalid contract.${key}`);
  }
  assert(Array.isArray(record.experienceAssessment) && record.experienceAssessment.length === 5, 'expected 5 experience assessment fields');
  for (const row of record.experienceAssessment) assert(isObject(row) && typeof row.remarks === 'string', 'invalid experience assessment row');
  assert(Array.isArray(record.inspectionExperience) && record.inspectionExperience.length === 7, 'expected 7 inspection experience records');
  for (const row of record.inspectionExperience) { assert(isObject(row) && typeof row.yes === 'boolean' && typeof row.no === 'boolean' && typeof row.comments === 'string', 'invalid inspection experience row'); assert(!(row.yes && row.no), 'inspection experience cannot be both Yes and No'); }
  assert(isObject(record.sections), 'missing questionnaire section records');
  for (let n = 1; n <= 14; n++) {
    const row = record.sections[n];
    assert(isObject(row), `missing questionnaire section ${n}`);
    assert(typeof row.questionId === 'string' && questionId(row.questionId) && Number(row.questionId.slice(3, 5)) === n, `invalid selected Question ID in section ${n}`);
    assert(typeof row.questionText === 'string' && row.questionText.length >= 10 && row.questionText.length <= 10000, `invalid selected question text in section ${n}`);
    assert(typeof row.questionType === 'string' && ['knowledge_check', 'scenario_based'].includes(row.questionType), `invalid question type in section ${n}`);
    assert(typeof row.comment === 'string' && row.comment.length <= 50000, `invalid comment in section ${n}`);
    assert(typeof row.grade === 'string' && ['', 'Excellent', 'Very Good', 'Good', 'Satisfactory', 'Below Satisfactory'].includes(row.grade), `invalid grade in section ${n}`);
  }
  for (const key of ['acceptable', 'remarks', 'purpose', 'method', 'overallAssessmentComments']) assert(typeof record[key] === 'string', `invalid interview.${key}`);
  assert(['', 'yes', 'no'].includes(record.acceptable), 'invalid conclusion');
  assert(['', 'ce_initial', 'se_initial', 'promotion_se', 'promotion_ce'].includes(record.purpose), 'invalid interview purpose');
  assert(['', 'office', 'camera', 'telephone'].includes(record.method), 'invalid interview method');
  assert(isObject(record.interviewer), 'missing interviewer');
  for (const key of ['name', 'position', 'date']) assert(typeof record.interviewer[key] === 'string', `invalid interviewer.${key}`);
}

export function validateSnapshot(snapshot) {
  assert(isObject(snapshot) && snapshot.schemaVersion === 1, 'unsupported schema');
  assert(snapshot.mode === 'individual' || snapshot.mode === 'complete', 'invalid backup mode');
  assert(isObject(snapshot.entries), 'missing record map');
  const entries = Object.entries(snapshot.entries);
  assert(entries.length <= 10000, 'too many records');
  if (snapshot.mode === 'individual') assert(entries.length === 1 && entries[0][0].startsWith('interview:'), 'individual backup must contain exactly one interview');
  for (const [key, value] of entries) {
    assert(typeof key === 'string' && key.length < 200 && !['__proto__', 'constructor', 'prototype'].includes(key), 'invalid record key');
    if (key.startsWith('interview:')) validateInterview(value, key.slice('interview:'.length));
    else if (key === 'privateGuidance') {
      assert(isObject(value), 'invalid private guidance map');
      assert(Object.keys(value).length <= 1000, 'too many private guidance records');
      for (const [id, record] of Object.entries(value)) {
        assert(questionId(id) && isObject(record) && record.question_id === id && typeof record.question_text === 'string', 'invalid private guidance link ' + id);
        for (const field of ['expected_answer', 'acceptable_alternatives', 'suggested_follow_up', 'critical_red_flags', 'key_technical_points', 'evaluation_guidance'])
          assert(typeof record[field] === 'string' && record[field].length <= 12000, `invalid ${field} for ${id}`);
      }
    } else if (key === 'settings') {
      assert(isObject(value) && typeof value.signatureDataUrl === 'string', 'invalid local settings');
      assert(value.signatureDataUrl.length <= 6000000, 'oversized local signature');
    } else throw new Error('Backup validation: unexpected record key ' + key.slice(0, 60));
  }
  return snapshot;
}

export class Vault {
  constructor() { this.db = null; this.key = null; this.failed = 0; }
  async connect() { this.db = await openDB(); return !!(await getOne(this.db, 'meta', 'vault')); }
  get unlocked() { return !!this.key; }
  async setup(pin) {
    if (!/^\d{4}$/.test(pin)) throw new Error('PIN must contain exactly four digits.');
    if (await getOne(this.db, 'meta', 'vault')) throw new Error('Vault already exists.');
    const salt = random(16), key = await derive(pin, salt);
    const verifier = await seal(key, { check: 'CE_UNLOCK_REV2_V1' }, 'verifier');
    const tx = this.db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ salt: b64(salt), iterations: ITERATIONS, verifier, created: new Date().toISOString() }, 'vault');
    await txDone(tx); this.key = key;
  }
  async unlock(pin) {
    if (!/^\d{4}$/.test(pin)) throw new Error('Enter the 4-digit PIN.');
    if (this.failed >= 5) await new Promise(resolve => setTimeout(resolve, 2500));
    const meta = await getOne(this.db, 'meta', 'vault');
    if (!meta) throw new Error('Vault not set up.');
    try {
      const key = await derive(pin, un64(meta.salt), meta.iterations);
      const check = await unseal(key, meta.verifier, 'verifier');
      if (check.check !== 'CE_UNLOCK_REV2_V1') throw new Error('Invalid PIN');
      this.key = key; this.failed = 0;
    } catch { this.failed++; throw new Error('Incorrect PIN or damaged CE vault.'); }
  }
  lock() { this.key = null; }
  guard() { if (!this.key) throw new Error('Vault is locked'); }
  async get(id, defaultValue = null) { this.guard(); const stored = await getOne(this.db, 'sealed', id); return stored ? unseal(this.key, stored, id) : defaultValue; }
  async set(id, value) { this.guard(); const stored = await seal(this.key, value, id); const tx = this.db.transaction('sealed', 'readwrite'); tx.objectStore('sealed').put(stored, id); await txDone(tx); }
  async del(id) { this.guard(); const tx = this.db.transaction('sealed', 'readwrite'); tx.objectStore('sealed').delete(id); await txDone(tx); }
  async ids() { this.guard(); const tx = this.db.transaction('sealed', 'readonly'); return req(tx.objectStore('sealed').getAllKeys()); }
  async snapshot() { this.guard(); const ids = await this.ids(), entries = {}; for (const id of ids) entries[id] = await this.get(id); return { schemaVersion: 1, bankId: 'FORM-001-CE-REV2-2027-12', entries }; }
  async writeMany(entries, replace = false) {
    this.guard(); const encrypted = {};
    for (const [id, value] of Object.entries(entries)) encrypted[id] = await seal(this.key, value, id);
    const tx = this.db.transaction('sealed', 'readwrite'), store = tx.objectStore('sealed');
    if (replace) store.clear();
    for (const [id, value] of Object.entries(encrypted)) store.put(value, id);
    await txDone(tx);
  }
  async verifyPin(pin) {
    const meta = await getOne(this.db, 'meta', 'vault');
    try { const key = await derive(pin, un64(meta.salt), meta.iterations); const check = await unseal(key, meta.verifier, 'verifier'); if (check.check !== 'CE_UNLOCK_REV2_V1') throw 0; }
    catch { throw new Error('Incorrect PIN.'); }
    return true;
  }
  async createBackup(pin, mode = 'complete', selectedId) {
    this.guard(); await this.verifyPin(pin);
    let snapshot = await this.snapshot();
    if (mode === 'individual') {
      const key = 'interview:' + selectedId;
      if (!snapshot.entries[key]) throw new Error('Interview not found');
      snapshot = { schemaVersion: 1, bankId: snapshot.bankId, mode: 'individual', entries: { [key]: snapshot.entries[key] } };
    } else { snapshot.mode = 'complete'; }
    const salt = random(16), key = await derive(pin, salt), body = await seal(key, snapshot, 'export');
    return { format: 'CE-ENCRYPTED-JSON', version: 1, mode, salt: b64(salt), iterations: ITERATIONS, created: new Date().toISOString(), body };
  }
  async readBackup(object, pin) {
    if (!object || object.format !== 'CE-ENCRYPTED-JSON' || object.version !== 1) throw new Error('Unsupported encrypted CE backup');
    if (!Number.isInteger(object.iterations) || object.iterations < 100000 || object.iterations > 3000000) throw new Error('Backup validation: invalid KDF cost');
    if (typeof object.salt !== 'string' || object.salt.length > 100 || !isObject(object.body) || typeof object.body.ct !== 'string' || object.body.ct.length > 40000000) throw new Error('Backup validation: invalid encrypted body');
    const key = await derive(pin, un64(object.salt), object.iterations);
    let snapshot;
    try { snapshot = await unseal(key, object.body, 'export'); } catch { throw new Error('Incorrect backup PIN or damaged file'); }
    validateSnapshot(snapshot);
    if (snapshot.mode !== object.mode || snapshot.bankId !== 'FORM-001-CE-REV2-2027-12') throw new Error('Backup validation: mode or CE bank ID mismatch');
    return snapshot;
  }
  async changePin(oldPin, newPin) {
    this.guard(); await this.verifyPin(oldPin);
    if (!/^\d{4}$/.test(newPin)) throw new Error('New PIN must contain exactly four digits.');
    const entries = (await this.snapshot()).entries;
    const salt = random(16), key = await derive(newPin, salt);
    const meta = { salt: b64(salt), iterations: ITERATIONS, verifier: await seal(key, { check: 'CE_UNLOCK_REV2_V1' }, 'verifier'), changed: new Date().toISOString() };
    const encrypted = {};
    for (const [id, value] of Object.entries(entries)) encrypted[id] = await seal(key, value, id);
    const tx = this.db.transaction(['meta', 'sealed'], 'readwrite');
    tx.objectStore('meta').put(meta, 'vault');
    const store = tx.objectStore('sealed'); store.clear();
    for (const [id, value] of Object.entries(encrypted)) store.put(value, id);
    await txDone(tx); this.key = key;
  }
}

export const vault = new Vault();
