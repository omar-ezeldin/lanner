/** A new message, as the program hands it to its notification window (desktop/cards.go). */
export interface NoticeCard {
  style: 'card' | 'pill';
  place: 'bottom-right' | 'top-right' | 'top' | 'bottom-left';
  seconds: number;
  dark: boolean;
  accountId: string;
  /** Empty: only a sample. */
  chatId: string;
  title: string;
  text: string;
  avatarUrl?: string;
  isGroup: boolean;
  /** Only somebody else can write in this chat. */
  noReply?: boolean;
}

export interface NoticeOrder {
  do?: 'add' | 'clear' | 'drop';
  /** With 'drop' only its account and chat. */
  card?: NoticeCard;
}

type Ask =
  | { do: 'next' | 'hide' | 'type' | 'preview' }
  | { do: 'size'; width: number; height: number }
  | { do: 'open' | 'gone'; accountId: string; chatId: string };

async function post(path: string, body: unknown): Promise<Response> {
  const answer = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!answer.ok) throw new Error(`The app answered ${answer.status}`);
  return answer;
}

/** Every screen has a window of its own; this is the name of this one. */
const face = typeof location === 'undefined' ? '' : (new URLSearchParams(location.search).get('face') ?? '');

export async function askNotice(ask: Ask): Promise<void> {
  await post('/api/desktop/notice', { ...ask, face });
}

/** Tells every order as it comes, until stopped. */
export function listenForNotices(tell: (order: NoticeOrder) => void): () => void {
  let on = true;
  void (async () => {
    while (on) {
      try {
        const order = (await (await post('/api/desktop/notice', { do: 'next', face })).json()) as NoticeOrder;
        if (on) tell(order);
      } catch {
        await new Promise((go) => setTimeout(go, 1000));
      }
    }
  })();
  return () => {
    on = false;
  };
}

type Chat = Pick<NoticeCard, 'accountId' | 'chatId'>;

export async function readFromNotice({ accountId, chatId }: Chat): Promise<void> {
  await post('/api/chats/read', { accountId, chatId });
}

export async function answerFromNotice({ accountId, chatId }: Chat, body: string): Promise<void> {
  await post('/api/messages', { accountId, chatId, kind: 'text', body, keepDraft: true });
  // It is sent. An error here would ask for it again
  await readFromNotice({ accountId, chatId }).catch(() => {});
}

export async function muteFromNotice({ accountId, chatId }: Chat, minutes: number): Promise<void> {
  await post('/api/chats/mute', { accountId, chatId, muted: true, mutedUntil: new Date(Date.now() + minutes * 60_000).toISOString() });
}
