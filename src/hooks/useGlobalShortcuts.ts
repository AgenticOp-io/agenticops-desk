import { useEffect, type RefObject } from "react";
import type { ComposerHandle } from "../Composer";
import type { Setter } from "../appLib";

export function useGlobalShortcuts(p: {
  composerRef: RefObject<ComposerHandle | null>;
  quickRef: RefObject<HTMLInputElement | null>;
  newAgent: () => void;
  setPaletteOpen: Setter<boolean>;
  setDashOpen: Setter<boolean>;
  setShowHelp: Setter<boolean>;
  setWinClosed: Setter<Partial<Record<"chats" | "files", boolean>>>;
  setQuickOpen: Setter<boolean>;
  setQuickQuery: Setter<string>;
  setShowSettings: Setter<boolean>;
}) {
  const { composerRef, quickRef, newAgent, setPaletteOpen, setDashOpen, setShowHelp, setWinClosed, setQuickOpen, setQuickQuery, setShowSettings } = p;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        setDashOpen((v) => !v);
        return;
      }
      if (e.key === "F1" || ((e.ctrlKey || e.metaKey) && e.key === "/")) {
        e.preventDefault();
        setShowHelp((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        setWinClosed((c) => ({ ...c, files: !c.files }));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        composerRef.current?.focus();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        newAgent();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setQuickOpen(true);
        setQuickQuery("");
        setTimeout(() => quickRef.current?.focus(), 0);
      }
      if (e.key === "Escape") {
        setQuickOpen(false);
        setShowHelp(false);
        setShowSettings(false);
        setPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
