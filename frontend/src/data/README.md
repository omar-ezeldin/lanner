`emoji.json`: every emoji with its short names and search words, made from
[emojibase-data](https://github.com/milesj/emojibase) 18.0.0 (MIT, Miles Johnson): the English list
up to emoji version 17, short names from its `github` and `emojibase` sets. After the words come its
group (0 to 8, in the order of the emoji window), 1 if it takes a skin colour, and 1 if it is newer
than version 15: those are only offered where they can be drawn (`lib/emojiList.ts`).
