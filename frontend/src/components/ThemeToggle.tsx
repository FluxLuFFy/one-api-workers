import { useEffect, useState } from "react";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type ThemeMode = "light" | "dark" | "auto";

const STORAGE_KEY = "theme";
const CHANGE_EVENT = "one-api-theme-change";

const isThemeMode = (value: string | null): value is ThemeMode =>
  value === "light" || value === "dark" || value === "auto";

export const getStoredThemeMode = (): ThemeMode => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return isThemeMode(saved) ? saved : "dark";
  } catch {
    return "dark";
  }
};

/** Auto follows the OS prefers-color-scheme; explicit modes win. */
export const resolveDark = (mode: ThemeMode): boolean => {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
};

export const applyThemeMode = (mode: ThemeMode): void => {
  const dark = resolveDark(mode);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#08090a" : "#f4f4f6");
};

const MODES: Array<{ mode: ThemeMode; label: string; icon: typeof Sun }> = [
  { mode: "light", label: "Day", icon: Sun },
  { mode: "dark", label: "Night", icon: Moon },
  { mode: "auto", label: "Auto", icon: Monitor },
];

export function ThemeToggle({ compact = false, className }: { compact?: boolean; className?: string }) {
  const [mode, setMode] = useState<ThemeMode>(() =>
    typeof window === "undefined" ? "dark" : getStoredThemeMode(),
  );

  useEffect(() => {
    applyThemeMode(mode);
    if (mode !== "auto") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyThemeMode("auto");
    media.addEventListener("change", onChange);
    // Re-check periodically so Auto also flips if the OS schedule changes
    // the scheme while the console stays open.
    const timer = window.setInterval(onChange, 60_000);
    return () => {
      media.removeEventListener("change", onChange);
      window.clearInterval(timer);
    };
  }, [mode]);

  useEffect(() => {
    const sync = () => setMode(getStoredThemeMode());
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const select = (next: ThemeMode) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // storage unavailable; theme still applies for this session
    }
    setMode(next);
    applyThemeMode(next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  };

  const active = MODES.find((entry) => entry.mode === mode) ?? MODES[1];
  const ActiveIcon = active.icon;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Theme: ${active.label}. Switch day, night or auto`}
          title={`Theme: ${active.label}`}
          className={cn(
            "flex h-9 items-center justify-center gap-1.5 rounded-md border bg-card px-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
            compact && "w-10 border-0 bg-transparent px-0 text-muted-foreground hover:text-foreground",
            className,
          )}
        >
          <ActiveIcon className="h-4 w-4 text-primary" />
          {!compact && <span className="hidden sm:inline">{active.label}</span>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="end" className="w-44">
        {MODES.map(({ mode: entryMode, label, icon: Icon }) => (
          <DropdownMenuItem
            key={entryMode}
            className="justify-between"
            onSelect={() => select(entryMode)}
          >
            <span className="flex items-center gap-2">
              <Icon className="h-3.5 w-3.5" />
              {label}
              {entryMode === "auto" && (
                <span className="text-xs text-muted-foreground">system</span>
              )}
            </span>
            {mode === entryMode && <Check className="h-3.5 w-3.5 text-primary" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
