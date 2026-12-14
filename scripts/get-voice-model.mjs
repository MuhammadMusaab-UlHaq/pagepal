// Downloads the speech-to-text model (Whisper tiny, English, quantized: about 45 MB) into vendor/whisper, once.
// The browser then loads it from this laptop's PagePal server, so speaking to the buddy never sends audio
// anywhere. This script is the only thing that fetches it from the internet, and only when run by hand.
//
// Pinned to one revision, and the two model files are checked against their SHA-256, so every laptop in the
// study runs exactly the same model.
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const REPO = 'onnx-community/whisper-tiny.en'
const REVISION = '794207fec2761281fe63a23a94b7e9f53a4efbc1'
const TARGET = join(import.meta.dirname, '..', 'vendor', 'whisper', 'whisper-tiny.en')

// sha256 only for the large files; the small JSON ones are pinned by the revision alone.
const FILES = [
  { path: 'config.json' },
  { path: 'generation_config.json' },
  { path: 'preprocessor_config.json' },
  { path: 'tokenizer.json' },
  { path: 'tokenizer_config.json' },
  {
    path: 'onnx/encoder_model_quantized.onnx',
    size: 10124993,
    sha256: 'e93ec822f16a8fd264e7de972ad17d615ea7334b75a52d54c50c2e18dd503a25',
  },
  {
    path: 'onnx/decoder_model_merged_quantized.onnx',
    size: 30718858,
    sha256: 'c0592d0749413c960569e1c7fb806b060d5d18f3ebad4a95cbf9a77dc6e9be52',
  },
]

async function sha256Of(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex')
}

async function alreadyThere(file, { size, sha256 }) {
  try {
    const info = await stat(file)
    if (size !== undefined && info.size !== size) return false
    return sha256 === undefined || (await sha256Of(file)) === sha256
  } catch {
    return false
  }
}

async function download(entry) {
  const file = join(TARGET, entry.path)
  if (await alreadyThere(file, entry)) {
    console.log(`  ${entry.path}: already there`)
    return
  }
  await mkdir(dirname(file), { recursive: true })
  const url = `https://huggingface.co/${REPO}/resolve/${REVISION}/${entry.path}`
  const response = await fetch(url)
  if (!response.ok || !response.body) throw new Error(`${entry.path}: download failed (HTTP ${response.status})`)
  const partial = `${file}.part`
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
  if (entry.sha256 !== undefined && (await sha256Of(partial)) !== entry.sha256) {
    await rm(partial, { force: true })
    throw new Error(`${entry.path}: the downloaded file doesn't match the expected one, so it was deleted`)
  }
  await rename(partial, file)
  console.log(`  ${entry.path}: done`)
}

console.log(`Getting the speech model into ${TARGET}`)
try {
  for (const entry of FILES) await download(entry)
  console.log('Done. Reload PagePal in the browser and the Speak buttons will show.')
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : error}`)
  console.error('Check the internet connection and run npm run get-voice-model again.')
  process.exitCode = 1
}
