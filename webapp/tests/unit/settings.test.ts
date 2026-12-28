import { expect, test } from 'vitest'
import { restore } from '../../src/app/settings.ts'

test('默认只在会后写纪要、不翻译，旧设置照样能读', () => {
  expect(restore()).toMatchObject({ notesWhen: 'after', translate: false })
  expect(restore({ autoNotes: true }).notesWhen).toBe('after')
  expect(restore({ autoNotes: false }).notesWhen).toBe('off')
  expect(restore({ autoNotes: false, notesWhen: 'live' }).notesWhen).toBe('live')
  expect(restore({ autoNotes: true })).not.toHaveProperty('autoNotes')
})
