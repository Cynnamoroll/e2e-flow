'use client'

import { useSyncExternalStore, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import Dashboard from '../../app/Dashboard'
import type { History } from '../../app/useRunHistory'
import { usePhone } from '../../src/Phone'
import styles from './landing.module.css'

function subscribe(update: () => void) {
  window.addEventListener('hashchange', update)
  return () => window.removeEventListener('hashchange', update)
}

function inSample() {
  return /^#(map|issues|runs)(\?|$)/.test(location.hash)
}

type Props = { children: ReactNode; history: History }

export default function Guest({ children, history }: Props) {
  const sample = useSyncExternalStore(subscribe, inSample, () => false)
  const phone = usePhone()
  if (!sample) return children
  const notice = <span className={styles.notice}>Read-only sample</span>
  return <Dashboard initialHistory={history}
    samplePicker={
      <div className={styles.picker} data-example-picker>
        <span className={styles.name}>{history.runs[0].project}</span>
        {phone && notice}
      </div>
    }
    sampleTools={
      <div className={styles.tools} data-sample-tools>
        {!phone && notice}
        <a href="/"><ArrowLeft size={16}/>Home</a>
      </div>
    }/>
}
