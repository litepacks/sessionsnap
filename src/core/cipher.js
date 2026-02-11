/**
 * Cipher — AES-256-GCM encrypt/decrypt using Node.js built-in crypto.
 * No external dependencies.
 *
 * Binary format: [16 bytes salt][12 bytes IV][16 bytes authTag][...ciphertext...]
 * Key derivation: PBKDF2(passphrase, salt, 100000, 32, 'sha256')
 */

import { randomBytes, pbkdf2Sync, createCipheriv, createDecipheriv } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const PBKDF2_ITERATIONS = 100000;
const KEY_LENGTH = 32;
const DIGEST = 'sha256';

/**
 * Derive a 256-bit AES key from a passphrase and salt.
 */
function deriveKey(passphrase, salt) {
  return pbkdf2Sync(passphrase, salt, PBKDF2_ITERATIONS, KEY_LENGTH, DIGEST);
}

/**
 * Encrypt a plaintext string with a passphrase.
 * @param {string} plaintext - The data to encrypt
 * @param {string} passphrase - The encryption passphrase
 * @returns {Buffer} Binary bundle: salt + iv + authTag + ciphertext
 */
export function encrypt(plaintext, passphrase) {
  const salt = randomBytes(SALT_LENGTH);
  const iv = randomBytes(IV_LENGTH);
  const key = deriveKey(passphrase, salt);

  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf-8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  // Pack: salt(16) + iv(12) + authTag(16) + ciphertext
  return Buffer.concat([salt, iv, authTag, encrypted]);
}

/**
 * Decrypt a binary bundle with a passphrase.
 * @param {Buffer} bundle - The encrypted bundle (salt + iv + authTag + ciphertext)
 * @param {string} passphrase - The decryption passphrase
 * @returns {string} The decrypted plaintext
 * @throws {Error} If decryption fails (wrong key or corrupted data)
 */
export function decrypt(bundle, passphrase) {
  if (bundle.length < SALT_LENGTH + IV_LENGTH + TAG_LENGTH + 1) {
    throw new Error('Invalid encrypted bundle: too short');
  }

  const salt = bundle.subarray(0, SALT_LENGTH);
  const iv = bundle.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
  const authTag = bundle.subarray(SALT_LENGTH + IV_LENGTH, SALT_LENGTH + IV_LENGTH + TAG_LENGTH);
  const ciphertext = bundle.subarray(SALT_LENGTH + IV_LENGTH + TAG_LENGTH);

  const key = deriveKey(passphrase, salt);

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  try {
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return decrypted.toString('utf-8');
  } catch {
    throw new Error('Decryption failed: wrong key or corrupted data');
  }
}
