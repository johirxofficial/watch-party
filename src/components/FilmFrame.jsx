// A quiet night scene for the hero player preview: three friends on a dock,
// watching the moon come up over a lake. Drawn in SVG so it stays sharp and
// belongs to the page's own palette.

const STARS = [
  [38, 46, 1.3, 0.75], [96, 128, 1, 0.45], [164, 62, 1.6, 0.8], [214, 156, 1, 0.5],
  [276, 92, 1.2, 0.6], [338, 40, 1, 0.55], [402, 148, 1.4, 0.65], [468, 74, 1, 0.5],
  [532, 176, 1.2, 0.5], [596, 52, 1.5, 0.75], [652, 122, 1, 0.45], [722, 66, 1.2, 0.6],
  [788, 158, 1, 0.5], [842, 44, 1.3, 0.65], [1118, 58, 1.2, 0.6], [1188, 132, 1.4, 0.7],
  [1236, 78, 1, 0.5], [1090, 214, 1, 0.4], [904, 96, 1, 0.45], [506, 28, 1, 0.4],
  [188, 232, 1, 0.35], [118, 44, 1, 0.5], [764, 244, 1, 0.35], [1052, 120, 1, 0.4],
];

const PINES = [
  { cx: 1246, top: 372, w: 76 },
  { cx: 1188, top: 470, w: 62 },
  { cx: 1216, top: 532, w: 48 },
  { cx: 1160, top: 580, w: 40 },
];

function pinePath({ cx, top, w }) {
  const h = 220;
  const mid = top + h * 0.52;
  const third = top + h * 0.78;
  const half = w / 2;
  return [
    `M${cx} ${top}`,
    `L${cx - half * 0.55} ${mid} L${cx - half * 0.26} ${mid}`,
    `L${cx - half * 0.82} ${third} L${cx - half * 0.46} ${third}`,
    `L${cx - half} ${top + h} L${cx + half} ${top + h}`,
    `L${cx + half * 0.46} ${third} L${cx + half * 0.82} ${third}`,
    `L${cx + half * 0.26} ${mid} L${cx + half * 0.55} ${mid}`,
    "Z",
  ].join(" ");
}

