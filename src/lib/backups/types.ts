/** Lo que una copia protege, para decidir si un fichero SQLite está cubierto (coverage.ts). */
export type Covers =
  | { type: 'volume'; volume: string }
  // `host`: servidor de donde sale la carpeta; null = el que aloja Zerobyte, y `base` es la ruta dentro de su contenedor
  | { type: 'path'; host: string | null; base: string; include: string[]; exclude: string[] }
  // se copia algo que Central no sabe situar: nunca cuenta como cubierto
  | { type: 'unknown' }

/** Una copia tal como la da Dokploy o Zerobyte, ya sin nada secreto. */
export type ReadBackup = {
  externalId: string
  kind: 'database' | 'volume' | 'files'
  name: string
  engine?: string | null
  group?: string | null
  /** Nombres con los que buscar el proyecto en Central si el contenedor no lo dice. */
  names: string[]
  appName?: string | null
  destination?: string | null
  schedule?: string | null
  status: 'ok' | 'error' | 'running' | 'never' | 'disabled' | 'missing'
  lastAt?: Date | null
  lastOkAt?: Date | null
  lastError?: string | null
  size?: number | null
  covers?: Covers
}

export type BackupSource = { url: string; apiKey: string; cfId?: string; cfSecret?: string }
