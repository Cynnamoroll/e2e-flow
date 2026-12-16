import type { Run } from '../shared/schema'
import { RunMap, type MapProps } from './RunMap'

export function PhoneMap(props: MapProps & { run: Run }) {
  return <RunMap {...props} phone/>
}
