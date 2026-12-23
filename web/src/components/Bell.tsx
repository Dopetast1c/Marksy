import { useNavigate } from 'react-router';
import { useUnread } from '../api/queries';
import { useT } from '../i18n';
import { BellIcon } from './icons';

// The bell (docs/design.md 5.2b): on the header of every tab screen and on "Who first?" (pick.title), it opens the
// inbox, which is the person's own and needs no child. The number is what is unread there.

export function Bell() {
  const t = useT();
  const navigate = useNavigate();
  const unread = useUnread().data?.unread ?? 0;
  return (
    <button
      type="button"
      onClick={() => navigate('/inbox')}
      aria-label={unread ? t('notify.bell.unread', { count: unread }) : t('notify.bell')}
      className="relative grid size-10 flex-none place-items-center rounded-pill text-ink2 hover:bg-surface2"
    >
      <BellIcon size={20} />
      {unread > 0 && (
        <i
          aria-hidden
          className="absolute -top-1 -right-1 h-[18px] min-w-[18px] rounded-pill border-2 border-bg bg-accent px-[5px] text-center text-[11px] leading-[14px] font-extrabold text-accent-ink not-italic tabular-nums"
        >
          {unread > 99 ? '99+' : unread}
        </i>
      )}
    </button>
  );
}
