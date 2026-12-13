import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { THEMES } from "@/lib/appearance";
import { ThemePreviewSwatch } from "./theme-preview-swatch";

interface ThemeGalleryProps {
  theme?: string;
  t: (key: string) => string;
  onThemeChange: (id: string) => void;
}

export function ThemeGallery({ theme, t, onThemeChange }: ThemeGalleryProps) {
  return (
    <div className="theme-gallery">
      {THEMES.map((item) => {
        const isActive = theme === item.id;
        return (
          <div key={item.id} data-setting-target={`theme-${item.id}`} className="min-w-0">
            <Button
              type="button"
              aria-pressed={isActive}
              variant="outline"
              onClick={() => onThemeChange(item.id)}
              className="theme-option h-full w-full justify-start gap-2 p-2 text-left whitespace-normal"
            >
              <ThemePreviewSwatch id={item.id} color={item.color} />
              <span className="flex min-w-0 flex-1 items-center justify-between gap-1 text-[13px] font-medium [overflow-wrap:anywhere]">
                {t(item.name)}
                {isActive && <Check className="size-4 shrink-0 text-primary" />}
              </span>
            </Button>
          </div>
        );
      })}
    </div>
  );
}
