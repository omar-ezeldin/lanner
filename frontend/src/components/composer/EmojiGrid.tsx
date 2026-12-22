import { useState } from 'react';

const GROUPS: Array<[string, string]> = [
  ['Smileys', '😀 😃 😄 😁 😅 😂 🤣 😊 🙂 🙃 😉 😍 🥰 😘 😋 😜 🤪 🤗 🤔 🤨 😐 🙄 😏 😴 😌 😔 😢 😭 😤 😠 😡 🤯 😳 🥺 😱 😰 😬 🫠 🫡 🤝 😷 🤒 😎 🥳 🤓 😇'],
  ['Hands and hearts', '👍 👎 👌 ✌️ 🤞 👋 👏 🙌 🙏 💪 🫶 👀 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💯 🔥 ✨ 🎉'],
  ['Life', '☕ 🍕 🍔 🍟 🥙 🍰 🎂 🍎 ⚽ 🏀 🎮 🎧 🎬 📚 💻 📱 📸 💡 🔑 🚗 🚇 ✈️ 🏠 🎓 💼 💰 🛒 ⏰ 📅 📍'],
  ['Nature and signs', '☀️ 🌙 ⭐ 🌧️ ❄️ 🌊 🌹 🌴 🐱 🐶 🦅 🪶 ✅ ❌ ❓ ❗ ⚠️ 🚀'],
];
const RECENT_KEY = 'lanner.recent-emoji';

function recentEmoji(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((e) => typeof e === 'string') : [];
  } catch {
    return [];
  }
}

export function EmojiGrid({ onPick }: { onPick: (emoji: string) => void }) {
  const [recent] = useState(recentEmoji);
  const pick = (emoji: string) => {
    const next = [emoji, ...recentEmoji().filter((e) => e !== emoji)].slice(0, 16);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // Private window: no recent ones, nothing else is lost
    }
    onPick(emoji);
  };
  const groups: Array<[string, string[]]> = GROUPS.map(([name, list]) => [name, list.split(' ')]);
  if (recent.length > 0) groups.unshift(['Used lately', recent]);
  return (
    <div className="h-[272px] w-[304px] overflow-y-auto overscroll-contain">
      {groups.map(([name, list]) => (
        <section key={name} aria-label={name}>
          <h3 className="px-1.5 pt-2 pb-1 text-[12px] font-semibold text-ink2">{name}</h3>
          <div className="grid grid-cols-8">
            {list.map((emoji) => (
              <button
                key={emoji}
                type="button"
                role="menuitem"
                aria-label={emoji}
                onClick={() => pick(emoji)}
                className="press flex h-9 items-center justify-center rounded-lg text-[21px] leading-none outline-none hover:bg-hover focus-visible:bg-hover"
              >
                {emoji}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
