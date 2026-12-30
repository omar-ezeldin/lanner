import { ArrowDownToLine, ArrowUpDown } from 'lucide-react';
import { MenuItem } from '@/components/ui/Menu';
import { toBottom } from '@/lib/moved';
import { useLannerStore } from '@/store/useLannerStore';

/** The way to move a row without a mouse, and the way back. Dragging puts it anywhere. */
export function MovedItem({
  rowId,
  time,
  moved,
  onClose,
}: {
  rowId: string;
  /** Of its newest message. */
  time: number;
  moved: boolean;
  onClose: () => void;
}) {
  const move = () => {
    onClose();
    const { activeAccountId, movedRows, moveRow, showNotice } = useLannerStore.getState();
    if (moved) return moveRow(rowId, null);
    moveRow(rowId, toBottom(time, movedRows[activeAccountId ?? ''] ?? {}));
    showNotice('Moved to the bottom', () => moveRow(rowId, null));
  };
  return (
    <MenuItem icon={moved ? ArrowUpDown : ArrowDownToLine} onSelect={move}>
      {moved ? 'Back to normal order' : 'Move to the bottom'}
    </MenuItem>
  );
}
