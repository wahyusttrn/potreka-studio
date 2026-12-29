import { useState } from 'react'
import { t } from '../lib/text'
import { Button } from './ui'

/** The login details for a studio, ready to paste into WhatsApp. Shown once: the password isn't stored anywhere. */
export function LoginMessage({ title, message }: { title: string; message: string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    await navigator.clipboard.writeText(message)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className="space-y-3 rounded-xl bg-cobalt-tint p-5">
      <p className="font-display text-xl leading-6 font-bold">{title}</p>
      <p className="text-[15px] leading-5 text-ink">{t.platform.sendThis}</p>
      <pre className="overflow-x-auto rounded-lg bg-white p-4 font-sans text-[15px] leading-6 whitespace-pre-wrap text-ink ring-1 ring-line ring-inset">
        {message}
      </pre>
      <Button variant="secondary" onClick={copy}>
        {copied ? t.platform.copied : t.platform.copyMessage}
      </Button>
    </div>
  )
}
