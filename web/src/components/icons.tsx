import type { ReactNode, SVGProps } from 'react';

// The app's line icons, the set of docs/mockups.html (ICONS, NOTE_ICONS, TABS): stroke style, currentColor, no emoji.

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function line(paths: ReactNode, defaults: { width?: number } = {}) {
  return function Icon({ size = 18, ...rest }: IconProps) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={defaults.width ?? 2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        {...rest}
      >
        {paths}
      </svg>
    );
  };
}

function filled(paths: ReactNode) {
  return function Icon({ size = 22, ...rest }: IconProps) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...rest}>
        {paths}
      </svg>
    );
  };
}

export const BackIcon = line(<path d="M15 5l-7 7 7 7" />, { width: 2.2 });
export const ChevIcon = line(<path d="M9 5l7 7-7 7" />, { width: 2.2 });
export const DownIcon = line(<path d="M6 9l6 6 6-6" />, { width: 2.4 });
/** Install the app (app.install): a phone with an arrow into it */
export const InstallIcon = line(
  <>
    <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
    <path d="M12 7v7M9 11l3 3 3-3M10.5 18.5h3" />
  </>,
);
/** Push on this phone (notify.push.title): a phone, the prototype's ICONS.push */
export const PushIcon = line(
  <>
    <rect x="6" y="3" width="12" height="18" rx="2" />
    <path d="M11 18h2" />
  </>,
);
export const CheckIcon = line(<path d="M5 12l5 5L20 7" />, { width: 2.4 });
export const CloseIcon = line(<path d="M6 6l12 12M18 6L6 18" />, { width: 2.2 });
export const PlusIcon = line(<path d="M12 5v14M5 12h14" />, { width: 2.2 });
export const ClockIcon = line(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </>,
);
export const SlidersIcon = line(
  <>
    <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="10" cy="17" r="2" />
  </>,
);
/** "Period and filters" (bar.button): three sliders */
export const FiltersIcon = line(
  <>
    <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" />
    <circle cx="16" cy="6" r="2" />
    <circle cx="10" cy="12" r="2" />
    <circle cx="18" cy="18" r="2" />
  </>,
);

/** "Back to now" (bar.back.*): a calendar page with today's date in it; the number is data, the page is drawn */
export function TodayIcon({ day, size = 25 }: { day: number; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 26 26"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
    >
      <rect x="3" y="5" width="20" height="18" rx="4" />
      <path d="M3 10h20M8.5 2.5v4M17.5 2.5v4" strokeLinecap="round" />
      <text x="13" y="20.2" textAnchor="middle" fontSize="9.5" fontWeight="800" fill="currentColor" stroke="none">
        {day}
      </text>
    </svg>
  );
}

