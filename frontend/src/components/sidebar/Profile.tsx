import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { PicturePick } from '@/components/ui/PicturePick';
import { copyText } from '@/lib/copy';
import { useLannerStore } from '@/store/useLannerStore';

/** What others see of you. */
export function Profile() {
  const account = useLannerStore((s) => s.accounts.find((a) => a.id === s.activeAccountId));
  const { getPerson, setProfile, showNotice } = useLannerStore.getState();
  const [name, setName] = useState(account?.displayName ?? '');
  const [about, setAbout] = useState<string | null>(null);
  const [aboutNow, setAboutNow] = useState<string | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    let gone = false;
    getPerson('me').then(
      (me) => {
        if (gone) return;
        setAboutNow(me.about ?? '');
        setAbout((now) => now ?? me.about ?? '');
      },
      () => !gone && setUnknown(true),
    );
    return () => {
      gone = true;
    };
  }, [getPerson]);
  if (!account) return null;

  const change = {
    ...(name.trim() !== account.displayName && { name: name.trim() }),
    ...(about !== null && aboutNow !== null && about.trim() !== aboutNow && { about: about.trim() }),
  };
  const send = async (what: Parameters<typeof setProfile>[0], then: string) => {
    if (busy) return;
    setBusy(true);
    setFailed('');
    try {
      await setProfile(what);
      if (what.about !== undefined) setAboutNow(what.about);
      showNotice(then);
    } catch (error) {
      setFailed(error instanceof Error && error.message ? error.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-4 px-3 pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && Object.keys(change).length > 0) void send(change, 'Profile saved');
      }}
    >
      <div className="flex flex-col items-center">
        <PicturePick
          name={account.displayName}
          seed={account.id}
          url={account.avatarUrl}
          size={112}
          label="Your picture"
          onPick={(picture) => void send({ picture }, picture ? 'Picture changed' : 'Picture taken away')}
          onFail={setFailed}
        />
        <button
          type="button"
          title="Copy the number"
          onClick={() => copyText(account.phoneNumber, 'Number copied')}
          className="press focus-ring-in mt-3 h-8 rounded-lg px-2.5 text-[14px] text-ink2 tabular-nums hover:bg-hover hover:text-ink"
        >
          <span dir="ltr">{account.phoneNumber}</span>
        </button>
      </div>
      <Field label="Name" value={name} onChange={setName} max={25} />
      {about !== null ? (
        <Field label="About" value={about} onChange={setAbout} max={139} lines={3} placeholder="A few words about you" />
      ) : (
        <p role="status" className="min-h-[107px] px-1 text-[14px] text-ink2">
          {unknown ? 'Couldn’t load the words about you. Go back and try again.' : ''}
        </p>
      )}
      {failed && (
        <p role="alert" className="content-in px-1 text-[14px] leading-5 text-danger">
          {failed}
        </p>
      )}
      <Button main type="submit" disabled={busy || !name.trim() || Object.keys(change).length === 0} className="w-full">
        {busy ? 'Saving' : 'Save'}
      </Button>
    </form>
  );
}
