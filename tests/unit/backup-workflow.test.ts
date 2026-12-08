import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

const wf = parse(readFileSync('.github/workflows/backup.yml', 'utf8'))
const steps: Record<string, unknown>[] = wf.jobs.backup.steps
const text = readFileSync('.github/workflows/backup.yml', 'utf8')

describe('backup workflow', () => {
  it('runs daily at 21:30 UTC and can be started by hand', () => {
    // `on` stays a string key with the yaml package (YAML 1.2).
    expect(wf.on.schedule).toEqual([{ cron: '30 21 * * *' }])
    expect(wf.on).toHaveProperty('workflow_dispatch')
  })

  it('runs only when the repository is private', () => {
    expect(wf.jobs.backup.if).toBe('github.event.repository.private')
  })

  it('dumps with the SUPABASE_DB_URL secret in custom format, no owners', () => {
    expect(text).toContain('secrets.SUPABASE_DB_URL')
    expect(text).toContain('pg_dump "$SUPABASE_DB_URL" --no-owner --format=custom')
    expect(text).toContain('postgresql-client-17')
    expect(text).toContain('TZ=Asia/Kolkata date +%F')
  })

  it('uploads an artifact named db-YYYY-MM-DD kept for 30 days', () => {
    const upload = steps.find((s) => String(s.uses).startsWith('actions/upload-artifact'))
    expect(upload).toBeDefined()
    const w = (upload as { with: Record<string, unknown> }).with
    expect(w['retention-days']).toBe(30)
    expect(String(w.name)).toMatch(/^db-\$\{\{ ?steps\.\w+\.outputs\.date ?\}\}$/)
    expect(w['if-no-files-found']).toBe('error')
  })
})
