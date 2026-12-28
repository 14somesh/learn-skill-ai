const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export const MicIcon = ({ className = "size-9" }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...line}>
    <rect x="8.75" y="2.75" width="6.5" height="11.5" rx="3.25" />
    <path d="M5 11.5a7 7 0 0 0 14 0M12 18.5v2.75M8.75 21.25h6.5" />
  </svg>
);

export const SendIcon = ({ className = "size-9" }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...line} strokeWidth={2}>
    <path d="M12 19.5v-15M5.5 11 12 4.5l6.5 6.5" />
  </svg>
);

export const EndIcon = ({ className = "size-7" }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...line} strokeWidth={2.25}>
    <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />
  </svg>
);

export const TranscriptIcon = ({ className = "size-7" }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...line}>
    <path d="M4.5 5.25h15v10.5h-8.25L7 19.5v-3.75H4.5zM8 9h8M8 12h5" />
  </svg>
);