export const SyncIcon = line(
  <>
    <path d="M20 11a8 8 0 0 0-14.5-4.5L4 8" />
    <path d="M4 3v5h5" />
    <path d="M4 13a8 8 0 0 0 14.5 4.5L20 16" />
    <path d="M20 21v-5h-5" />
  </>,
);
export const OutIcon = line(
  <>
    <path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5" />
    <path d="M15 8l4 4-4 4M19 12H9" />
  </>,
);
export const GlobeIcon = line(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
  </>,
);
export const UsersIcon = line(
  <>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
    <circle cx="17" cy="9" r="2.5" />
    <path d="M16 15.5a5 5 0 0 1 5.5 4.5" />
  </>,
);
export const TagIcon = line(
  <>
    <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" />
    <circle cx="8" cy="8" r="1.6" />
  </>,
);
export const SchoolIcon = line(
  <>
    <path d="M3 10l9-5 9 5-9 5z" />
    <path d="M7 12.5V17c0 1 2.5 2.5 5 2.5s5-1.5 5-2.5v-4.5" />
    <path d="M21 10v5" />
  </>,
);
export const CommentIcon = line(<path d="M4 5h16v11H9l-5 4z" />, { width: 2.2 });
/** The inbox (notify.inbox.title): the bell of every header */
export const BellIcon = line(
  <>
    <path d="M6 8a6 6 0 0 1 12 0v5l2 3H4l2-3z" />
    <path d="M10 20a2 2 0 0 0 4 0" />
  </>,
  { width: 2 },
);
export const BellNoteIcon = line(
  <>
    <path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z" />
    <path d="M10 20a2 2 0 0 0 4 0" />
  </>,
);
export const SunIcon = line(
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </>,
);
export const MarksNoteIcon = line(
  <>
    <rect x="3" y="7" width="5" height="10" rx="1.5" />
    <rect x="10" y="7" width="5" height="10" rx="1.5" />
    <rect x="17" y="7" width="4" height="10" rx="1.5" />
  </>,
);
export const TestNoteIcon = line(
  <>
    <path d="M9 3h6l1 3H8z" />
    <rect x="5" y="5" width="14" height="16" rx="2" />
    <path d="M9 12l2 2 4-4" />
  </>,
);
export const LabNoteIcon = line(
  <>
    <path d="M9 3h6M10 3v6L5 19a1.5 1.5 0 0 0 1.3 2h11.4a1.5 1.5 0 0 0 1.3-2L14 9V3" />
    <path d="M7.5 15h9" />
  </>,
);
export const PenNoteIcon = line(
  <>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
  </>,
);
export const BulbIcon = line(
  <>
    <path d="M9 18h6M10 21h4" />
    <path d="M12 3a6 6 0 0 0-4 10.5c.8.8 1.3 1.6 1.5 2.5h5c.2-.9.7-1.7 1.5-2.5A6 6 0 0 0 12 3z" />
  </>,
);
export const PaletteIcon = line(
  <>
    <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5C21 6.4 17 3 12 3z" />
    <circle cx="7.5" cy="11" r="1" />
    <circle cx="10" cy="7" r="1" />
    <circle cx="14.5" cy="7" r="1" />
  </>,
);
export const AvgNoteIcon = line(<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />);
export const BookNoteIcon = line(
  <>
    <path d="M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z" />
    <path d="M20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z" />
  </>,
);
export const BagNoteIcon = line(
  <>
    <path d="M6 8h12l-1 12H7z" />
    <path d="M9 8V6a3 3 0 0 1 6 0v2" />
  </>,
);
export const FolderNoteIcon = line(
  <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
);
export const AlertNoteIcon = line(
  <>
    <path d="M12 3l9.5 17h-19z" />
    <path d="M12 10v4M12 17.5v.01" />
  </>,
);
export const HandNoteIcon = line(
  <>
    <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12" />
    <path d="M11 11V4.5a1.5 1.5 0 0 1 3 0V12" />
    <path d="M14 11.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-.5A6.5 6.5 0 0 1 4 16l-1.2-2.4a1.5 1.5 0 0 1 2.6-1.5L8 15" />
  </>,
);
export const UpNoteIcon = line(
  <>
    <path d="M4 17l6-6 4 4 6-7" />
    <path d="M14 8h6v6" />
  </>,
);
export const OffIcon = line(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M6 6l12 12" />
  </>,
);
export const UndoIcon = line(
  <>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h11a5 5 0 0 1 0 10h-3" />
  </>,
);
export const UncheckIcon = line(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M9 9l6 6M15 9l-6 6" />
  </>,
);
// the timer (design.md 6.7): "Study" (study.start), pause, resume and ■ finish
export const TimerIcon = line(
  <>
    <circle cx="12" cy="13" r="8" />
    <path d="M12 9v4l2.5 2M9 2h6" />
  </>,
);
export const StopNoteIcon = line(<rect x="5" y="5" width="14" height="14" rx="2" />);
export const PlayIcon = filled(<path d="M7 4.5v15l12-7.5z" />);
export const PauseIcon = filled(
  <>
    <rect x="6" y="4.5" width="4" height="15" rx="1" />
    <rect x="14" y="4.5" width="4" height="15" rx="1" />
  </>,
);
export const StopIcon = filled(<rect x="6" y="6" width="12" height="12" rx="2" />);
export const DotsIcon = filled(
  <>
    <circle cx="5" cy="12" r="1.9" />
    <circle cx="12" cy="12" r="1.9" />
    <circle cx="19" cy="12" r="1.9" />
  </>,
);

// the five tabs (ux-principles D1)
export const HomeTabIcon = line(<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />);
export const MarksTabIcon = line(<path d="M4 6h16M4 12h16M4 18h10" />);
export const SubjectsTabIcon = line(
  <>
    <rect x="3" y="4" width="7" height="7" rx="1.5" />
    <rect x="14" y="4" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </>,
);
export const ScheduleTabIcon = line(
  <>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </>,
);
export const MoreTabIcon = filled(
  <>
    <circle cx="5" cy="12" r="2" />
    <circle cx="12" cy="12" r="2" />
    <circle cx="19" cy="12" r="2" />
  </>,
);
