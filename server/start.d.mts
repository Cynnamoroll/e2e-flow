export function startLocal(options?: { port?: number; dev?: boolean }): Promise<{
  origin: string
  close: () => Promise<void>
}>