export default function FilmFrame({ className = "" }) {
  return (
    <svg
      className={`film-frame ${className}`.trim()}
      viewBox="0 0 1280 720"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="ff-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#050917" />
          <stop offset="0.4" stopColor="#0e1a38" />
          <stop offset="0.68" stopColor="#2a3158" />
          <stop offset="0.85" stopColor="#7d5350" />
          <stop offset="0.94" stopColor="#d08e5e" />
          <stop offset="1" stopColor="#e2a468" />
        </linearGradient>
        <radialGradient id="ff-moon-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ffe6bd" stopOpacity="0.5" />
          <stop offset="0.38" stopColor="#ffd49a" stopOpacity="0.16" />
          <stop offset="1" stopColor="#ffd49a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ff-moon-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff7e6" />
          <stop offset="1" stopColor="#f2cd98" />
        </linearGradient>
        <linearGradient id="ff-ridge-far" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#232e4f" />
          <stop offset="1" stopColor="#131b34" />
        </linearGradient>
        <linearGradient id="ff-ridge-near" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#101729" />
          <stop offset="1" stopColor="#080c18" />
        </linearGradient>
        <linearGradient id="ff-lake" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c98558" />
          <stop offset="0.1" stopColor="#8a5c5c" />
          <stop offset="0.3" stopColor="#2c355d" />
          <stop offset="0.62" stopColor="#131b35" />
          <stop offset="1" stopColor="#060a14" />
        </linearGradient>
        <linearGradient id="ff-mist" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f3b57e" stopOpacity="0" />
          <stop offset="0.75" stopColor="#f3b57e" stopOpacity="0.22" />
          <stop offset="1" stopColor="#f3b57e" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="ff-vignette" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#02040a" stopOpacity="0.42" />
          <stop offset="0.28" stopColor="#02040a" stopOpacity="0" />
          <stop offset="0.72" stopColor="#02040a" stopOpacity="0" />
          <stop offset="1" stopColor="#02040a" stopOpacity="0.5" />
        </linearGradient>
      </defs>

      {/* Sky */}
      <rect width="1280" height="474" fill="url(#ff-sky)" />

      {/* Stars */}
      <g fill="#e9eefc">
        {STARS.map(([x, y, r, o], i) => (
          <circle key={i} cx={x} cy={y} r={r} opacity={o} />
        ))}
      </g>

      {/* Moon */}
      <circle cx="958" cy="152" r="220" fill="url(#ff-moon-glow)" />
      <circle cx="958" cy="152" r="54" fill="url(#ff-moon-fill)" />
      <circle cx="940" cy="136" r="8" fill="#e2bd86" opacity="0.45" />
      <circle cx="974" cy="166" r="5.5" fill="#e2bd86" opacity="0.38" />
      <circle cx="966" cy="128" r="3.5" fill="#e2bd86" opacity="0.32" />

      {/* Thin cloud bands */}
      <g fill="#d9e2fb">
        <ellipse cx="842" cy="204" rx="168" ry="6" opacity="0.13" />
        <ellipse cx="1034" cy="232" rx="132" ry="5" opacity="0.12" />
        <ellipse cx="592" cy="118" rx="180" ry="4.5" opacity="0.08" />
        <ellipse cx="318" cy="206" rx="150" ry="4.5" opacity="0.07" />
      </g>

      {/* Far ridge */}
      <path
        d="M0 430 L96 398 L186 414 L286 362 L388 408 L498 380 L606 414 L724 372 L842 410 L958 386 L1076 412 L1180 392 L1280 410 L1280 474 L0 474 Z"
        fill="url(#ff-ridge-far)"
      />
      {/* Mist at the waterline */}
      <rect y="392" width="1280" height="84" fill="url(#ff-mist)" />
      {/* Near ridge */}
      <path
        d="M0 452 L120 428 L250 448 L392 420 L540 446 L690 430 L838 452 L990 434 L1120 450 L1280 434 L1280 474 L0 474 Z"
        fill="url(#ff-ridge-near)"
      />

      {/* Lake */}
      <rect y="470" width="1280" height="250" fill="url(#ff-lake)" />
      <rect y="470" width="1280" height="4" fill="#f0b377" opacity="0.5" />

      {/* Warm horizon reflections */}
      <g fill="#ffd7a3">
        <rect x="470" y="484" width="300" height="3" rx="1.5" opacity="0.34" />
        <rect x="560" y="497" width="150" height="2.5" rx="1.25" opacity="0.26" />
        <rect x="330" y="510" width="220" height="2.5" rx="1.25" opacity="0.2" />
        <rect x="640" y="526" width="170" height="2.5" rx="1.25" opacity="0.16" />
        <rect x="250" y="548" width="150" height="2" rx="1" opacity="0.1" />
        <rect x="770" y="560" width="110" height="2" rx="1" opacity="0.1" />
      </g>

      {/* Moon reflection column */}
      <g fill="#ffe9c8">
        <rect x="914" y="480" width="88" height="3.5" rx="1.75" opacity="0.55" />
        <rect x="926" y="491" width="64" height="3.5" rx="1.75" opacity="0.45" />
        <rect x="936" y="503" width="44" height="3" rx="1.5" opacity="0.38" />
        <rect x="930" y="516" width="56" height="3" rx="1.5" opacity="0.3" />
        <rect x="942" y="530" width="32" height="2.5" rx="1.25" opacity="0.26" />
        <rect x="936" y="544" width="44" height="2.5" rx="1.25" opacity="0.2" />
        <rect x="947" y="560" width="22" height="2.5" rx="1.25" opacity="0.16" />
        <rect x="951" y="578" width="14" height="2" rx="1" opacity="0.12" />
      </g>

      {/* Small boat with one rower */}
      <g fill="#05070d">
        <path d="M700 532 q46 16 92 0 l-12 12 q-34 9 -68 0 z" />
        <circle cx="742" cy="504" r="6.5" />
        <path d="M732 532 C731 518 736 510 742 510 C748 510 753 518 752 532 Z" />
        <path d="M728 520 L704 542" stroke="#05070d" strokeWidth="3" strokeLinecap="round" />
      </g>
      <rect x="700" y="549" width="92" height="2.5" rx="1.25" fill="#02040a" opacity="0.4" />

      {/* Dock */}
      <g fill="#04060b">
        <rect x="40" y="600" width="560" height="14" rx="2" />
        <rect x="92" y="612" width="12" height="108" />
        <rect x="300" y="612" width="12" height="108" />
        <rect x="540" y="612" width="12" height="108" />
      </g>
      <rect x="40" y="600" width="560" height="2.5" rx="1" fill="#e8a35c" opacity="0.28" />

      {/* Three friends on the dock — warm rim light behind, dark silhouettes in front */}
      <g>
        {/* rim light */}
        <g fill="#e39a58" opacity="0.5">
          <circle cx="253" cy="522" r="16" />
          <path d="M223 602 C221 572 236 550 253 550 C270 550 285 572 283 602 Z" />
          <circle cx="325" cy="513" r="17" />
          <path d="M293 602 C291 566 307 542 325 542 C343 542 359 566 357 602 Z" />
          <circle cx="389" cy="529" r="14.5" />
          <path d="M361 602 C359 578 373 558 389 558 C405 558 419 578 417 602 Z" />
        </g>
        {/* silhouettes */}
        <g fill="#04060b">
          <circle cx="250" cy="522" r="16" />
          <path d="M220 602 C218 572 233 550 250 550 C267 550 282 572 280 602 Z" />
          <circle cx="322" cy="513" r="17" />
          <path d="M290 602 C288 566 304 542 322 542 C340 542 356 566 354 602 Z" />
          <path d="M316 548 q6 -12 12 -2 q-6 4 -12 2 z" />
          <circle cx="386" cy="529" r="14.5" />
          <path d="M358 602 C356 578 370 558 386 558 C402 558 416 578 414 602 Z" />
        </g>
      </g>

      {/* Foreground pines on the right */}
      <g fill="#03050a">
        {PINES.map((p, i) => (
          <path key={i} d={pinePath(p)} />
        ))}
      </g>

      {/* Vignette */}
      <rect width="1280" height="720" fill="url(#ff-vignette)" />
    </svg>
  );
}
