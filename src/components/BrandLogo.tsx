interface BrandLogoProps {
  className?: string;
}

export function BrandLogo({ className = 'h-9 w-9' }: BrandLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="navBgGrad" x1="48" y1="32" x2="464" y2="480" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#232732" />
          <stop offset="100%" stopColor="#0D0F13" />
        </linearGradient>
        <linearGradient id="navFlameGrad" x1="150" y1="120" x2="390" y2="390" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF4713" />
          <stop offset="55%" stopColor="#FF7417" />
          <stop offset="100%" stopColor="#FFB13B" />
        </linearGradient>
      </defs>
      <rect x="16" y="16" width="480" height="480" rx="118" fill="url(#navBgGrad)" />
      <rect x="18" y="18" width="476" height="476" rx="116" stroke="#FFFFFF" strokeOpacity="0.12" strokeWidth="4" />
      <path
        d="M158 144.5C158 124.2 180.2 111.7 197.6 122.2L388.4 233.7C405.4 243.7 405.4 268.3 388.4 278.3L197.6 389.8C180.2 400.3 158 387.8 158 367.5V144.5Z"
        fill="url(#navFlameGrad)"
      />
      <path
        d="M244 178C253.9 178 262 186.1 262 196V258H288.5C299.4 258 305.1 271 297.7 279L257.2 323C250.1 330.7 237.9 330.7 230.8 323L190.3 279C182.9 271 188.6 258 199.5 258H226V196C226 186.1 234.1 178 244 178Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}
