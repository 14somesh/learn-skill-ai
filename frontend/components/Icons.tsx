const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round" } as const;

// The brand mark: a five-bar voice
export const Brand = () => (
  <span className="flex items-center gap-2.5 text-lg font-semibold">
    <svg viewBox="0 0 24 24" className="size-7" aria-hidden="true" fill="none" stroke="url(#brand)" strokeWidth="2.5" strokeLinecap="round">
      <defs>
        <linearGradient id="brand" x1="0" y1="3" x2="0" y2="21" gradientUnits="userSpaceOnUse">
          <stop stopColor="#22d3ee" />
          <stop offset="1" stopColor="#d6249f" />
        </linearGradient>
      </defs>
      <path d="M2.5 10v4M7.25 6.5v11M12 3v18M16.75 7.5v9M21.5 10.5v3" />
    </svg>
    PitchMate
  </span>
);

export const PoweredBy = ({ className = "" }) => (
  <footer className={`text-center text-sm ${className}`}>Powered by Sarvam AI</footer>
);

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

// A walkie-talkie: press to speak
export const HoldIcon = ({ className = "size-7" }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...line}>
    <rect x="7" y="8" width="10" height="13.25" rx="2.25" />
    <path d="M9.5 8V2.75M10.25 11.75h3.5M10.25 14.5h3.5M14.5 8V6" />
  </svg>
);

export const TranscriptIcon = ({ className = "size-7" }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...line}>
    <path d="M4.5 5.25h15v10.5h-8.25L7 19.5v-3.75H4.5zM8 9h8M8 12h5" />
  </svg>
);
