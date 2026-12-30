export function PaperPlane() {
  return (
    <svg className="plane" aria-hidden="true" viewBox="0 0 360 152" fill="none">
      <defs>
        <linearGradient id="wing" x1="0" x2=".8" y1=".4" y2="1">
          <stop stopColor="#ebe6ff" />
          <stop offset="1" stopColor="#b29afd" />
        </linearGradient>
        <linearGradient id="underside" x1=".3" x2=".8" y1="0" y2="1">
          <stop stopColor="#9977f7" />
          <stop offset="1" stopColor="#6f4adf" />
        </linearGradient>
        <linearGradient id="mist" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#f1edff" />
          <stop offset="1" stopColor="#f7f6ff" />
        </linearGradient>
      </defs>
      <path d="M65 131c-1-12 9-19 21-17 5-20 36-23 43-1 12-8 26 1 25 11 11-3 19 0 23 7Z" fill="url(#mist)" />
      <path
        d="M230 119c3-8 11-11 16-9 0-14 12-23 26-18 5-27 47-30 54 3 13-3 25 8 25 19l9 5Z"
        fill="url(#mist)"
      />
      <path d="M107 50c2-6 7-8 12-7 2-14 24-17 28-1 6-2 12 2 13 8Z" fill="url(#mist)" />
      <path
        d="M9 95c26 29 84 35 96 3 10-25-22-26-22-6 0 31 63 39 106-9"
        stroke="#9677ef"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray="5 6"
      />
      <g strokeLinecap="round" strokeLinejoin="round">
        <path d="m147 52 138-37-88 58-42-11q-13-4-8-10Z" fill="#fff" />
        <path d="M147 53q-4 2 2 4l46 16 88-56Z" fill="url(#wing)" />
        <path d="m193 73 90-57-69 68-9 23Z" fill="url(#underside)" />
        <path d="m205 107 8-28 70-63-40 81Z" fill="#7450d8" />
        <path d="m210 80 73-64-29 82q-2 5-6 3Z" fill="url(#wing)" />
        <path d="m210 80 73-64-59 68Z" fill="#eae5ff" />
        <path
          d="m193 73 12 34 24-17m-24 17 5-27 38 21q4 2 6-3l30-80q1-4-4-3L148 52q-7 2 0 5l45 16 87-55m-70 62 71-63"
          stroke="#6642d4"
          strokeWidth="2.5"
        />
        <path d="m165 54 39-11m42 48 5-14" stroke="#fff" strokeWidth="3" />
        <path d="M139 29q19-9 39-11m-11 13 14-4m114 19 6-10" stroke="#c3abff" strokeWidth="2.2" />
        <path
          d="M128 65q-1 11-10 13 9 2 10 12 2-10 10-12-8-2-10-13ZM308 30q-1 9-8 10 7 2 8 10 2-8 9-10-7-1-9-10Z"
          fill="#ffdb78"
          stroke="#eda836"
          strokeWidth="1.6"
        />
        <path
          d="M172 102q-1 7-7 8 6 2 7 8 2-6 7-8-5-1-7-8ZM80 51q-1 6-6 7 5 1 6 7 1-6 6-7-5-1-6-7Z"
          fill="#ba9afe"
          stroke="#9970f7"
          strokeWidth="1.5"
        />
        <path d="M286 87v10m-5-5h10M55 82v7m-4-4h8" stroke="#ae8cf6" strokeWidth="2.2" />
      </g>
      <circle cx="108" cy="60" r="2.6" fill="#e3d8ff" />
      <circle cx="321" cy="62" r="2.5" fill="#c5a5ff" />
      <circle cx="190" cy="13" r="2.6" fill="#ffcf60" />
    </svg>
  )
}
