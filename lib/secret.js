/**
 * 主机凭据的本地加密存储（AES-256-GCM）。
 *
 * 密钥在 %DSH_HOME%/shanhai-host/secret.key（32 字节随机数，首次使用时生成，
 * 权限尽量 0600）。密文格式 enc1.<iv>.<tag>.<ciphertext>（base64url）。
 * 手工编辑数据文件直接写明文密码也可以，读取时按明文接受，下次保存自动转密文。
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

const PREFIX = 'enc1'

/** 读取或初始化密钥文件，返回 32 字节 key。 */
export async function ensureSecretKey(file) {
  let raw = ''
  try {
    raw = await readFile(file, 'utf8')
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err
  }
  const trimmed = raw.trim()
  if (/^[0-9a-f]{64}$/i.test(trimmed)) return Buffer.from(trimmed, 'hex')
  const key = randomBytes(32)
  await writeFile(file, `${key.toString('hex')}\n`, { encoding: 'utf8', mode: 0o600 })
  return key
}

/** 加密文本；空串原样返回空串（表示未设置密码）。 */
export function encryptSecret(key, text) {
  const plain = String(text ?? '')
  if (!plain) return ''
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const join = (buf) => buf.toString('base64url')
  return [PREFIX, join(iv), join(cipher.getAuthTag()), join(ct)].join('.')
}

/** 解密文本；不带 enc1 前缀的内容按手写明文对待。 */
export function decryptSecret(key, blob) {
  const text = String(blob ?? '')
  if (!text) return ''
  if (!text.startsWith(`${PREFIX}.`)) return text
  const [, ivPart, tagPart, ctPart] = text.split('.')
  if (!ivPart || !tagPart || !ctPart) throw new Error('密码密文格式不完整，请重新保存主机')
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivPart, 'base64url'))
    decipher.setAuthTag(Buffer.from(tagPart, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(ctPart, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    throw new Error('密码解密失败：密钥文件与密文不匹配（secret.key 被更换过？），请重新编辑该主机保存密码')
  }
}
