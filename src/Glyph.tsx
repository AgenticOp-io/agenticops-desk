const GLYPH: Record<string, string> = {
  chats: "M2.4 4.2h6.4a1 1 0 0 1 1 1v3.6a1 1 0 0 1-1 1H6.2L4.4 12v-2.2H2.4a1 1 0 0 1-1-1V5.2a1 1 0 0 1 1-1ZM6.2 6.6h6.4a1 1 0 0 1 1 1V11a1 1 0 0 1-1 1H8.6",
  files: "M3.2 2.4h5.6L12.4 6v7.2a.8.8 0 0 1-.8.8H3.2a.8.8 0 0 1-.8-.8V3.2a.8.8 0 0 1 .8-.8ZM8.6 2.6V6h3.6",
  caret: "M6 3.5 10.5 8 6 12.5",
  chat: "M3.2 3.6h9.6v6.4H6.4L4.2 12.4V10H3.2Z",
  inbox: "M2.4 7.6a1 1 0 0 1 1-1h9.2a1 1 0 0 1 1 1v4.6a1 1 0 0 1-1 1H3.4a1 1 0 0 1-1-1V7.6ZM2 5.8 8 2.8l6 3-1 1.8H3L2 5.8Z",
  briefing: "M8 2.6a1.2 1.2 0 0 1 1.2 1.2v1.4H11a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6.2a1 1 0 0 1 1-1h1.8V3.8A1.2 1.2 0 0 1 6 2.6ZM4.8 5.2h4.4V3.8H4.8v1.4Z",
  help: "M8 1.6a6.4 6.4 0 1 0 0 12.8A6.4 6.4 0 0 0 8 1.6ZM6.4 6.4a1.6 1.6 0 1 1 3.2 0c0 .9-.5 1.4-1.2 1.9l-.4.3V9.6h-1V7.9l.6-.4c.5-.4.8-.7.8-1.1a.6.6 0 1 0-1.2 0h-1ZM8 11a.8.8 0 1 0 0-.1Z",
  settings: "M8 6.6a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8ZM8 2.4l1 .9 1.3-.4.4 1.2 1.2.4-.9 1 .9 1-1.2.4-.4 1.2-1.3-.4-1 .9-1-.9-1.3.4-.4-1.2-1.2-.4.9-1-.9-1 1.2-.4.4-1.2 1.3.4Z",
};


export function Glyph({ name }: { name: keyof typeof GLYPH }) {
  return (
    <svg className="glyph" viewBox="0 0 16 16" aria-hidden>
      <path d={GLYPH[name]} fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
