package text

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	// DirLTR indicates left-to-right reading direction.
	DirLTR = "ltr"
	// DirRTL indicates right-to-left reading direction.
	DirRTL = "rtl"
)

var (
	leadingURLRegex     = regexp.MustCompile(`^(?i)(?:https?://|www\.)[^\s<>)"']+`)
	leadingMentionRegex = regexp.MustCompile(`^@[\p{L}\p{N}_.-]+`)
)

// isRTLRune reports whether r falls in a strong RTL script range:
// Hebrew, Arabic, Syriac, Thaana, NKo, Samaritan, Mandaic, Arabic Ext-A/B,
// Hebrew & Arabic Presentation Forms, and Arabic Mathematical Alphabetic Symbols.
func isRTLRune(r rune) bool {
	return (r >= 0x0590 && r <= 0x08FF) ||
		(r >= 0xFB1D && r <= 0xFDFF) ||
		(r >= 0xFE70 && r <= 0xFEFE) ||
		(r >= 0x1EE00 && r <= 0x1EEFF)
}

// isArabicRune reports whether r belongs to the Arabic script.
func isArabicRune(r rune) bool {
	return (r >= 0x0600 && r <= 0x06FF) ||
		(r >= 0x0750 && r <= 0x077F) ||
		(r >= 0x0870 && r <= 0x08FF) ||
		(r >= 0xFB50 && r <= 0xFDFF) ||
		(r >= 0xFE70 && r <= 0xFEFE) ||
		(r >= 0x1EE00 && r <= 0x1EEFF)
}

// isArabicDiacritic reports whether r is an Arabic harakat / combining mark.
func isArabicDiacritic(r rune) bool {
	return (r >= 0x064B && r <= 0x065F) || r == 0x0670
}

// stripLeadingPrefixes mirrors frontend/src/lib/bidi.ts stripLeadingPrefixes.
// It repeatedly removes leading whitespace, URLs, @mentions, numbers, emoji,
// punctuation, and standalone '@' characters.
func stripLeadingPrefixes(input string) string {
	rest := input
	for len(rest) > 0 {
		changed := false

		// 1. Leading whitespace
		trimmed := strings.TrimLeftFunc(rest, unicode.IsSpace)
		if len(trimmed) != len(rest) {
			rest = trimmed
			changed = true
		}
		if len(rest) == 0 {
			break
		}

		// 2. Leading URL
		if loc := leadingURLRegex.FindStringIndex(rest); loc != nil && loc[1] > 0 {
			rest = rest[loc[1]:]
			changed = true
			continue
		}

		// 3. Leading @mention
		if loc := leadingMentionRegex.FindStringIndex(rest); loc != nil && loc[1] > 0 {
			rest = rest[loc[1]:]
			changed = true
			continue
		}

		// 4. Leading non-letter, non-'@' characters (digits, punctuation, emoji, symbols)
		i := 0
		for i < len(rest) {
			r, size := utf8.DecodeRuneInString(rest[i:])
			if unicode.IsLetter(r) || r == '@' {
				break
			}
			i += size
		}
		if i > 0 {
			rest = rest[i:]
			changed = true
			continue
		}

		// 5. Standalone '@' not starting a mention
		if strings.HasPrefix(rest, "@") {
			rest = rest[1:]
			changed = true
			continue
		}

		if !changed {
			break
		}
	}

	return rest
}

// DetectDirection detects natural reading direction ("rtl" or "ltr") using
// the first strong directional letter after stripping leading whitespace, URLs,
// @mentions, numbers, emoji, and punctuation. Matches frontend/src/lib/bidi.ts.
func DetectDirection(text string) string {
	if text == "" {
		return DirLTR
	}

	candidate := stripLeadingPrefixes(text)
	for _, r := range candidate {
		if !unicode.IsLetter(r) {
			continue
		}
		if isRTLRune(r) {
			return DirRTL
		}
		return DirLTR
	}

	return DirLTR
}

// ContainsArabic reports whether text contains any Arabic script rune.
func ContainsArabic(text string) bool {
	for _, r := range text {
		if isArabicRune(r) {
			return true
		}
	}
	return false
}

// NormalizeSearchText normalizes English and Arabic text for forgiving,
// diacritic-insensitive FTS5 indexing and querying:
//   - lowercases letters
//   - strips Arabic harakat (\u064B-\u065F, \u0670) and Tatweel (\u0640)
//   - normalizes [أإآٱ] -> ا
//   - normalizes ى -> ي
//   - normalizes ة -> ه
func NormalizeSearchText(text string) string {
	if text == "" {
		return ""
	}

	var b strings.Builder
	b.Grow(len(text))

	for _, r := range text {
		if isArabicDiacritic(r) || r == 0x0640 {
			continue
		}
		switch r {
		case 'أ', 'إ', 'آ', 'ٱ':
			r = 'ا'
		case 'ى':
			r = 'ي'
		case 'ة':
			r = 'ه'
		default:
			r = unicode.ToLower(r)
		}
		b.WriteRune(r)
	}

	return strings.TrimSpace(b.String())
}

// BuildSnippet returns a contextual excerpt around the first matching token
// while never cutting Arabic combining diacritics away from their base letter.
func BuildSnippet(text, rawQuery string) string {
	trimmed := strings.TrimSpace(text)
	runes := []rune(trimmed)
	const maxLen = 120
	if len(runes) <= maxLen {
		return trimmed
	}

	var normBuf strings.Builder
	normToOrig := make([]int, 0, len(runes))
	for origIdx, r := range runes {
		if isArabicDiacritic(r) || r == 0x0640 {
			continue
		}
		switch r {
		case 'أ', 'إ', 'آ', 'ٱ':
			r = 'ا'
		case 'ى':
			r = 'ي'
		case 'ة':
			r = 'ه'
		default:
			r = unicode.ToLower(r)
		}
		normBuf.WriteRune(r)
		normToOrig = append(normToOrig, origIdx)
	}

	normRunes := []rune(normBuf.String())
	tokens := strings.Fields(NormalizeSearchText(rawQuery))
	idx := -1
	tokenLen := 0
	if len(tokens) > 0 {
		first := []rune(tokens[0])
		tokenLen = len(first)
		idx = indexRunes(normRunes, first)
	}

	if idx < 0 || idx >= len(normToOrig) {
		end := maxLen - 3
		for end < len(runes) && isArabicDiacritic(runes[end]) {
			end++
		}
		return string(runes[:end]) + "…"
	}

	origStart := normToOrig[idx]
	lastNorm := idx + tokenLen - 1
	if lastNorm >= len(normToOrig) {
		lastNorm = len(normToOrig) - 1
	}
	origEnd := normToOrig[lastNorm] + 1

	start := origStart - 32
	if start < 0 {
		start = 0
	}
	for start > 0 && isArabicDiacritic(runes[start]) {
		start--
	}

	end := origEnd + 64
	if end > len(runes) {
		end = len(runes)
	}
	for end < len(runes) && isArabicDiacritic(runes[end]) {
		end++
	}

	var out strings.Builder
	if start > 0 {
		out.WriteRune('…')
	}
	out.WriteString(string(runes[start:end]))
	if end < len(runes) {
		out.WriteRune('…')
	}
	return out.String()
}

func indexRunes(haystack, needle []rune) int {
	if len(needle) == 0 || len(needle) > len(haystack) {
		return -1
	}
	for i := 0; i <= len(haystack)-len(needle); i++ {
		matched := true
		for j := range needle {
			if haystack[i+j] != needle[j] {
				matched = false
				break
			}
		}
		if matched {
			return i
		}
	}
	return -1
}
