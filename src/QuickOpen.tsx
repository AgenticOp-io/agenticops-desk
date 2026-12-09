import type { Ref } from "react";
import type { Setter } from "./appLib";

// Ctrl+P: type to find a file in the open folder.
export function QuickOpen({ quickRef, quickQuery, setQuickQuery, quickHits, quickIndex, setQuickIndex, setQuickOpen, openFilePath }: {
  quickRef: Ref<HTMLInputElement>;
  quickQuery: string;
  setQuickQuery: Setter<string>;
  quickHits: Array<{ name: string; path: string; rel: string }>;
  quickIndex: number;
  setQuickIndex: Setter<number>;
  setQuickOpen: Setter<boolean>;
  openFilePath: (filePath: string) => Promise<void>;
}) {
  return (
    <div className="modal" onClick={() => setQuickOpen(false)}>
      <div className="palette" onClick={(e) => e.stopPropagation()}>
        <input
          ref={quickRef}
          value={quickQuery}
          placeholder="Open file in this folder…"
          onChange={(e) => setQuickQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setQuickIndex((i) => Math.min(i + 1, Math.max(0, quickHits.length - 1)));
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setQuickIndex((i) => Math.max(0, i - 1));
            }
            if (e.key === "Enter") {
              e.preventDefault();
              const hit = quickHits[quickIndex];
              if (hit) {
                void openFilePath(hit.path);
                setQuickOpen(false);
              }
            }
          }}
        />
        <div className="palette-list">
          {quickHits.map((h, i) => (
            <button
              key={h.path}
              className={`list-item ${i === quickIndex ? "active" : ""}`}
              onMouseEnter={() => setQuickIndex(i)}
              onClick={() => {
                void openFilePath(h.path);
                setQuickOpen(false);
              }}
            >
              <span className="list-title">{h.name}</span>
              <span className="list-sub">{h.rel}</span>
            </button>
          ))}
          {quickHits.length === 0 && <div className="bubble system">No matches in this folder.</div>}
        </div>
      </div>
    </div>
  );
}
