import { useTheme } from "next-themes";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

// The theme switch in the top bar (owner, 2026-12-22): Light (everyone's default), Dark, or Automatic (follows the device).
// next-themes keeps the choice in this browser only (localStorage "sulimhadesk-theme"); there is no server setting.
const CHOICES = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Automatic", hint: "follows this device", icon: Monitor },
] as const;

export function ThemeMenu() {
  const { theme = "light", setTheme } = useTheme();
  const current = CHOICES.find(c => c.value === theme) ?? CHOICES[0];
  const Icon = current.icon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-9 gap-1.5 px-2.5 text-sm font-normal text-muted-foreground hover:text-foreground">
          <Icon className="h-4 w-4" aria-hidden="true" /><span className="max-sm:sr-only">Theme: {current.label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        {CHOICES.map(c => (
          <DropdownMenuItem key={c.value} onSelect={() => setTheme(c.value)} className="min-h-10 gap-2" aria-checked={theme === c.value} role="menuitemradio">
            <c.icon className="h-4 w-4" aria-hidden="true" />
            <span className="flex-1">{c.label}{"hint" in c && <span className="block text-xs text-muted-foreground">{c.hint}</span>}</span>
            {theme === c.value && <Check className="h-4 w-4" aria-label="chosen" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
