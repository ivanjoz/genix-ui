export const normalizeStringN = (value: unknown): string => {
	if (typeof value === 'number') return String(value)
	if (typeof value !== 'string') return ''

	// Keep lookup keys aligned with backends that use the same compact name normalization.
	const normalizedCharsByAccent: Record<string, string> = {
		'á': 'a',
		'é': 'e',
		'í': 'i',
		'ó': 'o',
		'ú': 'u',
		'ñ': 'n',
	}
	const lowerCasedText = value.toLowerCase()
	let normalizedString = ''

	for (const currentChar of lowerCasedText) {
		const charCode = currentChar.charCodeAt(0)
		const isAsciiDigit = charCode > 47 && charCode < 58
		const isAsciiLowerCaseLetter = charCode > 96 && charCode < 123
		const isUnderscore = charCode === 95

		if (isAsciiDigit || isAsciiLowerCaseLetter || isUnderscore) {
			normalizedString += currentChar
			continue
		}

		const isWordSeparator = charCode === 32 || charCode === 160 || charCode === 45
		if (isWordSeparator) {
			const lastChar = normalizedString[normalizedString.length - 1]
			if (normalizedString.length > 0 && lastChar !== '_') {
				normalizedString += '_'
			}
			continue
		}

		const normalizedAccentChar = normalizedCharsByAccent[currentChar]
		if (normalizedAccentChar) {
			normalizedString += normalizedAccentChar
		}
	}

	return normalizedString
}

/**
 * Splits a text that does not fit in `maxWidth` into two lines of near-equal width, breaking at the
 * space that makes the wider line narrowest, so a shrink-to-fit box hugs the text. CSS
 * `text-wrap: balance` evens the lines but leaves the box at its full width.
 * `measureWidth` returns a string's rendered width in the same unit as `maxWidth`.
 */
export const splitInTwoBalancedLines = (text: string, maxWidth: number, measureWidth: (line: string) => number): string[] => {
	const words = text.trim().split(/\s+/)
	if (words.length < 2 || measureWidth(words.join(' ')) <= maxWidth) return [words.join(' ')]

	let bestLines = [words.join(' ')]
	let bestWidth = Infinity
	for (let breakIndex = 1; breakIndex < words.length; breakIndex++) {
		const lines = [words.slice(0, breakIndex).join(' '), words.slice(breakIndex).join(' ')]
		const widerLineWidth = Math.max(measureWidth(lines[0]), measureWidth(lines[1]))
		if (widerLineWidth < bestWidth) { bestWidth = widerLineWidth; bestLines = lines }
	}
	return bestLines
}
