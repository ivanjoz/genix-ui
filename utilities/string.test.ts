import { describe, expect, it } from 'bun:test'
import { normalizeStringN, splitInTwoBalancedLines } from './string'

// One unit per character: enough to check where the break lands.
const charWidth = (line: string) => line.length

describe('splitInTwoBalancedLines', () => {
	it('keeps a text that fits on one line', () => {
		expect(splitInTwoBalancedLines('short text', 20, charWidth)).toEqual(['short text'])
	})

	it('breaks at the space that leaves both lines closest in width', () => {
		expect(splitInTwoBalancedLines('aaaa bbbb cc dddddd', 12, charWidth)).toEqual(['aaaa bbbb', 'cc dddddd'])
	})

	it('cannot split a single word', () => {
		expect(splitInTwoBalancedLines('unbreakable', 4, charWidth)).toEqual(['unbreakable'])
	})
})

describe('normalizeStringN', () => {
	it('normalizes names for stable lookup keys', () => {
		expect(normalizeStringN('  Café del Niño - 2  ')).toBe('cafe_del_nino_2_')
	})

	it('preserves numbers and rejects unsupported values', () => {
		expect(normalizeStringN(42)).toBe('42')
		expect(normalizeStringN(null)).toBe('')
	})
})
