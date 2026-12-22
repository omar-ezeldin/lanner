import { Camera, Image as ImageIcon, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { BigAvatar } from '@/components/ui/Avatar';
import { cn } from '@/lib/cn';
import { Menu, MenuItem, pointBelow, type MenuPoint } from '@/components/ui/Menu';
import { squareJpeg } from '@/lib/picture';

/** A round picture that can be changed or taken away. `onPick` gets a JPEG as a data address, or nothing. */
export function PicturePick({
  name,
  seed,
  url,
  isGroup,
  size,
  label,
  onPick,
  onFail,
}: {
  name: string;
  seed: string;
  url?: string;
  isGroup?: boolean;
  size: number;
  /** What a click does, for who can't see the camera. */
  label: string;
  onPick: (picture: string) => void;
  onFail: (message: string) => void;
}) {
  const [at, setAt] = useState<MenuPoint | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const small = size < 90;
  return (
    <span className="relative inline-flex shrink-0">
      <BigAvatar key={url} name={name || ' '} seed={seed} url={url} isGroup={isGroup} size={size} />
      <button
        type="button"
        aria-label={`${label}: ${url ? 'change it' : 'choose one'}`}
        title={url ? 'Change the picture' : 'Choose a picture'}
        aria-haspopup={url ? 'menu' : undefined}
        onClick={(e) => (url ? setAt(pointBelow(e.currentTarget, e.detail === 0)) : file.current?.click())}
        // Without a picture all of it chooses one
        className={cn('press focus-ring absolute flex rounded-full', url ? 'right-0 bottom-0' : 'inset-0')}
      >
        <span
          aria-hidden="true"
          className="mt-auto ml-auto flex items-center justify-center rounded-full bg-green text-green-ink ring-3 ring-panel"
          style={{ width: small ? 24 : 34, height: small ? 24 : 34 }}
        >
          <Camera size={small ? 14 : 18} strokeWidth={1.75} />
        </span>
      </button>
      <Menu at={at} label={label} onClose={() => setAt(null)}>
        <MenuItem
          icon={ImageIcon}
          onSelect={() => {
            setAt(null);
            file.current?.click();
          }}
        >
          Choose another
        </MenuItem>
        <MenuItem
          icon={Trash2}
          danger
          onSelect={() => {
            setAt(null);
            onPick('');
          }}
        >
          Take it away
        </MenuItem>
      </Menu>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const [chosen] = e.target.files ?? [];
          e.target.value = '';
          if (chosen) squareJpeg(chosen, 640).then(onPick, () => onFail('This picture can’t be opened. Try another one.'));
        }}
      />
    </span>
  );
}
