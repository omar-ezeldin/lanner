/** Names in a group, on the incoming bubble. Each is 4.5:1 or more there, lit up too, and in a quote. */
const NAMES_DARK = ['#f0a08a', '#e2bb74', '#74cfa8', '#bfa9e0', '#86bdf0', '#6fc7cf', '#f19fc6', '#b5cf6f', '#a9b4ff', '#d8c3ad'] as const;
const NAMES_LIGHT = ['#a0452c', '#7d5712', '#1f7050', '#674a94', '#23609c', '#1c6670', '#9c2f68', '#4f6714', '#4549b0', '#6d5a48'] as const;
const COUNT = NAMES_DARK.length;

/** Who has which colour, in each group. Once given it stays: nobody changes colour while you read. */
const given = new Map<string, Map<string, number>>();

const wish = (id: string) => {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return hash % COUNT;
};

/** People new in a group get the colour of their own if it is free, or else the next one that fewest have. */
export function giveColours(group: string, people: Iterable<string>): Map<string, number> {
  let colours = given.get(group);
  if (!colours) given.set(group, (colours = new Map()));
  const fresh = [...new Set(people)].filter((id) => !colours.has(id)).sort();
  if (fresh.length === 0) return colours;
  const used = new Array<number>(COUNT).fill(0);
  for (const at of colours.values()) used[at]! += 1;
  // First everybody whose own colour is free, so that a clash moves as few as possible
  const later = fresh.filter((id) => {
    const at = wish(id);
    if (used[at]! > 0) return true;
    colours.set(id, at);
    used[at]! += 1;
    return false;
  });
  for (const id of later) {
    const least = Math.min(...used);
    let at = wish(id);
    while (used[at]! > least) at = (at + 1) % COUNT;
    colours.set(id, at);
    used[at]! += 1;
  }
  return colours;
}

export function nameColour(group: string, id: string, dark: boolean): string {
  return (dark ? NAMES_DARK : NAMES_LIGHT)[giveColours(group, [id]).get(id)!]!;
}

/** Colours belong to a group of one account. */
export const colourGroup = (m: { accountId: string; chatId: string }) => `${m.accountId}/${m.chatId}`;
