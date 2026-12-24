// One emoji as it is seen: a flag, a key such as 1️⃣, or a picture with its skin colour and what is joined to it
const PICTURE = '\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier}|[\\u{E0020}-\\u{E007F}])*';
const ONE = `(?:\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|${PICTURE}(?:\\u200D${PICTURE})*)`;
const FEW = new RegExp(`^\\s*(?:${ONE}\\s*){1,3}$`, 'u');

/** Nothing but one, two or three emoji: they are shown large. */
export const isFewEmoji = (text: string): boolean => text.length < 120 && FEW.test(text);
